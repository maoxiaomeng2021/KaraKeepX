import type { DB } from "@karakeep/db";
import type {
  MinioIntegrationConfig,
  PublicIntegrationsConfig,
  SaveMinioIntegrationInput,
  SaveWxmpIntegrationInput,
  TestMinioIntegrationInput,
  TestWxmpIntegrationInput,
  WxmpIntegrationConfig,
  WxmpTasksResponse,
} from "@karakeep/shared/types/integrations";

import {
  getStoredIntegrationsConfig,
  normalizeMinioEndpoint,
  normalizeWxmpBaseUrl,
  saveStoredIntegrationsConfig,
  toPublicIntegrationsConfig,
} from "./config";
import { ensureMinioBucket, testMinioConnection } from "./minio";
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

export async function listWxmpTasks(db: DB): Promise<WxmpTasksResponse> {
  const stored = await getStoredIntegrationsConfig(db);
  if (!stored.wxmp) {
    return {
      configured: false,
      connected: false,
      error: null,
      tasks: [],
      summary: null,
    };
  }

  try {
    return await createWxmpClient(stored.wxmp).listQueueTasks();
  } catch (error) {
    return {
      configured: true,
      connected: false,
      error: error instanceof Error ? error.message : String(error),
      tasks: [],
      summary: null,
    };
  }
}
