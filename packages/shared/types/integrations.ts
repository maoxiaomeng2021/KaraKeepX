import { z } from "zod";

const zIntegrationUrl = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => {
      try {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "URL must use http or https" },
  );

export const zWxmpIntegrationConfigSchema = z.object({
  baseUrl: zIntegrationUrl,
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

export type WxmpIntegrationConfig = z.infer<
  typeof zWxmpIntegrationConfigSchema
>;

export const zMinioIntegrationConfigSchema = z.object({
  endpoint: zIntegrationUrl,
  bucket: z.string().trim().min(1),
  accessKey: z.string().min(1),
  secretKey: z.string().min(1),
});
export type MinioIntegrationConfig = z.infer<
  typeof zMinioIntegrationConfigSchema
>;

export const zVideoCaptionerIntegrationConfigSchema = z.object({
  baseUrl: zIntegrationUrl,
});
export type VideoCaptionerIntegrationConfig = z.infer<
  typeof zVideoCaptionerIntegrationConfigSchema
>;

export const zIntegrationsConfigSchema = z.object({
  wxmp: zWxmpIntegrationConfigSchema.nullable(),
  minio: zMinioIntegrationConfigSchema.nullable(),
  videocaptioner: zVideoCaptionerIntegrationConfigSchema
    .nullable()
    .default(null),
});
export type IntegrationsConfig = z.infer<typeof zIntegrationsConfigSchema>;

export const zPublicWxmpIntegrationSchema = z.object({
  configured: z.boolean(),
  baseUrl: z.string(),
  username: z.string(),
  hasPassword: z.boolean(),
});

export const zPublicMinioIntegrationSchema = z.object({
  configured: z.boolean(),
  endpoint: z.string(),
  bucket: z.string(),
  accessKeyHint: z.string(),
  hasSecretKey: z.boolean(),
});

export const zPublicVideoCaptionerIntegrationSchema = z.object({
  configured: z.boolean(),
  baseUrl: z.string(),
});

export const zPublicIntegrationsConfigSchema = z.object({
  wxmp: zPublicWxmpIntegrationSchema,
  minio: zPublicMinioIntegrationSchema,
  videocaptioner: zPublicVideoCaptionerIntegrationSchema,
});
export type PublicIntegrationsConfig = z.infer<
  typeof zPublicIntegrationsConfigSchema
>;

export const zSaveWxmpIntegrationSchema = z.object({
  baseUrl: zIntegrationUrl,
  username: z.string().trim().min(1),
  password: z.string().optional(),
});
export type SaveWxmpIntegrationInput = z.infer<
  typeof zSaveWxmpIntegrationSchema
>;

export const zSaveMinioIntegrationSchema = z.object({
  endpoint: zIntegrationUrl,
  bucket: z.string().trim().min(1).default("karakeep-staging"),
  accessKey: z.string().optional(),
  secretKey: z.string().optional(),
});
export type SaveMinioIntegrationInput = z.infer<
  typeof zSaveMinioIntegrationSchema
>;

export const zTestWxmpIntegrationSchema = z.object({
  baseUrl: zIntegrationUrl.optional(),
  username: z.string().trim().optional(),
  password: z.string().optional(),
});
export type TestWxmpIntegrationInput = z.infer<
  typeof zTestWxmpIntegrationSchema
>;

export const zTestMinioIntegrationSchema = z.object({
  endpoint: zIntegrationUrl.optional(),
  bucket: z.string().trim().optional(),
  accessKey: z.string().optional(),
  secretKey: z.string().optional(),
});
export type TestMinioIntegrationInput = z.infer<
  typeof zTestMinioIntegrationSchema
>;

export const zSaveVideoCaptionerIntegrationSchema = z.object({
  baseUrl: zIntegrationUrl,
});
export type SaveVideoCaptionerIntegrationInput = z.infer<
  typeof zSaveVideoCaptionerIntegrationSchema
>;

export const zTestVideoCaptionerIntegrationSchema = z.object({
  baseUrl: zIntegrationUrl.optional(),
});
export type TestVideoCaptionerIntegrationInput = z.infer<
  typeof zTestVideoCaptionerIntegrationSchema
>;

export const zVideoCaptionerStatusSchema = z.object({
  configured: z.boolean(),
  online: z.boolean(),
  baseUrl: z.string(),
  latencyMs: z.number().nullable(),
  workerStatus: z.string().nullable(),
  queueLength: z.number().nullable(),
  stats: z.record(z.string(), z.number()).nullable(),
  error: z.string().nullable(),
});
export type VideoCaptionerStatus = z.infer<typeof zVideoCaptionerStatusSchema>;

export const zWxmpTaskSchema = z.object({
  id: z.string(),
  workId: z.string(),
  title: z.string(),
  author: z.string(),
  status: z.string(),
  progress: z.number(),
  downloaded: z.string(),
  total: z.string(),
  speed: z.string(),
  error: z.string().nullable(),
  fileName: z.string().nullable(),
  resultAvailable: z.boolean(),
  bookmarkId: z.string().nullable(),
  traceId: z.string().nullable(),
  createdAt: z.number().nullable(),
  updatedAt: z.number().nullable(),
});
export type WxmpTask = z.infer<typeof zWxmpTaskSchema>;

export const zWxmpTasksResponseSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  error: z.string().nullable(),
  tasks: z.array(zWxmpTaskSchema),
  summary: z
    .object({
      total: z.number(),
      pending: z.number(),
      downloading: z.number(),
      paused: z.number(),
      completed: z.number(),
      skipped: z.number(),
      failed: z.number(),
      cancelled: z.number(),
    })
    .nullable(),
});
export type WxmpTasksResponse = z.infer<typeof zWxmpTasksResponseSchema>;
