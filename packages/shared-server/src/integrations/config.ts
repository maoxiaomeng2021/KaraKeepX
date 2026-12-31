import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { eq } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { config as configTable } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import type {
  IntegrationsConfig,
  PublicIntegrationsConfig,
} from "@karakeep/shared/types/integrations";
import { zIntegrationsConfigSchema } from "@karakeep/shared/types/integrations";

const CONFIG_ROW_KEY = "integrations.v1";
const CIPHER_VERSION = "v1";
const CIPHER_ALGORITHM = "aes-256-gcm";
const KEY_SALT = "karakeep-integrations-v1";
const KEY_LENGTH = 32;

function deriveEncryptionKey(secret: string): Buffer {
  if (!secret) {
    throw new Error(
      "Integration configuration encryption requires NEXTAUTH_SECRET",
    );
  }
  return scryptSync(secret, KEY_SALT, KEY_LENGTH);
}

export function encryptIntegrationConfig(
  plaintext: string,
  secret: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    CIPHER_ALGORITHM,
    deriveEncryptionKey(secret),
    iv,
  );
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    CIPHER_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

export function decryptIntegrationConfig(
  payload: string,
  secret: string,
): string {
  const [version, ivB64, tagB64, ciphertextB64] = payload.split(":");
  if (version !== CIPHER_VERSION || !ivB64 || !tagB64 || !ciphertextB64) {
    throw new Error("Unsupported integration configuration payload");
  }

  try {
    const decipher = createDecipheriv(
      CIPHER_ALGORITHM,
      deriveEncryptionKey(secret),
      Buffer.from(ivB64, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextB64, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error(
      "Unable to decrypt stored integration configuration; NEXTAUTH_SECRET may have changed",
    );
  }
}

function normalizeUrl(value: string): string {
  const url = new URL(value.trim());
  return url.toString().replace(/\/+$/, "");
}

function maskSecret(value: string): string {
  if (value.length <= 4) {
    return "••••";
  }
  return `${value.slice(0, 2)}••••${value.slice(-2)}`;
}

export function toPublicIntegrationsConfig(
  config: IntegrationsConfig,
): PublicIntegrationsConfig {
  return {
    wxmp: config.wxmp
      ? {
          configured: true,
          baseUrl: config.wxmp.baseUrl,
          username: config.wxmp.username,
          hasPassword: true,
        }
      : {
          configured: false,
          baseUrl: "",
          username: "",
          hasPassword: false,
        },
    bugpk: config.bugpk
      ? {
          configured: true,
          baseUrl: config.bugpk.baseUrl,
          apiKeyHint: maskSecret(config.bugpk.apiKey),
          hasApiKey: true,
          enabled: config.bugpk.enabled,
          timeoutMs: config.bugpk.timeoutMs,
        }
      : {
          configured: false,
          baseUrl: "",
          apiKeyHint: "",
          hasApiKey: false,
          enabled: true,
          timeoutMs: 30_000,
        },
    minio: config.minio
      ? {
          configured: true,
          endpoint: config.minio.endpoint,
          bucket: config.minio.bucket,
          accessKeyHint: maskSecret(config.minio.accessKey),
          hasSecretKey: true,
        }
      : {
          configured: false,
          endpoint: "",
          bucket: "karakeep-staging",
          accessKeyHint: "",
          hasSecretKey: false,
        },
    videocaptioner: config.videocaptioner
      ? {
          configured: true,
          baseUrl: config.videocaptioner.baseUrl,
        }
      : {
          configured: false,
          baseUrl: "",
        },
  };
}

export function normalizeWxmpBaseUrl(baseUrl: string): string {
  return normalizeUrl(baseUrl);
}

export function normalizeBugPkBaseUrl(baseUrl: string): string {
  return normalizeUrl(baseUrl);
}

export function normalizeMinioEndpoint(endpoint: string): string {
  return normalizeUrl(endpoint);
}

export function normalizeVideoCaptionerBaseUrl(baseUrl: string): string {
  return normalizeUrl(baseUrl);
}

export async function getStoredIntegrationsConfig(
  db: DB,
): Promise<IntegrationsConfig> {
  const [row] = await db
    .select({ value: configTable.value })
    .from(configTable)
    .where(eq(configTable.key, CONFIG_ROW_KEY))
    .limit(1);
  if (!row) {
    return { wxmp: null, bugpk: null, minio: null, videocaptioner: null };
  }

  const plaintext = decryptIntegrationConfig(
    row.value,
    serverConfig.signingSecret(),
  );
  return zIntegrationsConfigSchema.parse(JSON.parse(plaintext));
}

export async function saveStoredIntegrationsConfig(
  db: DB,
  config: IntegrationsConfig,
): Promise<void> {
  const validated = zIntegrationsConfigSchema.parse(config);
  const encrypted = encryptIntegrationConfig(
    JSON.stringify(validated),
    serverConfig.signingSecret(),
  );
  await db
    .insert(configTable)
    .values({ key: CONFIG_ROW_KEY, value: encrypted })
    .onConflictDoUpdate({
      target: configTable.key,
      set: { value: encrypted },
    });
}
