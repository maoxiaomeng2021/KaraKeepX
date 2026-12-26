import { z } from "zod";

import type {
  TaskPaginationQuery,
  WxmpTask,
  WxmpTasksResponse,
} from "@karakeep/shared/types/integrations";

import { normalizeWxmpBaseUrl } from "./config";

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 15_000;
const LOGIN_TIMEOUT_MS = 10_000;

export class WxmpApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "WxmpApiError";
  }
}

const zWxmpQueueTask = z.looseObject({
  id: z.string(),
  work_id: z.string().optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  author: z.string().optional(),
  status: z.string(),
  progress: z.number().optional(),
  downloaded: z.string().optional(),
  total: z.string().optional(),
  speed: z.string().optional(),
  error: z.string().nullish(),
  result: z
    .looseObject({
      filename: z.string().optional(),
      path: z.string().optional(),
      directory: z.string().optional(),
    })
    .nullish(),
  created_at: z.number().nullish(),
  updated_at: z.number().nullish(),
});

export type WxmpQueueTaskRaw = z.infer<typeof zWxmpQueueTask>;

const zWxmpQueueResponse = z.looseObject({
  tasks: z.array(zWxmpQueueTask),
  concurrency: z.number().optional(),
  paused_all: z.boolean().optional(),
});

const zWxmpProfileSchema = z.looseObject({
  errCode: z.number().optional(),
  error: z.string().optional(),
  data: z
    .looseObject({
      authorInfo: z
        .looseObject({
          nickname: z.string().nullish(),
          headImgUrl: z.string().nullish(),
        })
        .optional(),
      feedInfo: z
        .looseObject({
          id: z.string().nullish(),
          description: z.string().nullish(),
          coverUrl: z.string().nullish(),
          createtime: z.union([z.number(), z.string()]).nullish(),
          videoUrl: z.string().nullish(),
          decodeKey: z.string().nullish(),
          h264VideoInfo: z
            .looseObject({ videoUrl: z.string().nullish() })
            .nullish(),
          h265VideoInfo: z
            .looseObject({ videoUrl: z.string().nullish() })
            .nullish(),
        })
        .optional(),
    })
    .optional(),
});
export type WxmpVideoProfile = z.infer<typeof zWxmpProfileSchema>;

const PLATFORM_REQUEST_TIMEOUT_MS = 60_000;
const XHS_PARSE_TIMEOUT_MS = 120_000;

const zWxmpWechatArticleDownloadStartSchema = z.looseObject({
  task_id: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});

const zWxmpWechatArticleDownloadResultSchema = z.looseObject({
  title: z.string().optional(),
  success: z.boolean(),
  path: z.string().optional(),
  error: z.string().optional(),
});

const zWxmpWechatArticleDownloadStatusSchema = z.looseObject({
  status: z.string(),
  total: z.number().optional(),
  completed: z.number().optional(),
  failed: z.number().optional(),
  current: z.string().optional(),
  results: z.array(zWxmpWechatArticleDownloadResultSchema).optional(),
  error: z.string().optional(),
});
export type WxmpWechatArticleDownloadStatus = z.infer<
  typeof zWxmpWechatArticleDownloadStatusSchema
>;

const zWxmpBilibiliDetectSchema = z.looseObject({
  type: z.string().optional(),
  id: z.string().optional(),
  title: z.string().optional(),
  cover: z.string().optional(),
  author: z.string().optional(),
  page_count: z.number().optional(),
  pages: z.array(z.looseObject({})).optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type WxmpBilibiliDetectResult = z.infer<
  typeof zWxmpBilibiliDetectSchema
>;

const zWxmpBilibiliStartSchema = z.looseObject({
  message: z.string().optional(),
  task_started: z.boolean().optional(),
  error: z.string().optional(),
});

const zWxmpBilibiliProgressSchema = z.looseObject({
  status: z.string(),
  total: z.number().optional(),
  current_index: z.number().optional(),
  current_title: z.string().optional(),
  downloaded_count: z.number().optional(),
  failed_count: z.number().optional(),
  current_percent: z.number().optional(),
  logs: z.array(z.string()).optional(),
  error: z.string().optional(),
});
export type WxmpBilibiliProgress = z.infer<typeof zWxmpBilibiliProgressSchema>;

const zWxmpBilibiliHistoryItemSchema = z.looseObject({
  title: z.string().optional(),
  type: z.string().optional(),
  path: z.string().optional(),
  source: z.string().optional(),
  bvid: z.string().optional(),
  size: z.string().optional(),
  time: z.string().optional(),
});
export type WxmpBilibiliHistoryItem = z.infer<
  typeof zWxmpBilibiliHistoryItemSchema
>;

const zWxmpBilibiliHistorySchema = z.looseObject({
  history: z.array(zWxmpBilibiliHistoryItemSchema).optional(),
});

const zWxmpXiaohongshuAuthorSchema = z.looseObject({
  user_id: z.string().optional(),
  nickname: z.string().optional(),
  avatar: z.string().optional(),
  url: z.string().optional(),
});

const zWxmpXiaohongshuNoteSchema = z.looseObject({
  note_id: z.string().optional(),
  note_url: z.string().optional(),
  title: z.string().optional(),
  desc: z.string().optional(),
  type: z.string().optional(),
  tags: z.array(z.string()).optional(),
  author: zWxmpXiaohongshuAuthorSchema.optional(),
  stats: z.record(z.string(), z.unknown()).optional(),
  publish_time: z.string().optional(),
  timestamp: z.number().optional(),
  images: z.array(z.string()).optional(),
  lives: z.array(z.string().nullable()).optional(),
  video: z.string().nullable().optional(),
  video_candidates: z.array(z.string()).optional(),
  video_watermarked: z.boolean().optional(),
  cover: z.string().optional(),
  logged_in: z.boolean().nullable().optional(),
  login_required: z.boolean().optional(),
  login_hint: z.string().optional(),
  error: z.string().optional(),
});
export type WxmpXiaohongshuNote = z.infer<typeof zWxmpXiaohongshuNoteSchema>;

const zWxmpXiaohongshuDownloadStartSchema = z.looseObject({
  task_id: z.string().optional(),
  message: z.string().optional(),
  warning: z.string().optional(),
  login_required: z.boolean().optional(),
  error: z.string().optional(),
});

const zWxmpXiaohongshuDownloadResultSchema = z.looseObject({
  title: z.string().optional(),
  success: z.boolean(),
  path: z.string().optional(),
  error: z.string().optional(),
  watermarked: z.boolean().optional(),
  skipped: z.boolean().optional(),
});

const zWxmpXiaohongshuDownloadStatusSchema = z.looseObject({
  status: z.string(),
  total: z.number().optional(),
  completed: z.number().optional(),
  failed: z.number().optional(),
  skipped: z.number().optional(),
  current: z.string().optional(),
  results: z.array(zWxmpXiaohongshuDownloadResultSchema).optional(),
  error: z.string().optional(),
});
export type WxmpXiaohongshuDownloadStatus = z.infer<
  typeof zWxmpXiaohongshuDownloadStatusSchema
>;

const zWxmpXiaohongshuHistoryItemSchema = z.looseObject({
  title: z.string().optional(),
  note_id: z.string().optional(),
  type: z.string().optional(),
  author: z.string().optional(),
  path: z.string().optional(),
  success: z.boolean().optional(),
  error: z.string().nullable().optional(),
  size: z.number().optional(),
  time: z.number().optional(),
  watermarked: z.boolean().optional(),
});
export type WxmpXiaohongshuHistoryItem = z.infer<
  typeof zWxmpXiaohongshuHistoryItemSchema
>;

const zWxmpXiaohongshuHistorySchema = z.looseObject({
  history: z.array(zWxmpXiaohongshuHistoryItemSchema).optional(),
});

export interface WxmpQueueItem {
  url?: string;
  video_url?: string;
  video_url_h264?: string;
  video_url_h265?: string;
  description?: string;
  author?: string;
  createtime?: string;
  decrypt_key?: string;
  work_id?: string;
  cover_url?: string;
  quality?: "raw" | "h264" | "h265" | "default";
  force?: boolean;
}

async function responseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Record<string, unknown>;
    for (const key of ["error", "message", "msg"]) {
      const value = body[key];
      if (typeof value === "string" && value.trim()) {
        return value.trim();
      }
    }
  } catch {
    // Fall through to the status text.
  }
  return response.statusText || `HTTP ${response.status}`;
}

export class WxmpClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private sessionCookie: string | null = null;

  constructor(
    private readonly config: {
      baseUrl: string;
      username: string;
      password: string;
    },
    fetchImpl: FetchLike = fetch,
  ) {
    this.baseUrl = normalizeWxmpBaseUrl(config.baseUrl);
    this.fetchImpl = fetchImpl;
  }

  private async login(): Promise<void> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: this.config.username,
        password: this.config.password,
      }),
      signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new WxmpApiError(
        response.status,
        `wxmp 登录失败：${await responseError(response)}`,
      );
    }

    const setCookie = response.headers.get("set-cookie");
    const cookiePair = setCookie?.split(";", 1)[0]?.trim();
    if (!cookiePair) {
      throw new Error("wxmp 登录成功但没有返回会话 Cookie");
    }
    this.sessionCookie = cookiePair;
  }

  private async request(
    path: string,
    init: RequestInit = {},
    retryOnUnauthorized = true,
  ): Promise<Response> {
    if (!this.sessionCookie) {
      await this.login();
    }

    const headers = new Headers(init.headers);
    headers.set("Cookie", this.sessionCookie!);
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.status === 401 && retryOnUnauthorized) {
      this.sessionCookie = null;
      await this.login();
      return await this.request(path, init, false);
    }

    if (!response.ok) {
      throw new WxmpApiError(
        response.status,
        `wxmp 接口 ${path} 返回 ${response.status}：${await responseError(response)}`,
      );
    }
    return response;
  }

  async testConnection(): Promise<void> {
    await this.request("/api/admin/me");
  }

  async getQueueRaw(status = "all"): Promise<{
    tasks: WxmpQueueTaskRaw[];
    concurrency: number | null;
    pausedAll: boolean;
  }> {
    const response = await this.request(
      `/api/channels/queue?status=${encodeURIComponent(status)}`,
    );
    const parsed = zWxmpQueueResponse.parse(await response.json());
    return {
      tasks: parsed.tasks,
      concurrency: parsed.concurrency ?? null,
      pausedAll: parsed.paused_all ?? false,
    };
  }

  async listQueueTasks(
    opts: Partial<TaskPaginationQuery> = {},
  ): Promise<WxmpTasksResponse> {
    const requestedPage = Math.max(1, Math.trunc(opts.page ?? 1));
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(opts.pageSize ?? 10)),
    );
    const state = await this.getQueueRaw();
    const allTasks: WxmpTask[] = state.tasks.map((task) => ({
      id: task.id,
      workId: task.work_id ?? "",
      title: task.title ?? "",
      author: task.author ?? "",
      status: task.status,
      progress: task.progress ?? 0,
      downloaded: task.downloaded ?? "",
      total: task.total ?? "",
      speed: task.speed ?? "",
      error: task.error ?? null,
      fileName: task.result?.filename ?? null,
      resultAvailable: !!task.result,
      bookmarkId: null,
      traceId: null,
      createdAt: task.created_at ?? null,
      updatedAt: task.updated_at ?? null,
    }));
    const summary = {
      total: allTasks.length,
      pending: 0,
      downloading: 0,
      paused: 0,
      completed: 0,
      skipped: 0,
      failed: 0,
      cancelled: 0,
    };
    for (const task of allTasks) {
      if (task.status in summary) {
        summary[task.status as keyof typeof summary] += 1;
      }
    }
    const sortedTasks = [...allTasks].sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    );
    const total = sortedTasks.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const tasks = sortedTasks.slice((page - 1) * pageSize, page * pageSize);
    return {
      configured: true,
      connected: true,
      error: null,
      tasks,
      summary,
      page,
      pageSize,
      total,
      totalPages,
    };
  }

  async resolveVideoProfile(url: string): Promise<WxmpVideoProfile> {
    const response = await this.request("/api/channels/fetch_video_profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const profile = zWxmpProfileSchema.parse(await response.json());
    if (
      profile.error ||
      (profile.errCode !== undefined && profile.errCode !== 0)
    ) {
      throw new WxmpApiError(
        502,
        profile.error ?? `wxmp 解析失败（errCode=${profile.errCode}）`,
      );
    }
    if (!profile.data?.feedInfo) {
      throw new WxmpApiError(502, "wxmp 解析结果中没有 feedInfo");
    }
    return profile;
  }

  async startWechatArticleDownload(url: string): Promise<{ taskId: string }> {
    const response = await this.request("/api/articles/download-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: [url] }),
      signal: AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS),
    });
    const parsed = zWxmpWechatArticleDownloadStartSchema.parse(
      await response.json(),
    );
    if (parsed.error || !parsed.task_id) {
      throw new WxmpApiError(
        502,
        parsed.error ?? "wxmp 公众号文章下载没有返回 task_id",
      );
    }
    return { taskId: parsed.task_id };
  }

  async getWechatArticleDownloadStatus(
    taskId: string,
  ): Promise<WxmpWechatArticleDownloadStatus> {
    const response = await this.request(
      `/api/articles/download-status/${encodeURIComponent(taskId)}`,
    );
    return zWxmpWechatArticleDownloadStatusSchema.parse(await response.json());
  }

  async detectBilibiliUrl(url: string): Promise<WxmpBilibiliDetectResult> {
    const response = await this.request("/api/bilibili/detect-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS),
    });
    const parsed = zWxmpBilibiliDetectSchema.parse(await response.json());
    if (parsed.error) {
      throw new WxmpApiError(502, parsed.error);
    }
    return parsed;
  }

  async startBilibiliDownload(url: string, pages?: number[]): Promise<void> {
    const payload = {
      url,
      ...(pages?.length ? { pages } : {}),
    };
    const response = await this.request("/api/bilibili/download-single", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS),
    });
    const parsed = zWxmpBilibiliStartSchema.parse(await response.json());
    if (parsed.error || parsed.task_started === false) {
      throw new WxmpApiError(
        502,
        parsed.error ?? parsed.message ?? "wxmp Bilibili 下载任务启动失败",
      );
    }
  }

  async getBilibiliProgress(): Promise<WxmpBilibiliProgress> {
    const response = await this.request("/api/bilibili/progress");
    return zWxmpBilibiliProgressSchema.parse(await response.json());
  }

  async listBilibiliHistory(): Promise<WxmpBilibiliHistoryItem[]> {
    const response = await this.request("/api/bilibili/history");
    const parsed = zWxmpBilibiliHistorySchema.parse(await response.json());
    return parsed.history ?? [];
  }

  async parseXiaohongshuNote(url: string): Promise<WxmpXiaohongshuNote> {
    const response = await this.request("/api/xhs/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(XHS_PARSE_TIMEOUT_MS),
    });
    const parsed = zWxmpXiaohongshuNoteSchema.parse(await response.json());
    if (parsed.error) {
      throw new WxmpApiError(502, parsed.error);
    }
    return parsed;
  }

  async startXiaohongshuDownload(urls: string | string[]): Promise<{
    taskId: string;
    warning: string | null;
    loginRequired: boolean;
  }> {
    const response = await this.request("/api/xhs/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        urls: Array.isArray(urls) ? urls : [urls],
      }),
      signal: AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS),
    });
    const parsed = zWxmpXiaohongshuDownloadStartSchema.parse(
      await response.json(),
    );
    if (parsed.error || !parsed.task_id) {
      throw new WxmpApiError(
        502,
        parsed.error ?? "wxmp 小红书下载没有返回 task_id",
      );
    }
    return {
      taskId: parsed.task_id,
      warning: parsed.warning ?? null,
      loginRequired: parsed.login_required ?? false,
    };
  }

  async getXiaohongshuDownloadStatus(
    taskId: string,
  ): Promise<WxmpXiaohongshuDownloadStatus> {
    const response = await this.request(
      `/api/xhs/download-status/${encodeURIComponent(taskId)}`,
    );
    return zWxmpXiaohongshuDownloadStatusSchema.parse(await response.json());
  }

  async listXiaohongshuHistory(): Promise<WxmpXiaohongshuHistoryItem[]> {
    const response = await this.request("/api/xhs/history");
    const parsed = zWxmpXiaohongshuHistorySchema.parse(await response.json());
    return parsed.history ?? [];
  }

  async enqueueDownload(
    item: WxmpQueueItem | WxmpQueueItem[],
  ): Promise<string[]> {
    const items = Array.isArray(item) ? item : [item];
    const response = await this.request("/api/channels/queue/enqueue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const body = z
      .looseObject({ task_ids: z.array(z.string()).optional() })
      .parse(await response.json());
    return body.task_ids ?? [];
  }
}

export function wxmpQueueItemFromProfile(
  profile: WxmpVideoProfile,
): WxmpQueueItem | null {
  const feed = profile.data?.feedInfo;
  const author = profile.data?.authorInfo;
  if (!feed?.videoUrl) {
    return null;
  }
  return {
    url: feed.videoUrl,
    video_url: feed.videoUrl,
    video_url_h264: feed.h264VideoInfo?.videoUrl ?? undefined,
    video_url_h265: feed.h265VideoInfo?.videoUrl ?? undefined,
    description: feed.description ?? undefined,
    author: author?.nickname ?? undefined,
    createtime:
      feed.createtime !== null && feed.createtime !== undefined
        ? String(feed.createtime)
        : undefined,
    decrypt_key: feed.decodeKey ?? undefined,
    work_id: feed.id ?? undefined,
    cover_url: feed.coverUrl ?? undefined,
    quality: "raw",
  };
}

export function createWxmpClient(config: {
  baseUrl: string;
  username: string;
  password: string;
}): WxmpClient {
  return new WxmpClient(config);
}
