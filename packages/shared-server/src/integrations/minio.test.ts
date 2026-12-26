import { describe, expect, it } from "vitest";

import { createPresignedMinioGetUrl } from "./minio";

describe("createPresignedMinioGetUrl", () => {
  it("builds a path-style SigV4 GET URL with encoded object key", async () => {
    const signed = await createPresignedMinioGetUrl(
      {
        endpoint: "http://192.168.1.8:9000",
        bucket: "karakeep-staging",
        accessKey: "test-access",
        secretKey: "test-secret",
      },
      "wechat-channels/bookmark id/video.mp4",
      900,
    );
    const url = new URL(signed);

    expect(url.origin).toBe("http://192.168.1.8:9000");
    expect(url.pathname).toBe(
      "/karakeep-staging/wechat-channels/bookmark%20id/video.mp4",
    );
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Credential")).toContain(
      "/us-east-1/s3/aws4_request",
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });
});
