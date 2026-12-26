import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  clearMinioIntegration,
  clearVideoCaptionerIntegration,
  clearWxmpIntegration,
  createMinioBucket,
  getPublicIntegrationsConfig,
  getVideoCaptionerStatus,
  listWxmpTasks,
  saveMinioIntegration,
  saveVideoCaptionerIntegration,
  saveWxmpIntegration,
  testMinioIntegration,
  testVideoCaptionerIntegration,
  testWxmpIntegration,
} from "@karakeep/shared-server";
import {
  zPublicIntegrationsConfigSchema,
  zSaveMinioIntegrationSchema,
  zSaveVideoCaptionerIntegrationSchema,
  zSaveWxmpIntegrationSchema,
  zTestMinioIntegrationSchema,
  zTestVideoCaptionerIntegrationSchema,
  zTestWxmpIntegrationSchema,
  zVideoCaptionerStatusSchema,
  zWxmpTasksResponseSchema,
} from "@karakeep/shared/types/integrations";

import { createAdminScopedProcedure, router } from "../index";

const adminSystemProcedure = createAdminScopedProcedure("system");
const zConnectionTestResult = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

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
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  clearWxmp: adminSystemProcedure
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ ctx }) => clearWxmpIntegration(ctx.db)),

  saveMinio: adminSystemProcedure
    .input(zSaveMinioIntegrationSchema)
    .output(zPublicIntegrationsConfigSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        return await saveMinioIntegration(ctx.db, input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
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
          message: error instanceof Error ? error.message : String(error),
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
    .output(zWxmpTasksResponseSchema)
    .query(async ({ ctx }) => listWxmpTasks(ctx.db)),
});
