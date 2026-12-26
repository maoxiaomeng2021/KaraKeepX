import { createHash, createHmac } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";

import {
  CreateBucketCommand,
  DeleteObjectCommand,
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

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hmacSha256(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

export async function createPresignedMinioGetUrl(
  config: MinioConnectionConfig,
  objectKey: string,
  expiresInSeconds = 3600,
): Promise<string> {
  const endpoint = new URL(config.endpoint);
  const host = endpoint.host;
  const region = "us-east-1";
  const service = "s3";
  const now = new Date();
  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/${service}/aws4_request`;
  const canonicalUri = `/${awsEncode(config.bucket)}/${objectKey
    .split("/")
    .map(awsEncode)
    .join("/")}`;
  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKey}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expiresInSeconds),
    "X-Amz-SignedHeaders": "host",
  };
  const canonicalQuery = Object.entries(query)
    .map(([key, value]) => [awsEncode(key), awsEncode(value)] as const)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const canonicalRequest = `GET\n${canonicalUri}\n${canonicalQuery}\nhost:${host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${createHash("sha256").update(canonicalRequest).digest("hex")}`;
  const signingKey = hmacSha256(
    hmacSha256(
      hmacSha256(hmacSha256(`AWS4${config.secretKey}`, date), region),
      service,
    ),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey)
    .update(stringToSign)
    .digest("hex");
  return `${endpoint.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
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

export async function deleteMinioObject(
  config: MinioConnectionConfig,
  objectKey: string,
  bucket = config.bucket,
): Promise<{ bucket: string; objectKey: string }> {
  const client = createMinioS3Client(config);
  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: objectKey,
      }),
      { abortSignal: AbortSignal.timeout(30_000) },
    );
    return { bucket, objectKey };
  } catch (error) {
    // S3-compatible stores may return 404 when a previous cleanup already
    // removed the object. Cleanup is intentionally idempotent.
    if (errorStatus(error) === 404) {
      return { bucket, objectKey };
    }
    throw error;
  } finally {
    client.destroy();
  }
}
