import { z } from "zod";

import type {
  TaskPaginationQuery,
  VideoCaptionerStatus,
  VideoCaptionerTaskSummary,
  VideoCaptionerTasksResponse,
} from "@karakeep/shared/types/integrations";

import { normalizeVideoCaptionerBaseUrl } from "./config";

const HEALTH_TIMEOUT_MS = 8_000;
const STATUS_TIMEOUT_MS = 8_000;

const zHealthResponse = z.looseObject({
  success: z.boolean(),
  status: z.string(),
});

const zStatusResponse = z.looseObject({
  success: z.boolean().optional(),
  status: z.string().optional(),
  queue_length: z.number().optional(),
  stats: z.record(z.string(), z.unknown()).optional(),
  current_task: z.unknown().nullable().optional(),
  error: z.string().optional(),
});

type FetchLike = typeof fetch;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function responseText(response: Response): Promise<string> {
  return (await response.text().catch(() => "")).trim().slice(0, 300);
}

export async function checkVideoCaptionerOnline(
  rawBaseUrl: string,
  fetchImpl: FetchLike = fetch,
): Promise<VideoCaptionerStatus> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(rawBaseUrl);
  const startedAt = Date.now();

  try {
    const healthResponse = await fetchImpl(`${baseUrl}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    if (!healthResponse.ok) {
      const detail = await responseText(healthResponse);
      throw new Error(
        detail
          ? `健康检查返回 HTTP ${healthResponse.status}: ${detail}`
          : `健康检查返回 HTTP ${healthResponse.status}`,
      );
    }
    const health = zHealthResponse.parse(await healthResponse.json());
    if (!health.success || health.status !== "healthy") {
      throw new Error(`服务未处于 healthy 状态: ${health.status}`);
    }

    let workerStatus: string | null = null;
    let queueLength: number | null = null;
    let stats: Record<string, number> | null = null;
    let statusError: string | null = null;

    try {
      const statusResponse = await fetchImpl(`${baseUrl}/status`, {
        method: "GET",
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      });
      if (!statusResponse.ok) {
        const detail = await responseText(statusResponse);
        throw new Error(
          detail
            ? `状态接口返回 HTTP ${statusResponse.status}: ${detail}`
            : `状态接口返回 HTTP ${statusResponse.status}`,
        );
      }
      const parsed = zStatusResponse.parse(await statusResponse.json());
      workerStatus = parsed.status ?? null;
      queueLength = parsed.queue_length ?? null;
      if (parsed.stats) {
        const numericStats = Object.fromEntries(
          Object.entries(parsed.stats).filter(
            (entry): entry is [string, number] =>
              typeof entry[1] === "number" && Number.isFinite(entry[1]),
          ),
        );
        stats = Object.keys(numericStats).length > 0 ? numericStats : null;
      }
    } catch (error) {
      statusError = `服务健康，但状态接口查询失败：${errorMessage(error)}`;
    }

    return {
      configured: true,
      online: true,
      baseUrl,
      latencyMs: Date.now() - startedAt,
      workerStatus,
      queueLength,
      stats,
      error: statusError,
    };
  } catch (error) {
    return {
      configured: true,
      online: false,
      baseUrl,
      latencyMs: Date.now() - startedAt,
      workerStatus: null,
      queueLength: null,
      stats: null,
      error: errorMessage(error),
    };
  }
}

const TASK_REQUEST_TIMEOUT_MS = 30_000;
const TASK_UPLOAD_TIMEOUT_MS = 10 * 60_000;
const TASK_POLL_TIMEOUT_MS = 15_000;
const TASK_FILE_TIMEOUT_MS = 10 * 60_000;

const zVideoCaptionerTaskSchema = z.looseObject({
  task_id: z.number(),
  state: z.string(),
  current_progress: z.number().optional(),
  current_message: z.string().optional(),
  error: z.string().nullable().optional(),
  trace_id: z.string().nullable().optional(),
  source_type: z.string().nullable().optional(),
  source_url: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  started_at: z.string().nullable().optional(),
  completed_at: z.string().nullable().optional(),
  video_path: z.string().nullable().optional(),
  audio_path: z.string().nullable().optional(),
  raw_subtitle_path: z.string().nullable().optional(),
  translated_subtitle_path: z.string().nullable().optional(),
  ass_subtitle_path: z.string().nullable().optional(),
  output_video_path: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  summary_path: z.string().nullable().optional(),
  summary_error: z.string().nullable().optional(),
  pipeline: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type VideoCaptionerTask = z.infer<typeof zVideoCaptionerTaskSchema>;

export type VideoCaptionerFileField =
  | "video_path"
  | "audio_path"
  | "raw_subtitle_path"
  | "translated_subtitle_path"
  | "ass_subtitle_path"
  | "output_video_path"
  | "summary_path";

function videoCaptionerTaskError(status: number, body: unknown): Error {
  const parsed = z
    .looseObject({
      error: z.string().optional(),
      message: z.string().optional(),
    })
    .safeParse(body);
  const detail = parsed.success
    ? (parsed.data.error ?? parsed.data.message)
    : undefined;
  return new Error(
    detail
      ? `VideoCaptioner 任务接口返回 HTTP ${status}: ${detail}`
      : `VideoCaptioner 任务接口返回 HTTP ${status}`,
  );
}

export async function createVideoCaptionerUrlTask(
  input: {
    baseUrl: string;
    url: string;
    traceId: string;
    language?: string;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ taskId: number; task: VideoCaptionerTask }> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(input.baseUrl);
  const response = await fetchImpl(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: input.url,
      traceId: input.traceId,
      language: input.language ?? "zh",
    }),
    signal: AbortSignal.timeout(TASK_REQUEST_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body || typeof body !== "object") {
    throw videoCaptionerTaskError(response.status, body);
  }
  const parsedBody = body as {
    success?: boolean;
    task_id?: number;
    task?: unknown;
    error?: string;
    message?: string;
  };
  if (!parsedBody.success || typeof parsedBody.task_id !== "number") {
    throw videoCaptionerTaskError(response.status, body);
  }
  const task = parsedBody.task
    ? zVideoCaptionerTaskSchema.parse(parsedBody.task)
    : await getVideoCaptionerTask(input.baseUrl, parsedBody.task_id, fetchImpl);
  return { taskId: parsedBody.task_id, task };
}

export async function createVideoCaptionerUploadTask(
  input: {
    baseUrl: string;
    file: Buffer;
    fileName: string;
    contentType: string;
    traceId: string;
    language?: string;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ taskId: number; task: VideoCaptionerTask }> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(input.baseUrl);
  const form = new FormData();
  form.append(
    "files",
    new Blob([new Uint8Array(input.file)], { type: input.contentType }),
    input.fileName,
  );
  form.append("language", input.language ?? "zh");
  form.append("traceId", input.traceId);
  const response = await fetchImpl(`${baseUrl}/api/tasks/upload`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(TASK_UPLOAD_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body || typeof body !== "object") {
    throw videoCaptionerTaskError(response.status, body);
  }
  const parsedBody = body as {
    success?: boolean;
    task_id?: number;
    task?: unknown;
    tasks?: (Record<string, unknown> & { task_id?: number })[];
    error?: string;
    message?: string;
  };
  const taskId = parsedBody.tasks?.[0]?.task_id ?? parsedBody.task_id;
  if (!parsedBody.success || typeof taskId !== "number") {
    throw videoCaptionerTaskError(response.status, body);
  }
  const returnedTask = parsedBody.task ?? parsedBody.tasks?.[0];
  const task =
    returnedTask && typeof returnedTask === "object" && "state" in returnedTask
      ? zVideoCaptionerTaskSchema.parse(returnedTask)
      : await getVideoCaptionerTask(input.baseUrl, taskId, fetchImpl);
  return { taskId, task };
}

export async function getVideoCaptionerTask(
  rawBaseUrl: string,
  taskId: number,
  fetchImpl: FetchLike = fetch,
): Promise<VideoCaptionerTask> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(rawBaseUrl);
  const response = await fetchImpl(`${baseUrl}/api/tasks/${taskId}`, {
    method: "GET",
    signal: AbortSignal.timeout(TASK_POLL_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({}));
  const parsedBody = body as {
    success?: boolean;
    task?: unknown;
    error?: string;
    message?: string;
  };
  if (!response.ok || !parsedBody.success || !parsedBody.task) {
    throw videoCaptionerTaskError(response.status, body);
  }
  return zVideoCaptionerTaskSchema.parse(parsedBody.task);
}

const TASK_LIST_TIMEOUT_MS = 15_000;

const zVideoCaptionerTasksResponseSchema = z.looseObject({
  success: z.boolean().optional(),
  tasks: z.array(zVideoCaptionerTaskSchema),
  page: z.number().int().optional(),
  page_size: z.number().int().optional(),
  pages: z.number().int().optional(),
  total: z.number().int().optional(),
  queue_length: z.number().int().nullable().optional(),
  processing_count: z.number().int().nullable().optional(),
  stats: z.record(z.string(), z.unknown()).nullable().optional(),
  error: z.string().optional(),
  message: z.string().optional(),
});

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function previewText(
  value: string | null | undefined,
  limit = 240,
): string | null {
  const normalized = (value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  return normalized.length > limit
    ? `${normalized.slice(0, limit - 1)}…`
    : normalized;
}

function nullableTime(value: string | null | undefined): string | null {
  return value && value.trim() ? value.trim() : null;
}

function taskDurationMs(task: VideoCaptionerTask): number | null {
  const startedAt = Date.parse(task.started_at ?? task.created_at ?? "");
  if (!Number.isFinite(startedAt)) return null;
  const terminal = ["completed", "failed", "cancelled"].includes(task.state);
  const finishedAt = terminal
    ? Date.parse(task.completed_at ?? "")
    : Date.now();
  if (!Number.isFinite(finishedAt)) return null;
  return Math.max(0, Math.round(finishedAt - startedAt));
}

function toVideoCaptionerTaskSummary(
  task: VideoCaptionerTask,
): VideoCaptionerTaskSummary {
  const traceId = task.trace_id?.trim() || null;
  const bookmarkPrefix = "karakeep:stage3:";
  const bookmarkId = traceId?.startsWith(bookmarkPrefix)
    ? traceId.slice(bookmarkPrefix.length) || null
    : null;
  return {
    taskId: task.task_id,
    state: task.state,
    progress: clampPercent((task.current_progress ?? 0) / 100),
    message: task.current_message?.trim() || null,
    error: task.error?.trim() || null,
    traceId,
    bookmarkId,
    sourceType: task.source_type?.trim() || null,
    createdAt: nullableTime(task.created_at),
    startedAt: nullableTime(task.started_at),
    completedAt: nullableTime(task.completed_at),
    durationMs: taskDurationMs(task),
    hasVideo: Boolean(task.video_path),
    hasAudio: Boolean(task.audio_path),
    hasRawSubtitle: Boolean(task.raw_subtitle_path),
    hasTranslatedSubtitle: Boolean(task.translated_subtitle_path),
    hasAssSubtitle: Boolean(task.ass_subtitle_path),
    hasSummary: Boolean(task.summary?.trim()),
    summaryError: task.summary_error?.trim() || null,
    summaryPreview: previewText(task.summary),
    descriptionPreview: previewText(task.description),
    asrEmpty: !(
      task.raw_subtitle_path ||
      task.translated_subtitle_path ||
      task.ass_subtitle_path
    ),
  };
}

function numericStats(
  stats: Record<string, unknown> | null | undefined,
): Record<string, number> | null {
  if (!stats) return null;
  const numeric = Object.fromEntries(
    Object.entries(stats).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1]),
    ),
  );
  return Object.keys(numeric).length > 0 ? numeric : null;
}

export async function fetchVideoCaptionerTaskPage(
  rawBaseUrl: string,
  opts: Partial<TaskPaginationQuery> = {},
  fetchImpl: FetchLike = fetch,
): Promise<VideoCaptionerTasksResponse> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(rawBaseUrl);
  const page = Math.max(1, Math.trunc(opts.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(opts.pageSize ?? 10)));
  const response = await fetchImpl(
    `${baseUrl}/api/tasks?page=${page}&page_size=${pageSize}`,
    {
      method: "GET",
      signal: AbortSignal.timeout(TASK_LIST_TIMEOUT_MS),
    },
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body || typeof body !== "object") {
    throw videoCaptionerTaskError(response.status, body);
  }
  const parsed = zVideoCaptionerTasksResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error(
      `VideoCaptioner 任务列表格式异常: ${parsed.error.message.slice(0, 300)}`,
    );
  }
  if (parsed.data.success === false) {
    throw videoCaptionerTaskError(response.status, body);
  }
  const tasks = parsed.data.tasks.map(toVideoCaptionerTaskSummary);
  const total = parsed.data.total ?? tasks.length;
  const totalPages = Math.max(
    1,
    parsed.data.pages ?? Math.ceil(total / pageSize),
  );
  return {
    configured: true,
    connected: true,
    error: null,
    tasks,
    page: Math.max(1, parsed.data.page ?? page),
    pageSize: Math.max(1, parsed.data.page_size ?? pageSize),
    total,
    totalPages,
    queueLength: parsed.data.queue_length ?? null,
    processingCount: parsed.data.processing_count ?? null,
    stats: numericStats(parsed.data.stats),
  };
}

export async function fetchVideoCaptionerFile(
  rawBaseUrl: string,
  taskId: number,
  field: VideoCaptionerFileField,
  fetchImpl: FetchLike = fetch,
): Promise<Response> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(rawBaseUrl);
  const response = await fetchImpl(
    `${baseUrl}/api/tasks/${taskId}/file/${encodeURIComponent(field)}`,
    {
      method: "GET",
      signal: AbortSignal.timeout(TASK_FILE_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    const detail = await responseText(response);
    throw new Error(
      detail
        ? `VideoCaptioner 文件 ${field} 下载失败（HTTP ${response.status}）: ${detail}`
        : `VideoCaptioner 文件 ${field} 下载失败（HTTP ${response.status}）`,
    );
  }
  return response;
}
