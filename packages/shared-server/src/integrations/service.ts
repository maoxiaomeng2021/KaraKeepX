import { inArray } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { bookmarkWxmpTaskLinks } from "@karakeep/db/schema";
import type {
  BugPkIntegrationConfig,
  MinioIntegrationConfig,
  PublicIntegrationsConfig,
  TaskPaginationQuery,
  SaveBugPkIntegrationInput,
  SaveMinioIntegrationInput,
  SaveVideoCaptionerIntegrationInput,
  SaveWxmpIntegrationInput,
  TestBugPkIntegrationInput,
  TestMinioIntegrationInput,
  TestVideoCaptionerIntegrationInput,
  TestWxmpIntegrationInput,
  VideoCaptionerIntegrationConfig,
  VideoCaptionerStatus,
  VideoCaptionerTasksResponse,
  WxmpIntegrationConfig,
  WxmpTask,
  WxmpTasksResponse,
} from "@karakeep/shared/types/integrations";

import {
  getStoredIntegrationsConfig,
  normalizeBugPkBaseUrl,
  normalizeMinioEndpoint,
  normalizeVideoCaptionerBaseUrl,
  normalizeWxmpBaseUrl,
  saveStoredIntegrationsConfig,
  toPublicIntegrationsConfig,
} from "./config";
import { createBugPkClient } from "./bugpk";
import { ensureMinioBucket, testMinioConnection } from "./minio";
import {
  checkVideoCaptionerOnline,
  fetchVideoCaptionerTaskPage,
} from "./videocaptioner";
import { createWxmpClient } from "./wxmp";

export async function getPublicIntegrationsConfig(
  db: DB,
): Promise<PublicIntegrationsConfig> {
  return toPublicIntegrationsConfig(await getStoredIntegrationsConfig(db));
}

function resolveWxmpConfig(
  stored: WxmpIntegrationConfig | null,
  overrides: TestWxmpIntegrationInput = {},
): WxmpIntegrationConfig | null {
  const baseUrl = overrides.baseUrl
    ? normalizeWxmpBaseUrl(overrides.baseUrl)
    : stored?.baseUrl;
  const username = overrides.username?.trim() || stored?.username;
  const usernameChanged =
    !!stored &&
    !!overrides.username?.trim() &&
    overrides.username.trim() !== stored.username;
  const password = overrides.password?.trim()
    ? overrides.password
    : usernameChanged
      ? undefined
      : stored?.password;
  if (!baseUrl || !username || !password) {
    return null;
  }
  return { baseUrl, username, password };
}

function resolveMinioConfig(
  stored: MinioIntegrationConfig | null,
  overrides: TestMinioIntegrationInput = {},
): MinioIntegrationConfig | null {
  const endpoint = overrides.endpoint
    ? normalizeMinioEndpoint(overrides.endpoint)
    : stored?.endpoint;
  const bucket = overrides.bucket?.trim() || stored?.bucket;
  const accessKey = overrides.accessKey?.trim() || stored?.accessKey;
  const accessKeyChanged =
    !!stored &&
    !!overrides.accessKey?.trim() &&
    overrides.accessKey.trim() !== stored.accessKey;
  const secretKey = overrides.secretKey?.trim()
    ? overrides.secretKey
    : accessKeyChanged
      ? undefined
      : stored?.secretKey;
  if (!endpoint || !bucket || !accessKey || !secretKey) {
    return null;
  }
  return { endpoint, bucket, accessKey, secretKey };
}

export async function saveWxmpIntegration(
  db: DB,
  input: SaveWxmpIntegrationInput,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const wxmp = resolveWxmpConfig(stored.wxmp, {
    baseUrl: input.baseUrl,
    username: input.username,
    password: input.password,
  });
  if (!wxmp) {
    throw new Error("wxmp 密码不能为空；首次配置必须填写管理员密码");
  }
  const next = { ...stored, wxmp };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function clearWxmpIntegration(
  db: DB,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const next = { ...stored, wxmp: null };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

function resolveBugPkConfig(
  stored: BugPkIntegrationConfig | null,
  overrides: TestBugPkIntegrationInput = {},
): BugPkIntegrationConfig | null {
  const baseUrl = overrides.baseUrl
    ? normalizeBugPkBaseUrl(overrides.baseUrl)
    : stored?.baseUrl;
  const apiKey = overrides.apiKey?.trim()
    ? overrides.apiKey.trim()
    : stored?.apiKey;
  if (!baseUrl || !apiKey) {
    return null;
  }
  return {
    baseUrl,
    apiKey,
    enabled: stored?.enabled ?? true,
    timeoutMs: overrides.timeoutMs ?? stored?.timeoutMs ?? 30_000,
  };
}

export async function saveBugPkIntegration(
  db: DB,
  input: SaveBugPkIntegrationInput,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveBugPkConfig(stored.bugpk, input);
  if (!config) {
    throw new Error("BugPk API Key 不能为空；首次配置必须填写 API Key");
  }
  const next = {
    ...stored,
    bugpk: {
      ...config,
      baseUrl: normalizeBugPkBaseUrl(config.baseUrl),
      enabled: input.enabled ?? stored.bugpk?.enabled ?? true,
      timeoutMs: input.timeoutMs ?? stored.bugpk?.timeoutMs ?? 30_000,
    },
  };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function clearBugPkIntegration(
  db: DB,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const next = { ...stored, bugpk: null };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function testBugPkIntegration(
  db: DB,
  overrides?: TestBugPkIntegrationInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveBugPkConfig(stored.bugpk, overrides);
  if (!config) {
    return { ok: false, error: "请先填写 BugPk 地址和 API Key" };
  }
  try {
    await createBugPkClient(config).testConnection();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function saveMinioIntegration(
  db: DB,
  input: SaveMinioIntegrationInput,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const minio = resolveMinioConfig(stored.minio, input);
  if (!minio) {
    throw new Error("MinIO Access Key 和 Secret Key 不能为空");
  }
  const next = {
    ...stored,
    minio: {
      ...minio,
      endpoint: normalizeMinioEndpoint(minio.endpoint),
      bucket: minio.bucket.trim(),
    },
  };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function clearMinioIntegration(
  db: DB,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const next = { ...stored, minio: null };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function testWxmpIntegration(
  db: DB,
  overrides?: TestWxmpIntegrationInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveWxmpConfig(stored.wxmp, overrides);
  if (!config) {
    return { ok: false, error: "请先填写完整的 wxmp 地址、账号和密码" };
  }
  try {
    await createWxmpClient(config).testConnection();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function testMinioIntegration(
  db: DB,
  overrides?: TestMinioIntegrationInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveMinioConfig(stored.minio, overrides);
  if (!config) {
    return {
      ok: false,
      error: "请先填写完整的 MinIO endpoint、bucket、Access Key 和 Secret Key",
    };
  }
  return testMinioConnection(config);
}

export async function createMinioBucket(
  db: DB,
  overrides?: TestMinioIntegrationInput,
): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveMinioConfig(stored.minio, overrides);
  if (!config) {
    return {
      ok: false,
      error: "请先填写完整的 MinIO endpoint、bucket、Access Key 和 Secret Key",
    };
  }
  return ensureMinioBucket(config);
}

function resolveVideoCaptionerConfig(
  stored: VideoCaptionerIntegrationConfig | null,
  overrides: TestVideoCaptionerIntegrationInput = {},
): VideoCaptionerIntegrationConfig | null {
  const rawBaseUrl = overrides.baseUrl?.trim() || stored?.baseUrl;
  if (!rawBaseUrl) {
    return null;
  }
  try {
    return {
      baseUrl: normalizeVideoCaptionerBaseUrl(rawBaseUrl),
    };
  } catch {
    return null;
  }
}

export async function saveVideoCaptionerIntegration(
  db: DB,
  input: SaveVideoCaptionerIntegrationInput,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveVideoCaptionerConfig(stored.videocaptioner, input);
  if (!config) {
    throw new Error("VideoCaptioner 服务地址不能为空");
  }
  const next = { ...stored, videocaptioner: config };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function clearVideoCaptionerIntegration(
  db: DB,
): Promise<PublicIntegrationsConfig> {
  const stored = await getStoredIntegrationsConfig(db);
  const next = { ...stored, videocaptioner: null };
  await saveStoredIntegrationsConfig(db, next);
  return toPublicIntegrationsConfig(next);
}

export async function getVideoCaptionerStatus(
  db: DB,
  overrides: TestVideoCaptionerIntegrationInput = {},
): Promise<VideoCaptionerStatus> {
  const stored = await getStoredIntegrationsConfig(db);
  const config = resolveVideoCaptionerConfig(stored.videocaptioner, overrides);
  if (!config) {
    return {
      configured: false,
      online: false,
      baseUrl:
        overrides.baseUrl?.trim() ?? stored.videocaptioner?.baseUrl ?? "",
      latencyMs: null,
      workerStatus: null,
      queueLength: null,
      stats: null,
      error: null,
    };
  }
  return checkVideoCaptionerOnline(config.baseUrl);
}

export async function testVideoCaptionerIntegration(
  db: DB,
  overrides?: TestVideoCaptionerIntegrationInput,
): Promise<VideoCaptionerStatus> {
  return getVideoCaptionerStatus(db, overrides);
}

export function attachWxmpTaskBookmarkRefs(
  tasks: WxmpTask[],
  links: { wxmpTaskId: string | null; bookmarkId: string }[],
): WxmpTask[] {
  const bookmarkByWxmpTaskId = new Map<string, string>();
  for (const link of links) {
    if (link.wxmpTaskId) {
      bookmarkByWxmpTaskId.set(link.wxmpTaskId, link.bookmarkId);
    }
  }
  return tasks.map((task) => {
    const bookmarkId = bookmarkByWxmpTaskId.get(task.id) ?? null;
    return {
      ...task,
      bookmarkId,
      traceId: bookmarkId ? `karakeep:stage3:${bookmarkId}` : null,
    };
  });
}

export async function listWxmpTasks(
  db: DB,
  opts: Partial<TaskPaginationQuery> = {},
): Promise<WxmpTasksResponse> {
  const page = Math.max(1, Math.trunc(opts.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(opts.pageSize ?? 10)));
  const emptyPagination = {
    page,
    pageSize,
    total: 0,
    totalPages: 1,
  };
  const stored = await getStoredIntegrationsConfig(db);
  if (!stored.wxmp) {
    return {
      configured: false,
      connected: false,
      error: null,
      tasks: [],
      summary: null,
      ...emptyPagination,
    };
  }

  try {
    const result = await createWxmpClient(stored.wxmp).listQueueTasks({
      page,
      pageSize,
    });
    const taskIds = result.tasks.map((task) => task.id);
    if (taskIds.length === 0) {
      return result;
    }
    const links = await db
      .select({
        wxmpTaskId: bookmarkWxmpTaskLinks.wxmpTaskId,
        bookmarkId: bookmarkWxmpTaskLinks.bookmarkId,
      })
      .from(bookmarkWxmpTaskLinks)
      .where(inArray(bookmarkWxmpTaskLinks.wxmpTaskId, taskIds));
    return {
      ...result,
      tasks: attachWxmpTaskBookmarkRefs(result.tasks, links),
    };
  } catch (error) {
    return {
      configured: true,
      connected: false,
      error: error instanceof Error ? error.message : String(error),
      tasks: [],
      summary: null,
      ...emptyPagination,
    };
  }
}

export async function listVideoCaptionerTasks(
  db: DB,
  opts: Partial<TaskPaginationQuery> = {},
): Promise<VideoCaptionerTasksResponse> {
  const page = Math.max(1, Math.trunc(opts.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(opts.pageSize ?? 10)));
  const emptyPagination = {
    page,
    pageSize,
    total: 0,
    totalPages: 1,
  };
  const stored = await getStoredIntegrationsConfig(db);
  if (!stored.videocaptioner) {
    return {
      configured: false,
      connected: false,
      error: null,
      tasks: [],
      queueLength: null,
      processingCount: null,
      stats: null,
      ...emptyPagination,
    };
  }

  try {
    return await fetchVideoCaptionerTaskPage(stored.videocaptioner.baseUrl, {
      page,
      pageSize,
    });
  } catch (error) {
    return {
      configured: true,
      connected: false,
      error: error instanceof Error ? error.message : String(error),
      tasks: [],
      queueLength: null,
      processingCount: null,
      stats: null,
      ...emptyPagination,
    };
  }
}
