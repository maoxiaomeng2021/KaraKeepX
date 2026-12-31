import { z } from "zod";

import type { BugPkIntegrationConfig } from "@karakeep/shared/types/integrations";

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

const PARSE_PATH = "/api/svparse";
const DEFAULT_TIMEOUT_MS = 30_000;
const TEST_URL = "https://example.invalid/karakeep-bugpk-connection-test";

const zBugPkAuthorSchema = z.looseObject({
  name: z.string().nullish(),
  id: z.string().nullish(),
  avatar: z.string().nullish(),
});

const zBugPkVideoBackupSchema = z.looseObject({
  label: z.string().nullish(),
  quality: z.string().nullish(),
  gear_name: z.string().nullish(),
  url: z.string().nullish(),
  size: z.number().nullish(),
  bit_rate: z.number().nullish(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  format: z.string().nullish(),
  codec: z.string().nullish(),
});

const zBugPkDataSchema = z.looseObject({
  type: z.string().nullish(),
  title: z.string().nullish(),
  desc: z.string().nullish(),
  author: zBugPkAuthorSchema.nullish(),
  cover: z.string().nullish(),
  url: z.string().nullish(),
  quality: z.string().nullish(),
  duration: z.number().nullish(),
  size: z.number().nullish(),
  size_label: z.string().nullish(),
  images: z.array(z.string()).nullish(),
  live_photo: z.array(z.unknown()).nullish(),
  video_backup: z.array(zBugPkVideoBackupSchema).nullish(),
  create_time: z.number().nullish(),
  publish_time: z.string().nullish(),
});

export interface BugPkVideoBackup {
  url: string;
  label: string | null;
  quality: string | null;
  gearName: string | null;
  sizeBytes: number | null;
  bitRate: number | null;
  width: number | null;
  height: number | null;
  format: string | null;
  codec: string | null;
}

export interface BugPkMediaResult {
  requestId: string | null;
  type: string;
  title: string | null;
  description: string | null;
  authorName: string | null;
  authorId: string | null;
  authorAvatar: string | null;
  coverUrl: string | null;
  videoUrl: string | null;
  quality: string | null;
  durationSecs: number | null;
  sizeBytes: number | null;
  images: string[];
  livePhotoCount: number;
  videoBackup: BugPkVideoBackup[];
  createTime: number | null;
  publishTime: string | null;
}

export interface BugPkErrorDetails {
  httpStatus?: number;
  code?: number | null;
  requestId?: string | null;
  reason?: string | null;
  retryable?: boolean;
  aborted?: boolean;
  timeout?: boolean;
}

export class BugPkApiError extends Error {
  public readonly httpStatus: number | null;
  public readonly code: number | null;
  public readonly requestId: string | null;
  public readonly reason: string | null;
  public readonly retryable: boolean;
  public readonly aborted: boolean;
  public readonly timeout: boolean;

  constructor(message: string, details: BugPkErrorDetails = {}) {
    super(message);
    this.name = "BugPkApiError";
    this.httpStatus = details.httpStatus ?? null;
    this.code = details.code ?? null;
    this.requestId = details.requestId ?? null;
    this.reason = details.reason ?? null;
    this.retryable = details.retryable ?? false;
    this.aborted = details.aborted ?? false;
    this.timeout = details.timeout ?? false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readPositiveNumber(value: unknown): number | null {
  const number = readNumber(value);
  return number !== null && number > 0 ? number : null;
}

function readRequestId(body: unknown, headers?: Headers): string | null {
  if (isRecord(body)) {
    const fromBody =
      readNonEmptyString(body.requestId) ??
      readNonEmptyString(body.request_id) ??
      readNonEmptyString(body.traceId);
    if (fromBody) {
      return fromBody;
    }
  }
  if (headers) {
    return (
      readNonEmptyString(headers.get("x-request-id")) ??
      readNonEmptyString(headers.get("x-trace-id"))
    );
  }
  return null;
}

function readBodyCode(body: unknown): number | null {
  if (!isRecord(body)) {
    return null;
  }
  return readNumber(body.code);
}

function readBodyReason(body: unknown): string | null {
  if (!isRecord(body)) {
    return null;
  }
  return (
    readNonEmptyString(body.msg) ??
    readNonEmptyString(body.message) ??
    readNonEmptyString(body.error)
  );
}

function isAbortLike(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === "AbortError" || error.name === "TimeoutError";
}

function combineSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return callerSignal
    ? AbortSignal.any([timeoutSignal, callerSignal])
    : timeoutSignal;
}

async function readJsonBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function normalizeMedia(
  data: z.infer<typeof zBugPkDataSchema>,
  requestId: string | null,
): BugPkMediaResult {
  const backup = (data.video_backup ?? [])
    .map((entry): BugPkVideoBackup | null => {
      const url = readNonEmptyString(entry.url);
      if (!url) {
        return null;
      }
      return {
        url,
        label: readNonEmptyString(entry.label),
        quality: readNonEmptyString(entry.quality),
        gearName: readNonEmptyString(entry.gear_name),
        sizeBytes: readPositiveNumber(entry.size),
        bitRate: readPositiveNumber(entry.bit_rate),
        width: readPositiveNumber(entry.width),
        height: readPositiveNumber(entry.height),
        format: readNonEmptyString(entry.format),
        codec: readNonEmptyString(entry.codec),
      };
    })
    .filter((entry): entry is BugPkVideoBackup => entry !== null);

  return {
    requestId,
    type: readNonEmptyString(data.type) ?? "",
    title: readNonEmptyString(data.title),
    description: readNonEmptyString(data.desc),
    authorName: readNonEmptyString(data.author?.name),
    authorId: readNonEmptyString(data.author?.id),
    authorAvatar: readNonEmptyString(data.author?.avatar),
    coverUrl: readNonEmptyString(data.cover),
    videoUrl: readNonEmptyString(data.url),
    quality: readNonEmptyString(data.quality),
    durationSecs: readNumber(data.duration),
    sizeBytes: readPositiveNumber(data.size),
    images: (data.images ?? [])
      .map((image) => readNonEmptyString(image))
      .filter((image): image is string => image !== null),
    livePhotoCount: data.live_photo?.length ?? 0,
    videoBackup: backup,
    createTime: readPositiveNumber(data.create_time),
    publishTime: readNonEmptyString(data.publish_time),
  };
}

export class BugPkClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(
    config: Pick<BugPkIntegrationConfig, "baseUrl" | "apiKey"> & {
      timeoutMs?: number;
    },
    fetchImpl: FetchLike = fetch,
  ) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = fetchImpl;
  }

  private buildEndpoint(workUrl: string): string {
    const endpoint = new URL(`${this.baseUrl}${PARSE_PATH}`);
    endpoint.searchParams.set("url", workUrl);
    return endpoint.toString();
  }

  private async request(
    workUrl: string,
    signal?: AbortSignal,
  ): Promise<{ response: Response; body: unknown; requestId: string | null }> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.buildEndpoint(workUrl), {
        method: "GET",
        headers: {
          "X-API-Key": this.apiKey,
          Accept: "application/json",
        },
        signal: combineSignal(this.timeoutMs, signal),
        redirect: "error",
      });
    } catch (error) {
      if (isAbortLike(error)) {
        const abortedByCaller = signal?.aborted ?? false;
        throw new BugPkApiError(
          abortedByCaller
            ? "BugPk 解析已取消"
            : `BugPk 请求超时（${this.timeoutMs}ms）`,
          {
            aborted: abortedByCaller,
            timeout: !abortedByCaller,
            retryable: !abortedByCaller,
          },
        );
      }
      throw new BugPkApiError(
        `BugPk 请求失败: ${error instanceof Error ? error.message : String(error)}`,
        { retryable: true },
      );
    }

    const body = await readJsonBody(response);
    const requestId = readRequestId(body, response.headers);
    return { response, body, requestId };
  }

  async parseWork(
    workUrl: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<BugPkMediaResult> {
    const { response, body, requestId } = await this.request(
      workUrl,
      options.signal,
    );
    const code = readBodyCode(body);
    const reason = readBodyReason(body);

    if (response.status !== 200) {
      throw new BugPkApiError(
        `BugPk 接口返回 HTTP ${response.status}${
          code !== null ? `（code=${code}）` : ""
        }${reason ? `：${reason}` : ""}`,
        {
          httpStatus: response.status,
          code,
          requestId,
          reason,
          retryable:
            response.status === 408 ||
            response.status === 429 ||
            response.status >= 500,
        },
      );
    }

    if (!isRecord(body)) {
      throw new BugPkApiError("BugPk 响应不是有效的 JSON 对象", {
        httpStatus: response.status,
        requestId,
        retryable: true,
      });
    }

    if (code !== 200) {
      throw new BugPkApiError(
        `BugPk 解析失败${code !== null ? `（code=${code}）` : ""}${
          reason ? `：${reason}` : ""
        }`,
        {
          httpStatus: response.status,
          code,
          requestId,
          reason,
          retryable:
            code === 408 ||
            code === 429 ||
            (code !== null && code >= 500 && code < 600),
        },
      );
    }

    const data = body.data;
    if (!isRecord(data)) {
      throw new BugPkApiError("BugPk 响应缺少媒体对象", {
        httpStatus: response.status,
        code,
        requestId,
        retryable: false,
      });
    }

    const parsed = zBugPkDataSchema.safeParse(data);
    if (!parsed.success) {
      throw new BugPkApiError(
        `BugPk 响应格式不符合预期: ${parsed.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "data"} ${issue.message}`)
          .join("; ")}`,
        {
          httpStatus: response.status,
          code,
          requestId,
          retryable: false,
        },
      );
    }

    return normalizeMedia(parsed.data, requestId);
  }

  /**
   * The gateway checks the API key before validating the target URL, so a
   * request with a deliberately invalid URL still proves both reachability and
   * credentials when it is not rejected with 401/403.
   */
  async testConnection(
    options: { signal?: AbortSignal } = {},
  ): Promise<{ requestId: string | null }> {
    const { response, body, requestId } = await this.request(
      TEST_URL,
      options.signal,
    );
    if (response.status === 401 || response.status === 403) {
      const reason = readBodyReason(body) ?? "鉴权失败";
      throw new BugPkApiError(
        `BugPk 鉴权失败（HTTP ${response.status}）：${reason}`,
        {
          httpStatus: response.status,
          code: readBodyCode(body),
          requestId,
          reason,
        },
      );
    }
    return { requestId };
  }
}

export function createBugPkClient(
  config: Pick<BugPkIntegrationConfig, "baseUrl" | "apiKey"> & {
    timeoutMs?: number;
  },
  fetchImpl?: FetchLike,
): BugPkClient {
  return new BugPkClient(config, fetchImpl);
}
