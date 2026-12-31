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

export const zBugPkIntegrationConfigSchema = z.object({
  baseUrl: zIntegrationUrl,
  apiKey: z.string().trim().min(1),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
});
export type BugPkIntegrationConfig = z.infer<
  typeof zBugPkIntegrationConfigSchema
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
  bugpk: zBugPkIntegrationConfigSchema.nullable().default(null),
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

export const zPublicBugPkIntegrationSchema = z.object({
  configured: z.boolean(),
  baseUrl: z.string(),
  apiKeyHint: z.string(),
  hasApiKey: z.boolean(),
  enabled: z.boolean(),
  timeoutMs: z.number(),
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
  bugpk: zPublicBugPkIntegrationSchema,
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

export const zSaveBugPkIntegrationSchema = z.object({
  baseUrl: zIntegrationUrl,
  apiKey: z.string().optional(),
  enabled: z.boolean().optional(),
  timeoutMs: z.number().int().min(1_000).max(120_000).optional(),
});
export type SaveBugPkIntegrationInput = z.infer<
  typeof zSaveBugPkIntegrationSchema
>;

export const zTestBugPkIntegrationSchema = z.object({
  baseUrl: zIntegrationUrl.optional(),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().min(1_000).max(120_000).optional(),
});
export type TestBugPkIntegrationInput = z.infer<
  typeof zTestBugPkIntegrationSchema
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

export const zTaskPaginationQuerySchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(10),
});
export type TaskPaginationQuery = z.infer<typeof zTaskPaginationQuerySchema>;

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
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().min(1),
});
export type WxmpTasksResponse = z.infer<typeof zWxmpTasksResponseSchema>;

export const zVideoCaptionerTaskSummarySchema = z.object({
  taskId: z.number().int(),
  state: z.string(),
  progress: z.number().int().min(0).max(100),
  message: z.string().nullable(),
  error: z.string().nullable(),
  traceId: z.string().nullable(),
  bookmarkId: z.string().nullable(),
  sourceType: z.string().nullable(),
  createdAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  hasVideo: z.boolean(),
  hasAudio: z.boolean(),
  hasRawSubtitle: z.boolean(),
  hasTranslatedSubtitle: z.boolean(),
  hasAssSubtitle: z.boolean(),
  hasSummary: z.boolean(),
  summaryError: z.string().nullable(),
  summaryPreview: z.string().nullable(),
  descriptionPreview: z.string().nullable(),
  asrEmpty: z.boolean(),
});
export type VideoCaptionerTaskSummary = z.infer<
  typeof zVideoCaptionerTaskSummarySchema
>;

export const zVideoCaptionerTasksResponseSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  error: z.string().nullable(),
  tasks: z.array(zVideoCaptionerTaskSummarySchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().min(1),
  queueLength: z.number().int().nullable(),
  processingCount: z.number().int().nullable(),
  stats: z.record(z.string(), z.number()).nullable(),
});
export type VideoCaptionerTasksResponse = z.infer<
  typeof zVideoCaptionerTasksResponseSchema
>;

export const zPipelineStageNumberSchema = z.number().int().min(1).max(4);

export const zPipelineStageStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "degraded",
  "failed",
  "cancelled",
]);
export type PipelineStageStatus = z.infer<typeof zPipelineStageStatusSchema>;

export const zPipelineStageSchema = z.object({
  stage: zPipelineStageNumberSchema,
  status: zPipelineStageStatusSchema,
  progress: z.number().int().min(0).max(100),
  attempt: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  outputJson: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
});
export type PipelineStage = z.infer<typeof zPipelineStageSchema>;

export const zPipelineRunStatusSchema = z.enum([
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export type PipelineRunStatus = z.infer<typeof zPipelineRunStatusSchema>;

export const zPipelineRunSchema = z.object({
  id: z.string(),
  bookmarkId: z.string(),
  bookmarkTitle: z.string().nullable(),
  bookmarkUrl: z.string().nullable(),
  provider: z.string(),
  ruleId: z.string().nullable(),
  status: zPipelineRunStatusSchema,
  currentStage: z.number().int().min(1).max(4),
  overallProgress: z.number().int().min(0).max(100),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  totalRetries: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
  stages: z.array(zPipelineStageSchema),
});
export type PipelineRun = z.infer<typeof zPipelineRunSchema>;

export const zPipelineRunMetricsSchema = z.object({
  total: z.number().int().nonnegative(),
  running: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  totalRetries: z.number().int().nonnegative(),
  averageDurationMs: z.number().int().nonnegative().nullable(),
});
export type PipelineRunMetrics = z.infer<typeof zPipelineRunMetricsSchema>;

export const zPipelineRunsQuerySchema = zTaskPaginationQuerySchema.extend({
  status: zPipelineRunStatusSchema.optional(),
});
export type PipelineRunsQuery = z.infer<typeof zPipelineRunsQuerySchema>;

export const zPipelineRunsResponseSchema = z.object({
  runs: z.array(zPipelineRunSchema),
  metrics: zPipelineRunMetricsSchema,
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().min(1),
});
export type PipelineRunsResponse = z.infer<typeof zPipelineRunsResponseSchema>;

export const zRetryPipelineStageSchema = z.object({
  runId: z.string(),
  stage: zPipelineStageNumberSchema,
});
export type RetryPipelineStageInput = z.infer<typeof zRetryPipelineStageSchema>;
