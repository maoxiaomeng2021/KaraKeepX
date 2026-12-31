import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { BugPkMediaResult } from "@karakeep/shared-server";

import { fetchWithProxy } from "../../network";

const BUGPK_TMP_FOLDER = path.join(os.tmpdir(), "bugpk_downloads");
const PROBE_TIMEOUT_CAP_MS = 30_000;
const ALLOWED_CONTENT_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/mp2t",
  "application/octet-stream",
]);

export interface BugPkVideoCandidate {
  url: string;
  source: "primary" | "backup";
  quality: string | null;
  label: string | null;
  sizeBytes: number | null;
}

export class BugPkMediaError extends Error {
  public readonly fallback: boolean;
  public readonly requestId: string | null;
  public readonly aborted: boolean;

  constructor(
    message: string,
    options: {
      fallback: boolean;
      requestId?: string | null;
      aborted?: boolean;
    },
  ) {
    super(message);
    this.name = "BugPkMediaError";
    this.fallback = options.fallback;
    this.requestId = options.requestId ?? null;
    this.aborted = options.aborted ?? false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * BugPk returns the primary video URL first and then optional degraded
 * renditions in `video_backup`. Image/live-photo payloads are deliberately not
 * handled here and fall through to the wxmp enrichment path.
 */
export function selectBugPkVideoCandidates(
  media: BugPkMediaResult,
): BugPkVideoCandidate[] {
  const normalizedType = media.type.trim().toLowerCase();
  if (normalizedType === "image" || normalizedType === "live") {
    return [];
  }
  if (!media.videoUrl && media.videoBackup.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const candidates: BugPkVideoCandidate[] = [];
  const push = (candidate: BugPkVideoCandidate) => {
    if (!isHttpUrl(candidate.url) || seen.has(candidate.url)) {
      return;
    }
    seen.add(candidate.url);
    candidates.push(candidate);
  };

  if (media.videoUrl) {
    push({
      url: media.videoUrl,
      source: "primary",
      quality: media.quality,
      label: null,
      sizeBytes: media.sizeBytes,
    });
  }
  for (const backup of media.videoBackup) {
    push({
      url: backup.url,
      source: "backup",
      quality: backup.quality ?? backup.gearName,
      label: backup.label,
      // A backup rendition can have a different size than the primary video, so
      // each one is validated against its own metadata only.
      sizeBytes: backup.sizeBytes,
    });
  }
  return candidates;
}

export function parseContentRangeTotal(header: string | null): number | null {
  if (!header) {
    return null;
  }
  const match = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(header.trim());
  if (!match) {
    return null;
  }
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

export function parseContentLength(header: string | null): number | null {
  if (!header) {
    return null;
  }
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const total = Number(trimmed);
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

export function normalizeContentType(header: string | null): string {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

export function isAllowedVideoContentType(contentType: string): boolean {
  return (
    contentType.startsWith("video/") || ALLOWED_CONTENT_TYPES.has(contentType)
  );
}

function extensionForContentType(contentType: string): string {
  switch (contentType) {
    case "video/webm":
      return ".webm";
    case "video/quicktime":
      return ".mov";
    case "video/x-matroska":
      return ".mkv";
    default:
      return ".mp4";
  }
}

function isAbortLike(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === "AbortError" || error.name === "TimeoutError";
}

function combineSignal(
  timeoutMs: number,
  callerSignal: AbortSignal,
): AbortSignal {
  return AbortSignal.any([AbortSignal.timeout(timeoutMs), callerSignal]);
}

/**
 * Errors that indicate the URL itself is unsafe are final: falling back to
 * wxmp would only hide a bad/abusive media URL. Network and HTTP errors stay
 * fallback-able.
 */
function isSafetyError(message: string): boolean {
  return /Refusing to access|Unsupported protocol|must include a hostname|Invalid URL/i.test(
    message,
  );
}

export function classifyBugPkMediaError(
  error: unknown,
  options: { requestId?: string | null; callerSignal?: AbortSignal } = {},
): BugPkMediaError {
  if (error instanceof BugPkMediaError) {
    return error;
  }
  const callerAborted = options.callerSignal?.aborted ?? false;
  if (callerAborted) {
    return new BugPkMediaError("BugPk 媒体下载已取消", {
      fallback: false,
      requestId: options.requestId,
      aborted: true,
    });
  }
  if (isAbortLike(error)) {
    return new BugPkMediaError("BugPk 媒体下载超时", {
      fallback: true,
      requestId: options.requestId,
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new BugPkMediaError(message, {
    fallback: !isSafetyError(message),
    requestId: options.requestId,
  });
}

function destroyBody(response: { body?: unknown }): void {
  const body = response.body;
  if (body && typeof (body as { destroy?: unknown }).destroy === "function") {
    (body as { destroy: () => void }).destroy();
  }
}

interface ProbedCandidate {
  candidate: BugPkVideoCandidate;
  contentType: string;
  totalBytes: number | null;
}

async function probeCandidate(input: {
  candidate: BugPkVideoCandidate;
  abortSignal: AbortSignal;
  timeoutMs: number;
  maxSizeBytes: number;
  requestId: string | null;
}): Promise<ProbedCandidate> {
  const { candidate } = input;
  const probeTimeoutMs = Math.min(input.timeoutMs, PROBE_TIMEOUT_CAP_MS);
  let response: Awaited<ReturnType<typeof fetchWithProxy>>;
  try {
    response = await fetchWithProxy(candidate.url, {
      method: "GET",
      headers: { Range: "bytes=0-0" },
      signal: combineSignal(probeTimeoutMs, input.abortSignal),
    });
  } catch (error) {
    throw classifyBugPkMediaError(error, {
      requestId: input.requestId,
      callerSignal: input.abortSignal,
    });
  }

  try {
    if (response.status !== 200 && response.status !== 206) {
      throw new BugPkMediaError(`BugPk 媒体探测返回 HTTP ${response.status}`, {
        fallback: true,
        requestId: input.requestId,
      });
    }
    const contentType = normalizeContentType(
      response.headers.get("content-type"),
    );
    if (!isAllowedVideoContentType(contentType)) {
      throw new BugPkMediaError(
        `BugPk 媒体探测返回非视频类型${contentType ? `: ${contentType}` : ""}`,
        { fallback: true, requestId: input.requestId },
      );
    }
    const totalBytes =
      parseContentRangeTotal(response.headers.get("content-range")) ??
      (response.status === 200
        ? parseContentLength(response.headers.get("content-length"))
        : null);
    if (
      candidate.sizeBytes &&
      totalBytes &&
      candidate.sizeBytes !== totalBytes
    ) {
      throw new BugPkMediaError(
        `BugPk 媒体大小不一致（元数据 ${candidate.sizeBytes}，实际 ${totalBytes}）`,
        { fallback: true, requestId: input.requestId },
      );
    }
    if (input.maxSizeBytes > 0) {
      const knownSize = totalBytes ?? candidate.sizeBytes;
      if (knownSize && knownSize > input.maxSizeBytes) {
        throw new BugPkMediaError(
          `BugPk 媒体超过最大下载限制（${knownSize} > ${input.maxSizeBytes} 字节）`,
          { fallback: false, requestId: input.requestId },
        );
      }
    }
    return { candidate, contentType, totalBytes };
  } finally {
    destroyBody(response);
  }
}

async function downloadCandidate(input: {
  probed: ProbedCandidate;
  bookmarkId: string;
  abortSignal: AbortSignal;
  timeoutMs: number;
  maxSizeBytes: number;
  requestId: string | null;
  onProgress?: (progress: number) => void;
}): Promise<{
  filePath: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}> {
  const { probed, bookmarkId } = input;
  const { candidate } = probed;
  let response: Awaited<ReturnType<typeof fetchWithProxy>>;
  try {
    response = await fetchWithProxy(candidate.url, {
      method: "GET",
      headers: { Range: "bytes=0-" },
      signal: combineSignal(input.timeoutMs, input.abortSignal),
    });
  } catch (error) {
    throw classifyBugPkMediaError(error, {
      requestId: input.requestId,
      callerSignal: input.abortSignal,
    });
  }

  const filePath = path.join(
    BUGPK_TMP_FOLDER,
    `bugpk-${bookmarkId}-${randomUUID().slice(0, 8)}${extensionForContentType(probed.contentType)}`,
  );

  try {
    if (response.status !== 200 && response.status !== 206) {
      throw new BugPkMediaError(`BugPk 媒体下载返回 HTTP ${response.status}`, {
        fallback: true,
        requestId: input.requestId,
      });
    }
    const contentType = normalizeContentType(
      response.headers.get("content-type"),
    );
    if (contentType && !isAllowedVideoContentType(contentType)) {
      throw new BugPkMediaError(
        `BugPk 媒体下载返回非视频类型: ${contentType}`,
        { fallback: true, requestId: input.requestId },
      );
    }
    const body = response.body;
    if (!body) {
      throw new BugPkMediaError("BugPk 媒体下载响应没有正文", {
        fallback: true,
        requestId: input.requestId,
      });
    }

    const totalBytes =
      parseContentRangeTotal(response.headers.get("content-range")) ??
      parseContentLength(response.headers.get("content-length")) ??
      probed.totalBytes;
    if (
      candidate.sizeBytes &&
      totalBytes &&
      candidate.sizeBytes !== totalBytes
    ) {
      throw new BugPkMediaError(
        `BugPk 媒体大小不一致（元数据 ${candidate.sizeBytes}，实际 ${totalBytes}）`,
        { fallback: true, requestId: input.requestId },
      );
    }
    if (
      input.maxSizeBytes > 0 &&
      totalBytes &&
      totalBytes > input.maxSizeBytes
    ) {
      throw new BugPkMediaError(
        `BugPk 媒体超过最大下载限制（${totalBytes} > ${input.maxSizeBytes} 字节）`,
        { fallback: false, requestId: input.requestId },
      );
    }

    await fs.promises.mkdir(BUGPK_TMP_FOLDER, { recursive: true });
    const hash = createHash("sha256");
    let receivedBytes = 0;
    let lastProgress = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        receivedBytes += chunk.length;
        if (input.maxSizeBytes > 0 && receivedBytes > input.maxSizeBytes) {
          callback(
            new BugPkMediaError("BugPk 媒体超过最大下载限制", {
              fallback: false,
              requestId: input.requestId,
            }),
          );
          return;
        }
        hash.update(chunk);
        if (input.onProgress && totalBytes) {
          const progress = Math.min(
            85,
            25 + Math.round((receivedBytes / totalBytes) * 60),
          );
          if (progress - lastProgress >= 5) {
            lastProgress = progress;
            input.onProgress(progress);
          }
        }
        callback(null, chunk);
      },
    });
    await pipeline(
      body as unknown as Readable,
      meter,
      fs.createWriteStream(filePath, { flags: "wx" }),
    );

    if (receivedBytes === 0) {
      throw new BugPkMediaError("BugPk 媒体下载结果为空", {
        fallback: true,
        requestId: input.requestId,
      });
    }
    if (candidate.sizeBytes && receivedBytes !== candidate.sizeBytes) {
      throw new BugPkMediaError(
        `BugPk 媒体下载大小不一致（元数据 ${candidate.sizeBytes}，实际 ${receivedBytes}）`,
        { fallback: true, requestId: input.requestId },
      );
    }
    if (totalBytes && receivedBytes !== totalBytes) {
      throw new BugPkMediaError(
        `BugPk 媒体下载不完整（预期 ${totalBytes}，实际 ${receivedBytes}）`,
        { fallback: true, requestId: input.requestId },
      );
    }

    return {
      filePath,
      contentType: probed.contentType,
      sizeBytes: receivedBytes,
      sha256: hash.digest("hex"),
    };
  } catch (error) {
    await fs.promises.rm(filePath, { force: true }).catch(() => undefined);
    if (error instanceof BugPkMediaError) {
      throw error;
    }
    if (isAbortLike(error) || input.abortSignal.aborted) {
      throw classifyBugPkMediaError(error, {
        requestId: input.requestId,
        callerSignal: input.abortSignal,
      });
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new BugPkMediaError(message, {
      fallback: !isSafetyError(message),
      requestId: input.requestId,
    });
  } finally {
    destroyBody(response);
  }
}

/**
 * Probes and downloads the first usable BugPk video candidate. The primary URL
 * is tried first, then each `video_backup` rendition with independent size and
 * content-type validation.
 */
export async function downloadBugPkVideo(input: {
  candidates: BugPkVideoCandidate[];
  bookmarkId: string;
  abortSignal: AbortSignal;
  timeoutMs: number;
  maxSizeBytes: number;
  requestId: string | null;
  onProgress?: (progress: number) => void;
}): Promise<{
  filePath: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  candidate: BugPkVideoCandidate;
}> {
  if (input.candidates.length === 0) {
    throw new BugPkMediaError("BugPk 没有返回可下载的视频地址", {
      fallback: true,
      requestId: input.requestId,
    });
  }

  const failures: string[] = [];
  for (const candidate of input.candidates) {
    input.abortSignal.throwIfAborted();
    try {
      const probed = await probeCandidate({
        candidate,
        abortSignal: input.abortSignal,
        timeoutMs: input.timeoutMs,
        maxSizeBytes: input.maxSizeBytes,
        requestId: input.requestId,
      });
      const downloaded = await downloadCandidate({
        probed,
        bookmarkId: input.bookmarkId,
        abortSignal: input.abortSignal,
        timeoutMs: input.timeoutMs,
        maxSizeBytes: input.maxSizeBytes,
        requestId: input.requestId,
        onProgress: input.onProgress,
      });
      return { ...downloaded, candidate };
    } catch (error) {
      const classified =
        error instanceof BugPkMediaError
          ? error
          : classifyBugPkMediaError(error, {
              requestId: input.requestId,
              callerSignal: input.abortSignal,
            });
      if (!classified.fallback) {
        throw classified;
      }
      failures.push(
        `${candidate.source}${candidate.label ? `/${candidate.label}` : ""}: ${classified.message}`,
      );
    }
  }

  throw new BugPkMediaError(
    `BugPk 所有媒体地址均不可用: ${failures.join("; ")}`,
    { fallback: true, requestId: input.requestId },
  );
}
