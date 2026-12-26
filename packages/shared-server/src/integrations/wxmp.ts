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
