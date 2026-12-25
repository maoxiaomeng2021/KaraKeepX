import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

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
