import { describe, expect, it } from "vitest";

import {
  decryptIntegrationConfig,
  encryptIntegrationConfig,
  toPublicIntegrationsConfig,
} from "./config";

describe("integration configuration encryption", () => {
  it("round-trips encrypted configuration", () => {
    const secret = "test-secret";
    const plaintext = JSON.stringify({
      wxmp: { password: "wxmp-secret" },
      minio: { secretKey: "minio-secret" },
    });
    const encrypted = encryptIntegrationConfig(plaintext, secret);

    expect(encrypted).not.toContain("wxmp-secret");
    expect(encrypted).not.toContain("minio-secret");
    expect(decryptIntegrationConfig(encrypted, secret)).toBe(plaintext);
  });

  it("rejects tampered payloads and wrong secrets", () => {
    const encrypted = encryptIntegrationConfig("hello", "secret-a");
    expect(() => decryptIntegrationConfig(encrypted, "secret-b")).toThrow(
      "Unable to decrypt",
    );
    const tampered = `${encrypted.slice(0, -1)}A`;
    expect(() => decryptIntegrationConfig(tampered, "secret-a")).toThrow();
  });
});

describe("public integration configuration", () => {
  it("never exposes credentials", () => {
    const publicConfig = toPublicIntegrationsConfig({
      wxmp: {
        baseUrl: "http://192.168.1.8:5200",
        username: "admin",
        password: "wxmp-password",
      },
      bugpk: {
        baseUrl: "https://api.bugpk.cn",
        apiKey: "bp_live_test_secret",
        enabled: true,
        timeoutMs: 30_000,
      },
      minio: {
        endpoint: "http://192.168.1.8:9000",
        bucket: "karakeep-staging",
        accessKey: "AKIAEXAMPLE1234",
        secretKey: "minio-secret",
      },
      videocaptioner: {
        baseUrl: "http://192.168.1.10:5055",
      },
    });

    expect(publicConfig.wxmp).toEqual({
      configured: true,
      baseUrl: "http://192.168.1.8:5200",
      username: "admin",
      hasPassword: true,
    });
    expect(publicConfig.bugpk).toEqual({
      configured: true,
      baseUrl: "https://api.bugpk.cn",
      apiKeyHint: "bp••••et",
      hasApiKey: true,
      enabled: true,
      timeoutMs: 30_000,
    });
    expect(publicConfig.minio).toEqual({
      configured: true,
      endpoint: "http://192.168.1.8:9000",
      bucket: "karakeep-staging",
      accessKeyHint: "AK••••34",
      hasSecretKey: true,
    });
    expect(publicConfig.videocaptioner).toEqual({
      configured: true,
      baseUrl: "http://192.168.1.10:5055",
    });
    expect(JSON.stringify(publicConfig)).not.toContain("wxmp-password");
    expect(JSON.stringify(publicConfig)).not.toContain("minio-secret");
    expect(JSON.stringify(publicConfig)).not.toContain("bp_live_test_secret");
  });
});
