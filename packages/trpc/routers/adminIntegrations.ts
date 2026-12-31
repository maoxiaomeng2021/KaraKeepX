import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { bookmarkPipelineRuns, bookmarkStage3Jobs } from "@karakeep/db/schema";
import {
  clearBugPkIntegration,
  clearMinioIntegration,
  clearVideoCaptionerIntegration,
  clearWxmpIntegration,
  createMinioBucket,
  EnrichmentQueue,
  getPublicIntegrationsConfig,
  getVideoCaptionerStatus,
  listPipelineRuns,
  listVideoCaptionerTasks,
  listWxmpTasks,
  LowPriorityCrawlerQueue,
  OpenAIQueue,
  preparePipelineStageRetry,
  QueuePriority,
  saveBugPkIntegration,
  saveMinioIntegration,
  saveVideoCaptionerIntegration,
  saveWxmpIntegration,
  Stage3Queue,
  testBugPkIntegration,
  testMinioIntegration,
  testVideoCaptionerIntegration,
  testWxmpIntegration,
} from "@karakeep/shared-server";
import {
  zPipelineRunsQuerySchema,
  zPipelineRunsResponseSchema,
  zPublicIntegrationsConfigSchema,
  zRetryPipelineStageSchema,
  zSaveBugPkIntegrationSchema,
  zSaveMinioIntegrationSchema,
  zSaveVideoCaptionerIntegrationSchema,
  zSaveWxmpIntegrationSchema,
  zTaskPaginationQuerySchema,
  zTestBugPkIntegrationSchema,
  zTestMinioIntegrationSchema,
  zTestVideoCaptionerIntegrationSchema,
  zTestWxmpIntegrationSchema,
  zVideoCaptionerStatusSchema,
  zVideoCaptionerTasksResponseSchema,
  zWxmpTasksResponseSchema,
} from "@karakeep/shared/types/integrations";
import { isCustomParseProviderId } from "@karakeep/shared/types/parseProviders";

import { createAdminScopedProcedure, router } from "../index";

const adminSystemProcedure = createAdminScopedProcedure("system");
const zConnectionTestResult = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

const zRetryPipelineStageResult = z.object({
  ok: z.literal(true),
  runId: z.string(),
  stage: z.number().int().min(1).max(4),
  attempt: z.number().int().min(1),
  queue: z.string(),
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const adminIntegrationsRouter = router({
  getConfig: adminSystemProcedure
    .output(zPublicIntegrationsConfigSchema)
    .query(async ({ ctx }) => getPublicIntegrationsConfig(ctx.db)),

  saveWxmp: adminSystemProcedure
    .input(zSaveWxmpIntegrationSchema)
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        return await saveWxmpIntegration(ctx.db, input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: errorMessage(error),
        });
      }
    }),

  clearWxmp: adminSystemProcedure
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ ctx }) => clearWxmpIntegration(ctx.db)),

  saveBugpk: adminSystemProcedure
    .input(zSaveBugPkIntegrationSchema)
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        return await saveBugPkIntegration(ctx.db, input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: errorMessage(error),
        });
      }
    }),

  clearBugpk: adminSystemProcedure
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ ctx }) => clearBugPkIntegration(ctx.db)),

  testBugpk: adminSystemProcedure
    .input(zTestBugPkIntegrationSchema)
    .output(zConnectionTestResult)
    .mutation(async ({ input, ctx }) => testBugPkIntegration(ctx.db, input)),

  saveMinio: adminSystemProcedure
    .input(zSaveMinioIntegrationSchema)
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        return await saveMinioIntegration(ctx.db, input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: errorMessage(error),
        });
      }
    }),

  clearMinio: adminSystemProcedure
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ ctx }) => clearMinioIntegration(ctx.db)),

  testWxmp: adminSystemProcedure
    .input(zTestWxmpIntegrationSchema)
    .output(zConnectionTestResult)
    .mutation(async ({ input, ctx }) => testWxmpIntegration(ctx.db, input)),

  saveVideoCaptioner: adminSystemProcedure
    .input(zSaveVideoCaptionerIntegrationSchema)
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        return await saveVideoCaptionerIntegration(ctx.db, input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: errorMessage(error),
        });
      }
    }),

  clearVideoCaptioner: adminSystemProcedure
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ ctx }) => clearVideoCaptionerIntegration(ctx.db)),

  getVideoCaptionerStatus: adminSystemProcedure
    .output(zVideoCaptionerStatusSchema)
    .query(async ({ ctx }) => getVideoCaptionerStatus(ctx.db)),

  testVideoCaptioner: adminSystemProcedure
    .input(zTestVideoCaptionerIntegrationSchema)
    .output(zVideoCaptionerStatusSchema)
    .mutation(async ({ input, ctx }) =>
      testVideoCaptionerIntegration(ctx.db, input),
    ),

  testMinio: adminSystemProcedure
    .input(zTestMinioIntegrationSchema)
    .output(zConnectionTestResult)
    .mutation(async ({ input, ctx }) => testMinioIntegration(ctx.db, input)),

  createMinioBucket: adminSystemProcedure
    .input(zTestMinioIntegrationSchema)
    .output(
      z.union([
        z.object({ ok: z.literal(true), created: z.boolean() }),
        z.object({ ok: z.literal(false), error: z.string() }),
      ]),
    )
    .mutation(async ({ input, ctx }) => createMinioBucket(ctx.db, input)),

  listWxmpTasks: adminSystemProcedure
    .input(zTaskPaginationQuerySchema.optional())
    .output(zWxmpTasksResponseSchema)
    .query(async ({ input, ctx }) => listWxmpTasks(ctx.db, input)),

  listVideoCaptionerTasks: adminSystemProcedure
    .input(zTaskPaginationQuerySchema.optional())
    .output(zVideoCaptionerTasksResponseSchema)
    .query(async ({ input, ctx }) => listVideoCaptionerTasks(ctx.db, input)),

  listPipelineRuns: adminSystemProcedure
    .input(zPipelineRunsQuerySchema.optional())
    .output(zPipelineRunsResponseSchema)
    .query(async ({ input, ctx }) => listPipelineRuns(ctx.db, input)),

  retryPipelineStage: adminSystemProcedure
    .input(zRetryPipelineStageSchema)
    .output(zRetryPipelineStageResult)
    .mutation(async ({ input, ctx }) => {
      let target;
      try {
        target = await preparePipelineStageRetry(ctx.db, input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: errorMessage(error),
        });
      }
      if (!isCustomParseProviderId(target.provider)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `暂不支持重试 provider=${target.provider}`,
        });
      }

      const enqueueOptions = {
        priority: QueuePriority.Low,
        groupId: "admin",
        idempotencyKey: `pipeline-retry:${target.runId}:${target.stage}:${target.attempt}`,
      };
      let queue: string;
      try {
        switch (target.stage) {
          case 1:
            await LowPriorityCrawlerQueue.enqueue(
              {
                bookmarkId: target.bookmarkId,
                pipelineRunId: target.runId,
              },
              enqueueOptions,
            );
            queue = "low_priority_crawler_queue";
            break;
          case 2:
            await EnrichmentQueue.enqueue(
              {
                bookmarkId: target.bookmarkId,
                provider: target.provider,
                pipelineRunId: target.runId,
              },
              enqueueOptions,
            );
            queue = "enrichment_queue";
            break;
          case 3:
            await ctx.db
              .update(bookmarkStage3Jobs)
              .set({
                status: "queued",
                progress: 0,
                stage: "retry_queued",
                rpcTaskId: null,
                error: null,
                modifiedAt: new Date(),
              })
              .where(eq(bookmarkStage3Jobs.bookmarkId, target.bookmarkId));
            await Stage3Queue.enqueue(
              {
                bookmarkId: target.bookmarkId,
                provider: "videocaptioner-rpc",
                pipelineRunId: target.runId,
              },
              enqueueOptions,
            );
            queue = "stage3_queue";
            break;
          case 4: {
            const stage3Job = await ctx.db.query.bookmarkStage3Jobs.findFirst({
              where: eq(bookmarkStage3Jobs.bookmarkId, target.bookmarkId),
            });
            if (!stage3Job) {
              throw new Error("阶段 3 尚未创建任务，无法单独重试阶段 4");
            }
            await OpenAIQueue.enqueue(
              {
                bookmarkId: target.bookmarkId,
                type: "video-enrich",
                stage3JobId: stage3Job.id,
                pipelineRunId: target.runId,
              },
              enqueueOptions,
            );
            queue = "openai_queue";
            break;
          }
          default:
            throw new Error(`未知流水线阶段: ${target.stage}`);
        }
      } catch (error) {
        const message = errorMessage(error);
        await ctx.db
          .update(bookmarkPipelineRuns)
          .set({
            status: "failed",
            lastError: `重试入队失败: ${message}`,
            finishedAt: new Date(),
            modifiedAt: new Date(),
          })
          .where(eq(bookmarkPipelineRuns.id, target.runId));
        throw new TRPCError({
          code: "BAD_REQUEST",
          message,
        });
      }

      return {
        ok: true as const,
        runId: target.runId,
        stage: target.stage,
        attempt: target.attempt,
        queue,
      };
    }),
});
