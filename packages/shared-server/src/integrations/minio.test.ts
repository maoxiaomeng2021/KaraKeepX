import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPresignedMinioGetUrl, deleteMinioObject } from "./minio";

afterEach(() => {
  vi.restoreAllMocks();
});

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

describe("deleteMinioObject", () => {
  const config = {
    endpoint: "http://192.168.1.8:9000",
    bucket: "karakeep-staging",
    accessKey: "test-access",
    secretKey: "test-secret",
  };

  it("deletes the requested bucket and object", async () => {
    const send = vi
      .spyOn(S3Client.prototype, "send")
      .mockResolvedValueOnce({} as never);

    const result = await deleteMinioObject(
      config,
      "wechat-channels/bookmark-1/video.mp4",
      "custom-bucket",
    );

    expect(result).toEqual({
      bucket: "custom-bucket",
      objectKey: "wechat-channels/bookmark-1/video.mp4",
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      input: {
        Bucket: "custom-bucket",
        Key: "wechat-channels/bookmark-1/video.mp4",
      },
    });
  });

  it("treats an already missing object as deleted", async () => {
    vi.spyOn(S3Client.prototype, "send").mockRejectedValueOnce(
      Object.assign(new Error("not found"), {
        $metadata: { httpStatusCode: 404 },
      }),
    );

    await expect(
      deleteMinioObject(config, "wechat-channels/bookmark-1/missing.mp4"),
    ).resolves.toEqual({
      bucket: config.bucket,
      objectKey: "wechat-channels/bookmark-1/missing.mp4",
    });
  });
});
