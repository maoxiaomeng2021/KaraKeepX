import { createReadStream, promises as fs } from "node:fs";

import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export interface MinioConnectionConfig {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

export function createMinioS3Client(config: MinioConnectionConfig): S3Client {
  return new S3Client({
    region: "us-east-1",
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
  });
}

function errorStatus(error: unknown): number | undefined {
  if (
    error &&
    typeof error === "object" &&
    "$metadata" in error &&
    error.$metadata &&
    typeof error.$metadata === "object" &&
    "httpStatusCode" in error.$metadata
  ) {
    const status = error.$metadata.httpStatusCode;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

export async function testMinioConnection(
  config: MinioConnectionConfig,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = createMinioS3Client(config);
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }), {
      abortSignal: AbortSignal.timeout(10_000),
    });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    client.destroy();
  }
}

export async function ensureMinioBucket(
  config: MinioConnectionConfig,
): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
  const client = createMinioS3Client(config);
  try {
    try {
      await client.send(new HeadBucketCommand({ Bucket: config.bucket }), {
        abortSignal: AbortSignal.timeout(10_000),
      });
      return { ok: true, created: false };
    } catch (error) {
      if (errorStatus(error) !== 404) {
        throw error;
      }
      await client.send(new CreateBucketCommand({ Bucket: config.bucket }), {
        abortSignal: AbortSignal.timeout(10_000),
      });
      return { ok: true, created: true };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    client.destroy();
  }
}

export async function uploadFileToMinio(input: {
  config: MinioConnectionConfig;
  filePath: string;
  objectKey: string;
  contentType: string;
  sha256?: string;
}): Promise<{
  bucket: string;
  objectKey: string;
  sizeBytes: number;
}> {
  const stats = await fs.stat(input.filePath);
  const client = createMinioS3Client(input.config);
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: input.config.bucket,
        Key: input.objectKey,
        Body: createReadStream(input.filePath),
        ContentLength: stats.size,
        ContentType: input.contentType,
        Metadata: input.sha256 ? { sha256: input.sha256 } : undefined,
      }),
      { abortSignal: AbortSignal.timeout(10 * 60 * 1000) },
    );
    return {
      bucket: input.config.bucket,
      objectKey: input.objectKey,
      sizeBytes: stats.size,
    };
  } finally {
    client.destroy();
  }
}
