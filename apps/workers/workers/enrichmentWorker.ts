import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { and, desc, eq, like } from "drizzle-orm";

import { db } from "@karakeep/db";
import {
  assets,
  AssetTypes,
  bookmarkEnrichments,
  bookmarkLinks,
  bookmarkStage3Jobs,
  bookmarks,
  bookmarkWxmpTaskLinks,
} from "@karakeep/db/schema";
import {
  addLogFields,
  ASSET_TYPES,
  BugPkApiError,
  createBugPkClient,
  createWxmpClient,
  EnrichmentQueue,
  getAssetSize,
  getStoredIntegrationsConfig,
  newAssetId,
  OpenAIQueue,
  QuotaService,
  saveAsset,
  saveAssetFromFile,
  silentDeleteAsset,
  Stage3Queue,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  uploadFileToMinio,
  wxmpQueueItemFromProfile,
  zEnrichmentRequestSchema,
} from "@karakeep/shared-server";
import type { WxmpClient, ZEnrichmentRequest } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { DequeuedJob, getQueueClient } from "@karakeep/shared/queueing";
import type { IntegrationsConfig } from "@karakeep/shared/types/integrations";
import { htmlToPlainText } from "@karakeep/shared-server/htmlToPlainText";

import {
  BILIBILI_PROVIDER_ID,
  isCustomParseProviderId,
  WECHAT_CHANNELS_PROVIDER_ID,
  WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID,
  XIAOHONGSHU_PROVIDER_ID,
} from "./crawler/parseProviders/constants";
import {
  extractWechatArticleBodyHtml,
  rewriteWechatLocalMedia,
} from "./crawler/parseProviders/wechatOfficialAccount/article";
import { sanitizeWechatArticleHtml } from "./crawler/parseProviders/wechatOfficialAccount/articleHtml";
import {
  extractBilibiliPageNumber,
  resolveBilibiliVideoUrl,
} from "./crawler/parseProviders/bilibili/url";
import {
  BugPkMediaError,
  downloadBugPkVideo,
  selectBugPkVideoCandidates,
} from "./enrichment/bugpkMedia";
import { workerStatsCounter } from "../metrics";
import {
  completePipelineStage,
  failPipelineStage,
  skipRemainingPipelineStages,
  startPipelineStage,
  updatePipelineStageProgress,
} from "../pipeline";
import { getBookmarkDetails } from "../workerUtils";
import { withWorkerEventLog, withWorkerTracing } from "../workerTracing";

const WXMP_CONTAINER_DATA_ROOT = "/app/data";
const POLL_INTERVAL_MS = 2_000;
const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
  ".gif",
]);
const WECHAT_MEDIA_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ".mp4",
  ".webm",
  ".mkv",
  ".mov",
  ".m4v",
  ".mp3",
  ".m4a",
]);

type EnrichmentStatus =
  | "queued"
  | "resolving"
  | "downloading"
  | "uploading"
  | "completed"
  | "failed";

interface ResolverAttempt {
  resolver: "bugpk" | "wxmp";
  ok: boolean;
  requestId: string | null;
  durationMs: number;
  error?: string;
}

interface EnrichmentContext {
  job: DequeuedJob<ZEnrichmentRequest>;
  jobRowId: string;
  bookmarkId: string;
  userId: string;
  url: string;
  provider: string;
  bookmarkTitle: string | null;
  linkTitle: string | null;
  linkDescription: string | null;
  bannerAssetId: string | null;
  pipelineRunId?: string;
  integrations: IntegrationsConfig;
  wxmp: WxmpClient | null;
  resolverAttempts: ResolverAttempt[];
  onStage2Completed: () => void;
}

interface PersistedAsset {
  assetId: string;
  fileName: string | null;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

type ProviderEnrichmentResult =
  | {
      kind: "video";
      wxmpTaskId: string | null;
      localVideoPath: string;
      cleanupPaths?: string[];
      stage2Output: Record<string, unknown>;
    }
  | {
      kind: "text";
      wxmpTaskId: string | null;
      transcript: string;
      cleanupPaths?: string[];
      stage2Output: Record<string, unknown>;
    };

export class EnrichmentWorker {
  static async build() {
    logger.info("Starting enrichment worker ...");
    return (await getQueueClient())!.createRunner<ZEnrichmentRequest>(
      EnrichmentQueue,
      {
        run: withWorkerTracing(
          "enrichmentWorker.run",
          withWorkerEventLog("enrichmentWorker.run", runEnrichment),
        ),
        onComplete: async () => {
          workerStatsCounter.labels("enrichment", "completed").inc();
        },
        onError: async (job) => {
          workerStatsCounter.labels("enrichment", "failed").inc();
          logger.error(
            `[Enrichment][${job.id}] enrichment job failed: ${job.error}`,
          );
        },
      },
      {
        pollIntervalMs: 1_000,
        timeoutSecs: serverConfig.crawler.downloadVideoTimeout + 60,
        concurrency: 1,
        validator: zEnrichmentRequestSchema,
      },
    );
  }
}

async function updateJob(
  jobRowId: string,
  data: {
    status?: EnrichmentStatus;
    progress?: number;
    stage?: string | null;
    wxmpTaskId?: string | null;
    error?: string | null;
    bucket?: string | null;
    objectKey?: string | null;
    fileName?: string | null;
    contentType?: string | null;
    sizeBytes?: number | null;
    sha256?: string | null;
  },
) {
  await db
    .update(bookmarkEnrichments)
    .set(data)
    .where(eq(bookmarkEnrichments.id, jobRowId));
}

async function upsertJobRow(bookmarkId: string, provider: string) {
  const existing = await db.query.bookmarkEnrichments.findFirst({
    where: eq(bookmarkEnrichments.bookmarkId, bookmarkId),
  });
  if (existing) {
    await updateJob(existing.id, {
      status: "resolving",
      progress: 5,
      stage: "resolve_profile",
      wxmpTaskId: null,
      error: null,
      bucket: null,
      objectKey: null,
      fileName: null,
      contentType: null,
      sizeBytes: null,
      sha256: null,
    });
    return existing.id;
  }

  const id = randomUUID();
  await db.insert(bookmarkEnrichments).values({
    id,
    bookmarkId,
    provider,
    status: "resolving",
    progress: 5,
    stage: "resolve_profile",
  });
  return id;
}

async function reportStage2(
  ctx: EnrichmentContext,
  input: {
    status: EnrichmentStatus;
    progress: number;
    stage: string;
    wxmpTaskId?: string;
    output?: Record<string, unknown>;
  },
) {
  await updateJob(ctx.jobRowId, {
    status: input.status,
    progress: input.progress,
    stage: input.stage,
    ...(input.wxmpTaskId !== undefined ? { wxmpTaskId: input.wxmpTaskId } : {}),
  });
  if (ctx.pipelineRunId) {
    await updatePipelineStageProgress({
      runId: ctx.pipelineRunId,
      stage: 2,
      progress: input.progress,
      ...(input.output !== undefined ? { outputJson: input.output } : {}),
    });
  }
}

function requireWxmp(ctx: EnrichmentContext): WxmpClient {
  if (!ctx.wxmp) {
    throw new Error(
      "wxmp 尚未在管理员页面配置，且 BugPk 未配置或解析失败，无法完成阶段 2",
    );
  }
  return ctx.wxmp;
}

function mapWxmpResultPath(resultPath: string): string {
  const outputRoot = path.resolve(serverConfig.integrations.wxmpOutputRoot);
  if (resultPath === outputRoot || resultPath.startsWith(`${outputRoot}/`)) {
    return path.resolve(resultPath);
  }

  const relative = resultPath.startsWith(`${WXMP_CONTAINER_DATA_ROOT}/`)
    ? resultPath.slice(WXMP_CONTAINER_DATA_ROOT.length + 1)
    : resultPath.replace(/^\/+/, "");
  const resolved = path.resolve(outputRoot, relative);
  if (
    resolved !== outputRoot &&
    !resolved.startsWith(`${outputRoot}${path.sep}`)
  ) {
    throw new Error(`wxmp 结果路径超出挂载目录范围: ${resultPath}`);
  }
  return resolved;
}

function contentTypeForPath(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mkv":
      return "video/x-matroska";
    case ".mov":
      return "video/quicktime";
    case ".m4a":
      return "audio/mp4";
    case ".mp3":
      return "audio/mpeg";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".avif":
      return "image/avif";
    case ".gif":
      return "image/gif";
    case ".txt":
      return ASSET_TYPES.TEXT_PLAIN;
    case ".srt":
      return ASSET_TYPES.APPLICATION_SUBRIP;
    case ".ass":
      return ASSET_TYPES.TEXT_PLAIN;
    case ".json":
      return ASSET_TYPES.APPLICATION_JSON;
    case ".html":
      return ASSET_TYPES.TEXT_HTML;
    case ".md":
    case ".markdown":
      return ASSET_TYPES.TEXT_MARKDOWN;
    default:
      return "application/octet-stream";
  }
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("enrichment aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function safeHttpUrl(value: unknown): string | null {
  const raw = cleanText(value);
  if (!raw) return null;
  const candidate = raw.startsWith("//") ? `https:${raw}` : raw;
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function publishedDateFromEpoch(value: unknown): Date | null {
  const numeric = numberValue(value);
  if (!numeric || numeric <= 0) return null;
  const date = new Date(numeric > 1e12 ? numeric : numeric * 1000);
  return Number.isNaN(date.getTime()) ? null : date;
}

function publishedDateFromValue(value: unknown): Date | null {
  const fromEpoch = publishedDateFromEpoch(value);
  if (fromEpoch) return fromEpoch;
  const text = cleanText(value);
  if (!text) return null;
  const date = new Date(text.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

async function readJsonObject(
  filePath: string,
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(
      await fs.promises.readFile(filePath, "utf8"),
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function persistFileAsset(input: {
  userId: string;
  bookmarkId: string;
  filePath: string;
  fileName: string | null;
  contentType: string;
  assetType: AssetTypes;
}): Promise<PersistedAsset> {
  const stats = await fs.promises.stat(input.filePath);
  if (!stats.isFile() || stats.size <= 0) {
    throw new Error(`附件为空: ${input.fileName ?? input.filePath}`);
  }
  const quotaApproved = await QuotaService.checkStorageQuota(
    db,
    input.userId,
    stats.size,
  );
  const assetId = newAssetId();
  const sha256 = await sha256File(input.filePath);
  // The asset store's saveAssetFromFile removes the source path after copying.
  // wxmp result files live on a read-only mount, so stage a writable copy and
  // let the asset store consume that instead of touching the source file.
  const stagingDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "karakeep-enrich-"),
  );
  const stagingPath = path.join(stagingDir, "asset.bin");
  try {
    await fs.promises.copyFile(input.filePath, stagingPath);
    await saveAssetFromFile({
      userId: input.userId,
      assetId,
      assetPath: stagingPath,
      metadata: {
        contentType: input.contentType,
        fileName: input.fileName,
      },
      quotaApproved,
    });
  } finally {
    await fs.promises.rm(stagingDir, { recursive: true, force: true });
  }
  try {
    await db.insert(assets).values({
      id: assetId,
      bookmarkId: input.bookmarkId,
      userId: input.userId,
      assetType: input.assetType,
      contentType: input.contentType,
      size: stats.size,
      fileName: input.fileName,
    });
  } catch (error) {
    await silentDeleteAsset(input.userId, assetId);
    throw error;
  }
  return {
    assetId,
    fileName: input.fileName,
    contentType: input.contentType,
    sizeBytes: stats.size,
    sha256,
  };
}

async function persistBufferAsset(input: {
  userId: string;
  bookmarkId: string;
  data: Buffer;
  fileName: string | null;
  contentType: string;
  assetType: AssetTypes;
}): Promise<PersistedAsset> {
  if (input.data.byteLength <= 0) {
    throw new Error(`附件内容为空: ${input.fileName ?? "(unnamed)"}`);
  }
  const quotaApproved = await QuotaService.checkStorageQuota(
    db,
    input.userId,
    input.data.byteLength,
  );
  const assetId = newAssetId();
  const sha256 = createHash("sha256").update(input.data).digest("hex");
  await saveAsset({
    userId: input.userId,
    assetId,
    asset: input.data,
    metadata: {
      contentType: input.contentType,
      fileName: input.fileName,
    },
    quotaApproved,
  });
  try {
    await db.insert(assets).values({
      id: assetId,
      bookmarkId: input.bookmarkId,
      userId: input.userId,
      assetType: input.assetType,
      contentType: input.contentType,
      size: input.data.byteLength,
      fileName: input.fileName,
    });
  } catch (error) {
    await silentDeleteAsset(input.userId, assetId);
    throw error;
  }
  return {
    assetId,
    fileName: input.fileName,
    contentType: input.contentType,
    sizeBytes: input.data.byteLength,
    sha256,
  };
}

async function persistWechatArticleHtml(input: {
  ctx: EnrichmentContext;
  html: string;
  title: string;
  description: string | null;
  author: string | null;
  authorImageUrl: string | null;
  publisher: string;
  imageUrl: string | null;
  datePublished: Date | null;
  readerViewStatus: "readable" | "unavailable";
}): Promise<string> {
  const oldLink = await db.query.bookmarkLinks.findFirst({
    where: eq(bookmarkLinks.id, input.ctx.bookmarkId),
    columns: { contentAssetId: true },
  });
  const htmlAsset = await persistBufferAsset({
    userId: input.ctx.userId,
    bookmarkId: input.ctx.bookmarkId,
    data: Buffer.from(input.html, "utf8"),
    fileName: null,
    contentType: ASSET_TYPES.TEXT_HTML,
    assetType: AssetTypes.LINK_HTML_CONTENT,
  });

  await db.transaction((tx) => {
    tx.update(bookmarkLinks)
      .set({
        title: input.title,
        description: input.description,
        author: input.author,
        authorImageUrl: input.authorImageUrl,
        publisher: input.publisher,
        imageUrl: input.imageUrl,
        datePublished: input.datePublished,
        htmlContent: null,
        contentAssetId: htmlAsset.assetId,
        readerViewStatus: input.readerViewStatus,
        crawledAt: new Date(),
        crawlStatusCode: 200,
      })
      .where(eq(bookmarkLinks.id, input.ctx.bookmarkId))
      .run();
    tx.update(bookmarks)
      .set({ title: input.title, modifiedAt: new Date() })
      .where(eq(bookmarks.id, input.ctx.bookmarkId))
      .run();
  });

  const oldContentAssetId = oldLink?.contentAssetId;
  if (oldContentAssetId && oldContentAssetId !== htmlAsset.assetId) {
    await db.delete(assets).where(eq(assets.id, oldContentAssetId));
    await silentDeleteAsset(input.ctx.userId, oldContentAssetId);
  }
  return htmlAsset.assetId;
}

async function cleanupPreviousAssetFiles(input: {
  userId: string;
  bookmarkId: string;
  fileNamePrefix: string;
}) {
  const rows = await db.query.assets.findMany({
    where: eq(assets.bookmarkId, input.bookmarkId),
    columns: { id: true, fileName: true },
  });
  const normalizedPrefix = input.fileNamePrefix.replace(/-$/, "");
  for (const row of rows) {
    if (row.fileName?.startsWith(normalizedPrefix)) {
      await db.delete(assets).where(eq(assets.id, row.id));
      await silentDeleteAsset(input.userId, row.id);
    }
  }
}

async function persistDirectoryImages(input: {
  ctx: EnrichmentContext;
  directory: string;
  fileNamePrefix: string;
}): Promise<PersistedAsset[]> {
  const entries = await fs.promises.readdir(input.directory, {
    withFileTypes: true,
  });
  const images = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const persisted: PersistedAsset[] = [];
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index]!;
    const originalExt = path.extname(image.name).toLowerCase() || ".png";
    const filePath = path.join(input.directory, image.name);
    const asset = await persistFileAsset({
      userId: input.ctx.userId,
      bookmarkId: input.ctx.bookmarkId,
      filePath,
      fileName: `${input.fileNamePrefix}${String(index + 1).padStart(2, "0")}${originalExt}`,
      contentType: contentTypeForPath(image.name),
      assetType: AssetTypes.USER_UPLOADED,
    });
    persisted.push(asset);
  }
  return persisted;
}

async function persistSidecarFiles(input: {
  ctx: EnrichmentContext;
  videoPath: string;
  fileNamePrefix: string;
}): Promise<PersistedAsset[]> {
  const directory = path.dirname(input.videoPath);
  const videoStem = path.basename(
    input.videoPath,
    path.extname(input.videoPath),
  );
  const entries = await fs.promises.readdir(directory, { withFileTypes: true });
  const sidecars = entries
    .filter((entry) => {
      if (!entry.isFile()) return false;
      const ext = path.extname(entry.name).toLowerCase();
      return (
        [".txt", ".srt", ".ass"].includes(ext) &&
        entry.name.startsWith(`${videoStem}.`)
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const persisted: PersistedAsset[] = [];
  for (const sidecar of sidecars) {
    const ext = path.extname(sidecar.name).toLowerCase();
    const filePath = path.join(directory, sidecar.name);
    const asset = await persistFileAsset({
      userId: input.ctx.userId,
      bookmarkId: input.ctx.bookmarkId,
      filePath,
      fileName: `${input.fileNamePrefix.replace(/-$/, "")}${ext}`,
      contentType: contentTypeForPath(sidecar.name),
      assetType: AssetTypes.USER_UPLOADED,
    });
    persisted.push(asset);
  }
  return persisted;
}

async function upsertStage3TextJob(input: {
  bookmarkId: string;
  provider: string;
  transcript: string;
}): Promise<string> {
  const values = {
    provider: input.provider,
    status: "enriching" as const,
    progress: 85,
    stage: "llm_enrich",
    traceId: `karakeep:stage3:${input.bookmarkId}`,
    rpcTaskId: null,
    sourceBucket: null,
    sourceObjectKey: null,
    transcript: input.transcript,
    rpcSummary: null,
    rpcDescription: null,
    contentInputSource: null,
    error: null,
    modifiedAt: new Date(),
  };
  const existing = await db.query.bookmarkStage3Jobs.findFirst({
    where: eq(bookmarkStage3Jobs.bookmarkId, input.bookmarkId),
  });
  if (existing) {
    await db
      .update(bookmarkStage3Jobs)
      .set(values)
      .where(eq(bookmarkStage3Jobs.id, existing.id));
    return existing.id;
  }
  const id = randomUUID();
  await db.insert(bookmarkStage3Jobs).values({
    id,
    bookmarkId: input.bookmarkId,
    ...values,
  });
  return id;
}

async function enrichWechatChannels(
  ctx: EnrichmentContext,
): Promise<ProviderEnrichmentResult> {
  const profile = await requireWxmp(ctx).resolveVideoProfile(ctx.url);
  const queueItem = wxmpQueueItemFromProfile(profile);
  if (!queueItem) {
    throw new Error("wxmp 没有返回可下载的视频地址");
  }

  let wxmpTaskId: string | undefined = (
    await requireWxmp(ctx).enqueueDownload(queueItem)
  )[0];
  if (!wxmpTaskId) {
    const queue = await requireWxmp(ctx).getQueueRaw();
    const existing = queue.tasks.find(
      (task) =>
        (queueItem.work_id && task.work_id === queueItem.work_id) ||
        (queueItem.url && task.url === queueItem.url),
    );
    wxmpTaskId = existing?.id;
  }
  if (!wxmpTaskId) {
    throw new Error("wxmp 队列没有返回 taskId");
  }

  await db
    .insert(bookmarkWxmpTaskLinks)
    .values({
      wxmpTaskId: String(wxmpTaskId),
      bookmarkId: ctx.bookmarkId,
      provider: ctx.provider,
    })
    .onConflictDoUpdate({
      target: bookmarkWxmpTaskLinks.wxmpTaskId,
      set: { bookmarkId: ctx.bookmarkId, provider: ctx.provider },
    });

  await reportStage2(ctx, {
    status: "downloading",
    progress: 20,
    stage: "wxmp_queue",
    wxmpTaskId,
    output: { wxmpTaskId },
  });
  addLogFields<"enrichmentWorker.run">({ "wxmp.task_id": wxmpTaskId });

  const deadline =
    Date.now() + serverConfig.crawler.downloadVideoTimeout * 1000;
  let completedTask:
    | Awaited<ReturnType<WxmpClient["getQueueRaw"]>>["tasks"][number]
    | null = null;

  while (Date.now() < deadline) {
    ctx.job.abortSignal.throwIfAborted();
    const queue = await requireWxmp(ctx).getQueueRaw();
    const task = queue.tasks.find((candidate) => candidate.id === wxmpTaskId);
    if (!task) {
      await sleep(POLL_INTERVAL_MS, ctx.job.abortSignal);
      continue;
    }

    if (task.status === "failed" || task.status === "cancelled") {
      throw new Error(`wxmp 下载失败: ${task.error ?? task.status}`);
    }
    if (task.status === "skipped") {
      throw new Error("wxmp 跳过了下载（重复任务或没有可下载内容）");
    }
    if (task.status === "completed") {
      completedTask = task;
      break;
    }

    const downloadProgress = Math.max(
      20,
      Math.min(85, 20 + Math.round((task.progress ?? 0) * 0.65)),
    );
    await reportStage2(ctx, {
      status: "downloading",
      progress: downloadProgress,
      stage: task.status,
    });
    await sleep(POLL_INTERVAL_MS, ctx.job.abortSignal);
  }

  if (!completedTask) {
    throw new Error("等待 wxmp 下载超时");
  }
  if (!completedTask.result?.path) {
    throw new Error("wxmp 任务完成但没有返回文件路径");
  }

  const localVideoPath = mapWxmpResultPath(completedTask.result.path);
  const stats = await fs.promises.stat(localVideoPath);
  if (!stats.isFile()) {
    throw new Error(`wxmp 结果不是文件: ${localVideoPath}`);
  }

  return {
    kind: "video",
    wxmpTaskId,
    localVideoPath,
    stage2Output: {
      provider: ctx.provider,
      wxmpTaskId,
    },
  };
}

async function enrichWechatOfficialAccount(
  ctx: EnrichmentContext,
): Promise<ProviderEnrichmentResult> {
  const started = await requireWxmp(ctx).startWechatArticleDownload(ctx.url);
  const wxmpTaskId = started.taskId;
  await reportStage2(ctx, {
    status: "downloading",
    progress: 10,
    stage: "article_download",
    wxmpTaskId,
    output: { wxmpTaskId },
  });
  addLogFields<"enrichmentWorker.run">({ "wxmp.task_id": wxmpTaskId });

  const deadline =
    Date.now() + serverConfig.crawler.downloadVideoTimeout * 1000;
  let downloadedPath: string | null = null;
  while (Date.now() < deadline) {
    ctx.job.abortSignal.throwIfAborted();
    const task =
      await requireWxmp(ctx).getWechatArticleDownloadStatus(wxmpTaskId);
    if (task.status === "failed" || task.status === "cancelled") {
      const detail = task.error ?? task.current ?? task.status;
      throw new Error(`wxmp 公众号文章下载失败: ${detail}`);
    }
    if (task.status === "completed") {
      const result = task.results?.find((item) => item.success && item.path);
      if (!result?.path) {
        const error =
          task.results?.find((item) => item.error)?.error ??
          "任务完成但没有返回文章目录";
        throw new Error(`wxmp 公众号文章下载失败: ${error}`);
      }
      downloadedPath = result.path;
      break;
    }
    const total = Math.max(1, task.total ?? 1);
    const completed = Math.max(0, task.completed ?? 0);
    const progress = Math.max(
      10,
      Math.min(85, Math.round((completed / total) * 85)),
    );
    await reportStage2(ctx, {
      status: "downloading",
      progress,
      stage: task.current ?? task.status,
    });
    await sleep(POLL_INTERVAL_MS, ctx.job.abortSignal);
  }

  if (!downloadedPath) {
    throw new Error("等待 wxmp 公众号文章下载超时");
  }

  const articleDir = mapWxmpResultPath(downloadedPath);
  const dirStats = await fs.promises.stat(articleDir);
  if (!dirStats.isDirectory()) {
    throw new Error(`wxmp 公众号文章结果不是目录: ${articleDir}`);
  }
  const data = await readJsonObject(path.join(articleDir, "data.json"));
  const metadata = await readJsonObject(path.join(articleDir, "metadata.json"));

  const files = (await fs.promises.readdir(articleDir)).filter(
    (fileName) => !fileName.startsWith("._"),
  );
  const htmlFileName = files.find(
    (fileName) =>
      fileName.toLowerCase().endsWith(".html") &&
      !fileName.toLowerCase().endsWith("_raw.html"),
  );
  const localizedHtml = htmlFileName
    ? (
        await fs.promises.readFile(path.join(articleDir, htmlFileName), "utf8")
      ).trim()
    : null;
  let html =
    (localizedHtml ? extractWechatArticleBodyHtml(localizedHtml) : null) ??
    cleanText(data?.content);
  if (!html) {
    throw new Error("wxmp 公众号文章目录中没有可用的正文 HTML");
  }

  const markdownFileName =
    cleanText(metadata?.markdown_file) ??
    files.find((fileName) => fileName.toLowerCase().endsWith(".md")) ??
    null;
  const markdownPath = markdownFileName
    ? path.join(articleDir, path.basename(markdownFileName))
    : null;
  let markdownText: string | null = null;
  if (markdownPath) {
    try {
      markdownText = (await fs.promises.readFile(markdownPath, "utf8")).trim();
    } catch {
      markdownText = null;
    }
  }

  let mediaDir = path.join(articleDir, "media");
  let mediaEntries: fs.Dirent[];
  try {
    mediaEntries = await fs.promises.readdir(mediaDir, {
      withFileTypes: true,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    mediaDir = articleDir;
    mediaEntries = (
      await fs.promises.readdir(articleDir, { withFileTypes: true })
    ).filter(
      (entry) =>
        entry.isFile() &&
        WECHAT_MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
    );
  }
  const mediaFiles = mediaEntries
    .filter((entry) => entry.isFile() && !entry.name.startsWith("._"))
    .map((entry) => entry.name)
    .sort();

  const title =
    cleanText(data?.title) ??
    cleanText(metadata?.title) ??
    ctx.bookmarkTitle ??
    ctx.linkTitle ??
    "微信公众号文章";
  const description =
    cleanText(metadata?.digest) ??
    cleanText(data?.digest) ??
    ctx.linkDescription;
  const author = cleanText(metadata?.author) ?? cleanText(data?.author) ?? null;
  const authorImageUrl = safeHttpUrl(
    metadata?.round_head_img ?? metadata?.author_avatar ?? data?.round_head_img,
  );
  const publisher =
    cleanText(metadata?.source) ?? cleanText(data?.source) ?? "微信公众号";
  const imageUrl = safeHttpUrl(metadata?.cover_url ?? data?.cover_url);
  const datePublished =
    publishedDateFromValue(metadata?.publish_time) ??
    publishedDateFromValue(data?.publish_time) ??
    publishedDateFromValue(metadata?.time);

  await cleanupPreviousAssetFiles({
    userId: ctx.userId,
    bookmarkId: ctx.bookmarkId,
    fileNamePrefix: "wxmp-",
  });

  const mediaAssetIds = new Map<string, string>();
  const mediaAssets: {
    fileName: string;
    assetId: string;
    contentType: string | null;
    sizeBytes: number | null;
    reusedBanner?: boolean;
  }[] = [];
  for (const fileName of mediaFiles) {
    const isCover = /^cover\.[^.]+$/i.test(fileName);
    if (isCover && ctx.bannerAssetId) {
      mediaAssetIds.set(fileName, ctx.bannerAssetId);
      mediaAssets.push({
        fileName,
        assetId: ctx.bannerAssetId,
        contentType: null,
        sizeBytes: null,
        reusedBanner: true,
      });
      continue;
    }

    const contentType = contentTypeForPath(fileName);
    if (!SUPPORTED_UPLOAD_ASSET_TYPES.has(contentType)) {
      logger.warn(
        `[Enrichment][${ctx.job.id}] Skipping unsupported WeChat media file ${fileName} (${contentType})`,
      );
      continue;
    }

    const asset = await persistFileAsset({
      userId: ctx.userId,
      bookmarkId: ctx.bookmarkId,
      filePath: path.join(mediaDir, fileName),
      fileName: `wxmp-media-${fileName}`,
      contentType,
      assetType: AssetTypes.USER_UPLOADED,
    });
    mediaAssetIds.set(fileName, asset.assetId);
    mediaAssets.push({
      fileName,
      assetId: asset.assetId,
      contentType: asset.contentType,
      sizeBytes: asset.sizeBytes,
    });
  }

  let markdownAsset: PersistedAsset | null = null;
  if (markdownText && markdownPath) {
    const rewrittenMarkdown = rewriteWechatLocalMedia(
      markdownText,
      mediaAssetIds,
    );
    markdownAsset = await persistBufferAsset({
      userId: ctx.userId,
      bookmarkId: ctx.bookmarkId,
      data: Buffer.from(`${rewrittenMarkdown}\n`, "utf8"),
      fileName: `wxmp-${path.basename(markdownPath)}`,
      contentType: ASSET_TYPES.TEXT_MARKDOWN,
      assetType: AssetTypes.USER_UPLOADED,
    });
  } else {
    logger.warn(
      `[Enrichment][${ctx.job.id}] wxmp article has no Markdown file for bookmark ${ctx.bookmarkId}`,
    );
  }

  html = rewriteWechatLocalMedia(html, mediaAssetIds);
  const sanitizedArticle = sanitizeWechatArticleHtml(html, ctx.url);
  html = sanitizedArticle.html;
  if (!sanitizedArticle.readable) {
    logger.warn(
      `[Enrichment][${ctx.job.id}] WeChat article HTML failed the reader quality gate for bookmark ${ctx.bookmarkId} (text=${sanitizedArticle.textLength}, images=${sanitizedArticle.imageCount})`,
    );
  }
  const contentAssetId = await persistWechatArticleHtml({
    ctx,
    html,
    title,
    description,
    author,
    authorImageUrl,
    publisher,
    imageUrl,
    datePublished,
    readerViewStatus: sanitizedArticle.readable ? "readable" : "unavailable",
  });

  let text = htmlToPlainText(html).trim();
  if (!text) {
    const contentTxt = path.join(articleDir, "content.txt");
    try {
      text = (await fs.promises.readFile(contentTxt, "utf8")).trim();
    } catch {
      // Fall back to metadata below.
    }
  }
  const transcript = [title, description, text].filter(Boolean).join("\n\n");
  if (!transcript.trim()) {
    throw new Error("公众号文章没有可用于摘要的文本内容");
  }

  return {
    kind: "text",
    wxmpTaskId,
    transcript,
    stage2Output: {
      provider: ctx.provider,
      wxmpTaskId,
      title,
      author,
      contentAssetId,
      markdownAssetId: markdownAsset?.assetId ?? null,
      markdownFile: markdownAsset?.fileName ?? null,
      mediaAssets,
      mediaCount: mediaAssets.length,
      videoCount: mediaAssets.filter((asset) =>
        asset.contentType?.startsWith("video/"),
      ).length,
      articlePath: articleDir,
      textChars: text.length,
    },
  };
}

async function enrichBilibili(
  ctx: EnrichmentContext,
): Promise<ProviderEnrichmentResult> {
  const resolvedUrl = await resolveBilibiliVideoUrl(ctx.url, {
    abortSignal: ctx.job.abortSignal,
  });
  const detected = await requireWxmp(ctx).detectBilibiliUrl(resolvedUrl);
  if (detected.type !== "single") {
    throw new Error(
      `目前仅支持单个 Bilibili 视频链接，检测到类型: ${detected.type ?? "unknown"}`,
    );
  }
  const bvid = cleanText(detected.id);
  if (!bvid) {
    throw new Error("wxmp 没有识别出 Bilibili BV 号");
  }
  const page = extractBilibiliPageNumber(resolvedUrl) ?? 1;
  if (detected.page_count && page > detected.page_count) {
    throw new Error(
      `Bilibili 分 P 超出范围: 请求 P${page}，视频共 ${detected.page_count} P`,
    );
  }
  const isMultiPage = (detected.page_count ?? 1) > 1;
  await requireWxmp(ctx).startBilibiliDownload(
    resolvedUrl,
    isMultiPage || page > 1 ? [page] : undefined,
  );
  await reportStage2(ctx, {
    status: "downloading",
    progress: 10,
    stage: "bilibili_download",
    wxmpTaskId: bvid,
    output: { bvid, page, pageCount: detected.page_count ?? null },
  });

  const deadline =
    Date.now() + serverConfig.crawler.downloadVideoTimeout * 1000;
  let finished = false;
  while (Date.now() < deadline) {
    ctx.job.abortSignal.throwIfAborted();
    const progress = await requireWxmp(ctx).getBilibiliProgress();
    if (progress.status === "completed") {
      finished = true;
      break;
    }
    if (progress.status === "failed" || progress.status === "cancelled") {
      const detail = progress.logs?.at(-1) ?? progress.error ?? progress.status;
      throw new Error(`wxmp Bilibili 下载失败: ${detail}`);
    }
    const total = Math.max(1, progress.total ?? 1);
    const index = Math.max(0, progress.current_index ?? 0);
    const currentPercent = Math.min(
      100,
      Math.max(0, progress.current_percent ?? 0),
    );
    const rawProgress =
      ((Math.max(0, index - 1) + currentPercent / 100) / total) * 100;
    await reportStage2(ctx, {
      status: "downloading",
      progress: Math.max(10, Math.min(85, Math.round(rawProgress))),
      stage:
        progress.status === "running" ? "bilibili_download" : progress.status,
    });
    await sleep(POLL_INTERVAL_MS, ctx.job.abortSignal);
  }

  if (!finished) {
    throw new Error("等待 wxmp Bilibili 下载超时");
  }

  const history = await requireWxmp(ctx).listBilibiliHistory();
  const pageTag = `_P${String(page).padStart(2, "0")}_`;
  const item = history.find((entry) => {
    if (entry.bvid?.toLowerCase() !== bvid.toLowerCase() || !entry.path) {
      return false;
    }
    const title = entry.title ?? "";
    return page > 1
      ? title.includes(pageTag)
      : title.includes("_P01_") || !/_P\d{2}_/.test(title);
  });
  if (!item?.path) {
    throw new Error(`Bilibili 下载历史中没有找到视频 ${bvid}`);
  }
  const localVideoPath = mapWxmpResultPath(item.path);
  const stats = await fs.promises.stat(localVideoPath);
  if (!stats.isFile()) {
    throw new Error(`Bilibili 下载结果不是文件: ${localVideoPath}`);
  }

  await cleanupPreviousAssetFiles({
    userId: ctx.userId,
    bookmarkId: ctx.bookmarkId,
    fileNamePrefix: `bilibili-${bvid}-`,
  });
  const sidecars = await persistSidecarFiles({
    ctx,
    videoPath: localVideoPath,
    fileNamePrefix: `bilibili-${bvid}-`,
  });

  return {
    kind: "video",
    wxmpTaskId: bvid,
    localVideoPath,
    stage2Output: {
      provider: ctx.provider,
      bvid,
      page,
      pageCount: detected.page_count ?? null,
      title: cleanText(detected.title),
      author: cleanText(detected.author),
      sourceVideo: path.basename(localVideoPath),
      sidecarAssets: sidecars.map((asset) => ({
        assetId: asset.assetId,
        fileName: asset.fileName,
        contentType: asset.contentType,
        sizeBytes: asset.sizeBytes,
      })),
    },
  };
}

async function enrichXiaohongshu(
  ctx: EnrichmentContext,
): Promise<ProviderEnrichmentResult> {
  const detail = await requireWxmp(ctx).parseXiaohongshuNote(ctx.url);
  const started = await requireWxmp(ctx).startXiaohongshuDownload([ctx.url]);
  const wxmpTaskId = started.taskId;
  await reportStage2(ctx, {
    status: "downloading",
    progress: 15,
    stage: "xhs_download",
    wxmpTaskId,
    output: { wxmpTaskId, noteId: detail.note_id ?? null },
  });

  const deadline =
    Date.now() + serverConfig.crawler.downloadVideoTimeout * 1000;
  let downloadedPath: string | null = null;
  while (Date.now() < deadline) {
    ctx.job.abortSignal.throwIfAborted();
    const task =
      await requireWxmp(ctx).getXiaohongshuDownloadStatus(wxmpTaskId);
    if (task.status === "failed" || task.status === "cancelled") {
      const detailError =
        task.results?.find((item) => item.error)?.error ??
        task.error ??
        task.current ??
        task.status;
      throw new Error(`wxmp 小红书下载失败: ${detailError}`);
    }
    if (task.status === "completed") {
      const result =
        task.results?.find((item) => item.success && item.path) ??
        task.results?.find((item) => item.success);
      if (!result) {
        throw new Error("wxmp 小红书任务完成但没有返回结果");
      }
      downloadedPath = result.path ?? null;
      break;
    }
    const total = Math.max(1, task.total ?? 1);
    const completed = Math.max(0, task.completed ?? 0);
    const progress = Math.max(
      15,
      Math.min(85, Math.round((completed / total) * 85)),
    );
    await reportStage2(ctx, {
      status: "downloading",
      progress,
      stage: task.current ?? task.status,
    });
    await sleep(POLL_INTERVAL_MS, ctx.job.abortSignal);
  }

  if (!downloadedPath && detail.note_id) {
    const history = await requireWxmp(ctx).listXiaohongshuHistory();
    const historyItem = history.find(
      (item) => item.note_id === detail.note_id && item.success && item.path,
    );
    downloadedPath = historyItem?.path ?? null;
  }
  if (!downloadedPath) {
    throw new Error("等待 wxmp 小红书下载超时或缺少结果路径");
  }

  const localPath = mapWxmpResultPath(downloadedPath);
  const stats = await fs.promises.stat(localPath);
  const isVideo =
    detail.type === "视频" ||
    Boolean(detail.video || detail.video_candidates?.length) ||
    stats.isFile();

  if (isVideo) {
    if (!stats.isFile()) {
      throw new Error(`小红书视频下载结果不是文件: ${localPath}`);
    }
    const noteId =
      cleanText(detail.note_id) ??
      path.basename(localPath, path.extname(localPath));
    const fileNamePrefix = `xhs-${noteId}-`;
    await cleanupPreviousAssetFiles({
      userId: ctx.userId,
      bookmarkId: ctx.bookmarkId,
      fileNamePrefix,
    });
    const sidecars = await persistSidecarFiles({
      ctx,
      videoPath: localPath,
      fileNamePrefix,
    });
    return {
      kind: "video",
      wxmpTaskId,
      localVideoPath: localPath,
      stage2Output: {
        provider: ctx.provider,
        wxmpTaskId,
        noteId: detail.note_id ?? null,
        noteType: "视频",
        title: cleanText(detail.title),
        author: cleanText(detail.author?.nickname),
        watermarked: Boolean(detail.video_watermarked),
        sidecarAssets: sidecars.map((asset) => ({
          assetId: asset.assetId,
          fileName: asset.fileName,
          contentType: asset.contentType,
          sizeBytes: asset.sizeBytes,
        })),
      },
    };
  }

  if (!stats.isDirectory()) {
    throw new Error(`小红书图文下载结果不是目录: ${localPath}`);
  }
  const noteId = cleanText(detail.note_id) ?? "note";
  const fileNamePrefix = `xhs-${noteId}-`;
  await cleanupPreviousAssetFiles({
    userId: ctx.userId,
    bookmarkId: ctx.bookmarkId,
    fileNamePrefix,
  });
  const images = await persistDirectoryImages({
    ctx,
    directory: localPath,
    fileNamePrefix,
  });
  const noteText = [
    cleanText(detail.title),
    cleanText(detail.desc),
    detail.tags?.length
      ? `标签：${detail.tags.filter(Boolean).join("、")}`
      : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join("\n\n");
  const transcript =
    noteText || ctx.bookmarkTitle || ctx.linkTitle || "小红书笔记";
  const textAsset = await persistBufferAsset({
    userId: ctx.userId,
    bookmarkId: ctx.bookmarkId,
    data: Buffer.from(`${transcript}\n`, "utf8"),
    fileName: `${fileNamePrefix}note.txt`,
    contentType: ASSET_TYPES.TEXT_PLAIN,
    assetType: AssetTypes.USER_UPLOADED,
  });
  const assetSummary = [...images, textAsset].map((asset) => ({
    assetId: asset.assetId,
    fileName: asset.fileName,
    contentType: asset.contentType,
    sizeBytes: asset.sizeBytes,
  }));

  return {
    kind: "text",
    wxmpTaskId,
    transcript,
    stage2Output: {
      provider: ctx.provider,
      wxmpTaskId,
      noteId: detail.note_id ?? null,
      noteType: "图文",
      title: cleanText(detail.title),
      author: cleanText(detail.author?.nickname),
      assets: assetSummary,
    },
  };
}

const BUGPK_FIRST_PROVIDERS = new Set<string>([
  BILIBILI_PROVIDER_ID,
  XIAOHONGSHU_PROVIDER_ID,
]);

function recordBugPkLog(
  ctx: EnrichmentContext,
  fields: {
    stage: string;
    requestId?: string | null;
    result?: "success" | "failed";
    error?: string;
  },
): void {
  const logFields: {
    "bookmark.id": string;
    "bugpk.stage": string;
    "bugpk.request_id"?: string;
    "bugpk.result"?: string;
  } = {
    "bookmark.id": ctx.bookmarkId,
    "bugpk.stage": fields.stage,
  };
  if (fields.requestId) {
    logFields["bugpk.request_id"] = fields.requestId;
  }
  if (fields.result) {
    logFields["bugpk.result"] = fields.result;
  }
  addLogFields<"enrichmentWorker.run">(logFields);

  const context = `bookmark=${ctx.bookmarkId} requestId=${fields.requestId ?? "n/a"} stage=${fields.stage}`;
  if (fields.error) {
    logger.warn(
      `[Enrichment][${ctx.job.id}] BugPk ${context} failed: ${fields.error}`,
    );
  } else {
    logger.info(`[Enrichment][${ctx.job.id}] BugPk ${context}`);
  }
}

async function tryEnrichWithBugPk(
  ctx: EnrichmentContext,
): Promise<ProviderEnrichmentResult | null> {
  const config = ctx.integrations.bugpk;
  if (!config || !config.enabled) {
    return null;
  }

  const startedAt = Date.now();
  let requestId: string | null = null;
  try {
    ctx.job.abortSignal.throwIfAborted();
    recordBugPkLog(ctx, { stage: "resolve" });
    await reportStage2(ctx, {
      status: "resolving",
      progress: 8,
      stage: "bugpk_resolve",
      output: {
        provider: ctx.provider,
        bookmarkId: ctx.bookmarkId,
        resolver: "bugpk",
        requestId: null,
      },
    });

    const media = await createBugPkClient(config).parseWork(ctx.url, {
      signal: ctx.job.abortSignal,
    });
    requestId = media.requestId;
    recordBugPkLog(ctx, {
      stage: "resolved",
      requestId,
      result: "success",
    });

    const candidates = selectBugPkVideoCandidates(media);
    if (candidates.length === 0) {
      throw new BugPkMediaError(
        `BugPk 返回的媒体类型暂不支持直接下载: ${media.type || "unknown"}`,
        { fallback: true, requestId },
      );
    }

    await reportStage2(ctx, {
      status: "downloading",
      progress: 20,
      stage: "bugpk_download",
      output: {
        provider: ctx.provider,
        bookmarkId: ctx.bookmarkId,
        resolver: "bugpk",
        requestId,
        bugpkType: media.type || null,
        candidateCount: candidates.length,
      },
    });

    const maxSizeBytes =
      serverConfig.crawler.maxVideoDownloadSize > 0
        ? serverConfig.crawler.maxVideoDownloadSize * 1024 * 1024
        : 0;
    const downloaded = await downloadBugPkVideo({
      candidates,
      bookmarkId: ctx.bookmarkId,
      abortSignal: ctx.job.abortSignal,
      timeoutMs: serverConfig.crawler.downloadVideoTimeout * 1000,
      maxSizeBytes,
      requestId,
    });

    const durationMs = Date.now() - startedAt;
    recordBugPkLog(ctx, {
      stage: "downloaded",
      requestId,
      result: "success",
    });
    addLogFields<"enrichmentWorker.run">({
      "enrichment.resolver": "bugpk",
    });
    ctx.resolverAttempts.push({
      resolver: "bugpk",
      ok: true,
      requestId,
      durationMs,
    });

    return {
      kind: "video",
      wxmpTaskId: null,
      localVideoPath: downloaded.filePath,
      cleanupPaths: [downloaded.filePath],
      stage2Output: {
        provider: ctx.provider,
        bookmarkId: ctx.bookmarkId,
        resolver: "bugpk",
        requestId,
        bugpkType: media.type || null,
        title:
          media.title ??
          cleanText(ctx.bookmarkTitle) ??
          cleanText(ctx.linkTitle),
        author: media.authorName,
        quality: downloaded.candidate.quality ?? media.quality,
        candidate: {
          source: downloaded.candidate.source,
          label: downloaded.candidate.label,
        },
        sourceVideo: path.basename(downloaded.filePath),
        sizeBytes: downloaded.sizeBytes,
        sha256: downloaded.sha256,
        durationMs,
        attempts: ctx.resolverAttempts,
      },
    };
  } catch (error) {
    if (
      ctx.job.abortSignal.aborted ||
      (error instanceof BugPkApiError && error.aborted) ||
      (error instanceof BugPkMediaError && (!error.fallback || error.aborted))
    ) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    requestId =
      requestId ??
      (error instanceof BugPkApiError ? error.requestId : null) ??
      (error instanceof BugPkMediaError ? error.requestId : null);
    const durationMs = Date.now() - startedAt;
    recordBugPkLog(ctx, {
      stage: "failed",
      requestId,
      result: "failed",
      error: message,
    });
    ctx.resolverAttempts.push({
      resolver: "bugpk",
      ok: false,
      requestId,
      durationMs,
      error: message,
    });
    if (ctx.pipelineRunId) {
      await updatePipelineStageProgress({
        runId: ctx.pipelineRunId,
        stage: 2,
        progress: 12,
        outputJson: {
          provider: ctx.provider,
          bookmarkId: ctx.bookmarkId,
          resolver: "bugpk",
          requestId,
          error: message,
          fallback: "wxmp",
          attempts: ctx.resolverAttempts,
        },
      }).catch(() => undefined);
    }
    return null;
  }
}

async function enrichByProvider(
  ctx: EnrichmentContext,
): Promise<ProviderEnrichmentResult> {
  if (BUGPK_FIRST_PROVIDERS.has(ctx.provider)) {
    const bugpkResult = await tryEnrichWithBugPk(ctx);
    if (bugpkResult) {
      return bugpkResult;
    }
  }

  let result: ProviderEnrichmentResult;
  switch (ctx.provider) {
    case WECHAT_CHANNELS_PROVIDER_ID:
      result = await enrichWechatChannels(ctx);
      break;
    case WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID:
      result = await enrichWechatOfficialAccount(ctx);
      break;
    case BILIBILI_PROVIDER_ID:
      result = await enrichBilibili(ctx);
      break;
    case XIAOHONGSHU_PROVIDER_ID:
      result = await enrichXiaohongshu(ctx);
      break;
    default:
      throw new Error(`不支持的 enrichment provider: ${ctx.provider}`);
  }

  addLogFields<"enrichmentWorker.run">({
    "enrichment.resolver": "wxmp",
  });
  result.stage2Output = {
    ...result.stage2Output,
    resolver: "wxmp",
    ...(ctx.resolverAttempts.length > 0
      ? { fallbackFrom: "bugpk", attempts: ctx.resolverAttempts }
      : {}),
  };
  return result;
}

async function uploadVideoAndCompleteStage2(
  ctx: EnrichmentContext,
  result: Extract<ProviderEnrichmentResult, { kind: "video" }>,
): Promise<void> {
  const minio = ctx.integrations.minio;
  if (!minio) {
    throw new Error("MinIO 尚未在管理员页面配置");
  }
  const stats = await fs.promises.stat(result.localVideoPath);
  const sha256 = await sha256File(result.localVideoPath);
  const contentType = contentTypeForPath(result.localVideoPath);
  const fileName = path.basename(result.localVideoPath);
  const objectKey = `${ctx.provider}/${ctx.bookmarkId}/${fileName}`;

  await reportStage2(ctx, {
    status: "uploading",
    progress: 90,
    stage: "minio_upload",
  });
  addLogFields<"enrichmentWorker.run">({
    "enrichment.status": "uploading",
  });

  await uploadFileToMinio({
    config: minio,
    filePath: result.localVideoPath,
    objectKey,
    contentType,
    sha256,
  });

  await updateJob(ctx.jobRowId, {
    status: "completed",
    progress: 100,
    stage: "done",
    error: null,
    bucket: minio.bucket,
    objectKey,
    fileName,
    contentType,
    sizeBytes: stats.size,
    sha256,
    ...(result.wxmpTaskId ? { wxmpTaskId: result.wxmpTaskId } : {}),
  });
  addLogFields<"enrichmentWorker.run">({
    "enrichment.status": "completed",
  });
  logger.info(
    `[Enrichment][${ctx.job.id}] Uploaded ${fileName} to ${minio.bucket}/${objectKey} (${stats.size} bytes)`,
  );

  const stage2Output = {
    ...result.stage2Output,
    bucket: minio.bucket,
    objectKey,
    fileName,
    sizeBytes: stats.size,
    sha256,
    contentType,
  };
  if (ctx.pipelineRunId) {
    await completePipelineStage({
      runId: ctx.pipelineRunId,
      stage: 2,
      output: stage2Output,
    });
    ctx.onStage2Completed();
  }

  if (ctx.integrations.videocaptioner) {
    try {
      await Stage3Queue.enqueue(
        {
          bookmarkId: ctx.bookmarkId,
          provider: "videocaptioner-rpc",
          pipelineRunId: ctx.pipelineRunId,
        },
        {
          priority: ctx.job.priority,
          groupId: ctx.userId,
          idempotencyKey: `stage3:${ctx.bookmarkId}:${ctx.job.id}`,
        },
      );
      logger.info(
        `[Enrichment][${ctx.job.id}] Enqueued Stage 3 VideoCaptioner RPC job for bookmark ${ctx.bookmarkId}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(
        `[Enrichment][${ctx.job.id}] Failed to enqueue Stage 3 job for bookmark ${ctx.bookmarkId}: ${message}`,
      );
      await updateJob(ctx.jobRowId, {
        stage: "stage3_enqueue_failed",
        error: `阶段三入队失败: ${message}`,
      });
      if (ctx.pipelineRunId) {
        await failPipelineStage({
          runId: ctx.pipelineRunId,
          stage: 2,
          error,
        }).catch(() => undefined);
      }
      throw new Error(`阶段三入队失败: ${message}`);
    }
  } else if (ctx.pipelineRunId) {
    await skipRemainingPipelineStages({
      runId: ctx.pipelineRunId,
      fromStage: 3,
      reason: "VideoCaptioner RPC 未配置，已跳过阶段 3/4",
    });
  }
}

async function completeTextStage2AndDispatchStage4(
  ctx: EnrichmentContext,
  result: Extract<ProviderEnrichmentResult, { kind: "text" }>,
): Promise<void> {
  await updateJob(ctx.jobRowId, {
    status: "completed",
    progress: 100,
    stage: "done",
    error: null,
    bucket: null,
    objectKey: null,
    ...(result.wxmpTaskId ? { wxmpTaskId: result.wxmpTaskId } : {}),
  });
  addLogFields<"enrichmentWorker.run">({
    "enrichment.status": "completed",
  });
  if (ctx.pipelineRunId) {
    await completePipelineStage({
      runId: ctx.pipelineRunId,
      stage: 2,
      output: result.stage2Output,
    });
    ctx.onStage2Completed();
  }

  let stage3Skipped = false;
  try {
    const stage3JobId = await upsertStage3TextJob({
      bookmarkId: ctx.bookmarkId,
      provider: ctx.provider,
      transcript: result.transcript,
    });
    if (ctx.pipelineRunId) {
      await completePipelineStage({
        runId: ctx.pipelineRunId,
        stage: 3,
        status: "cancelled",
        output: {
          skipped: true,
          reason: "图文内容无需视频转码，直接使用正文进行 Karakeep LLM 提取",
          provider: ctx.provider,
          textChars: result.transcript.length,
        },
      });
      stage3Skipped = true;
    }
    await OpenAIQueue.enqueue(
      {
        bookmarkId: ctx.bookmarkId,
        type: "video-enrich",
        stage3JobId,
        pipelineRunId: ctx.pipelineRunId,
      },
      {
        priority: ctx.job.priority,
        groupId: ctx.userId,
        idempotencyKey: `video-enrich:${ctx.bookmarkId}:${stage3JobId}`,
      },
    );
    logger.info(
      `[Enrichment][${ctx.job.id}] Dispatching ${ctx.provider} content to Karakeep LLM (stage4) for bookmark ${ctx.bookmarkId}`,
    );
  } catch (error) {
    if (ctx.pipelineRunId) {
      await failPipelineStage({
        runId: ctx.pipelineRunId,
        stage: stage3Skipped ? 4 : 3,
        error,
      }).catch(() => undefined);
    }
    throw error;
  }
}

async function findReusableStage2Video(input: {
  bookmarkId: string;
  userId: string;
  provider: string;
}) {
  const enrichment = await db.query.bookmarkEnrichments.findFirst({
    where: eq(bookmarkEnrichments.bookmarkId, input.bookmarkId),
  });
  if (
    !enrichment ||
    enrichment.provider !== input.provider ||
    enrichment.status !== "completed" ||
    !enrichment.contentType?.startsWith("video/")
  ) {
    return null;
  }

  const asset = await db.query.assets.findFirst({
    where: and(
      eq(assets.bookmarkId, input.bookmarkId),
      eq(assets.userId, input.userId),
      eq(assets.assetType, AssetTypes.LINK_VIDEO),
      like(assets.fileName, "stage3-source.%"),
    ),
    orderBy: [desc(assets.createdAt), desc(assets.id)],
  });
  if (!asset) {
    return null;
  }

  try {
    const size = await getAssetSize({
      userId: input.userId,
      assetId: asset.id,
    });
    if (size <= 0) {
      return null;
    }
  } catch {
    return null;
  }
  return asset;
}

async function runEnrichment(job: DequeuedJob<ZEnrichmentRequest>) {
  const { bookmarkId, provider, pipelineRunId } = job.data;
  addLogFields<"enrichmentWorker.run">({
    "bookmark.id": bookmarkId,
    "enrichment.provider": provider,
  });

  let jobRowId: string | null = null;
  let stage2Completed = false;
  try {
    if (pipelineRunId) {
      await startPipelineStage({
        runId: pipelineRunId,
        stage: 2,
        attempt: job.runNumber + 1,
        progress: 5,
      });
    }
    if (!isCustomParseProviderId(provider)) {
      throw new Error(`不支持的 enrichment provider: ${provider}`);
    }

    const details = await getBookmarkDetails(bookmarkId);
    const integrations = await getStoredIntegrationsConfig(db);
    const reusableVideo = await findReusableStage2Video({
      bookmarkId,
      userId: details.userId,
      provider,
    });
    if (reusableVideo) {
      stage2Completed = true;
      if (pipelineRunId) {
        await completePipelineStage({
          runId: pipelineRunId,
          stage: 2,
          status: "cancelled",
          output: {
            skipped: true,
            reason: "阶段二视频提取已成功，复用已有视频，不再重新下载",
            provider,
            reusedAssetId: reusableVideo.id,
            fileName: reusableVideo.fileName,
            contentType: reusableVideo.contentType,
            sizeBytes: reusableVideo.size,
          },
        });
      }
      logger.info(
        `[Enrichment][${job.id}] Skipping Stage 2 download; reusing video asset ${reusableVideo.id} for bookmark ${bookmarkId}`,
      );

      if (integrations.videocaptioner) {
        try {
          await Stage3Queue.enqueue(
            {
              bookmarkId,
              provider: "videocaptioner-rpc",
              pipelineRunId,
              reusedVideoAssetId: reusableVideo.id,
            },
            {
              priority: job.priority,
              groupId: details.userId,
              idempotencyKey: `stage3:${bookmarkId}:${job.id}`,
            },
          );
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          logger.error(
            `[Enrichment][${job.id}] Failed to enqueue Stage 3 job for bookmark ${bookmarkId}: ${message}`,
          );
          if (pipelineRunId) {
            await failPipelineStage({
              runId: pipelineRunId,
              stage: 3,
              error,
            }).catch(() => undefined);
          }
          throw new Error(`阶段三入队失败: ${message}`);
        }
      } else if (pipelineRunId) {
        await skipRemainingPipelineStages({
          runId: pipelineRunId,
          fromStage: 3,
          reason: "VideoCaptioner RPC 未配置，已跳过阶段 3/4",
        });
      }
      return;
    }

    jobRowId = await upsertJobRow(bookmarkId, provider);
    const ctx: EnrichmentContext = {
      job,
      jobRowId,
      bookmarkId,
      userId: details.userId,
      url: details.url,
      provider,
      bookmarkTitle: details.title,
      linkTitle: details.linkTitle,
      linkDescription: details.linkDescription,
      bannerAssetId: details.imageAssetId ?? null,
      pipelineRunId,
      integrations,
      wxmp: integrations.wxmp ? createWxmpClient(integrations.wxmp) : null,
      resolverAttempts: [],
      onStage2Completed: () => {
        stage2Completed = true;
      },
    };

    const result = await enrichByProvider(ctx);
    result.stage2Output = {
      ...result.stage2Output,
      bookmarkId: ctx.bookmarkId,
    };
    try {
      if (result.kind === "video") {
        await uploadVideoAndCompleteStage2(ctx, result);
      } else {
        await completeTextStage2AndDispatchStage4(ctx, result);
      }
    } finally {
      for (const cleanupPath of result.cleanupPaths ?? []) {
        await fs.promises.rm(cleanupPath, { force: true }).catch((error) => {
          logger.warn(
            `[Enrichment][${ctx.job.id}] Failed to remove temporary BugPk file ${cleanupPath}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pipelineRunId && !stage2Completed) {
      await failPipelineStage({
        runId: pipelineRunId,
        stage: 2,
        error,
      }).catch(() => undefined);
    }
    if (jobRowId) {
      await updateJob(jobRowId, {
        status: "failed",
        error: message,
        stage: "failed",
      }).catch(() => undefined);
    }
    addLogFields<"enrichmentWorker.run">({
      "enrichment.status": "failed",
    });
    throw error;
  }
}
