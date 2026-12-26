import { randomUUID } from "node:crypto";
import { and, eq, gte } from "drizzle-orm";

import { db } from "@karakeep/db";
import {
  bookmarkPipelineRuns,
  bookmarkPipelineStages,
} from "@karakeep/db/schema";

export type PipelineStageNumber = 1 | 2 | 3 | 4;
export type PipelineStageStatus =
  | "pending"
  | "running"
  | "completed"
  | "degraded"
  | "failed"
  | "cancelled";

export const PIPELINE_STAGE_MAX_ATTEMPTS: Record<PipelineStageNumber, number> =
  {
    1: 6,
    2: 4,
    3: 3,
    4: 4,
  };

function clampProgress(progress: number): number {
  return Math.min(100, Math.max(0, Math.round(progress)));
}

function overallProgress(stage: PipelineStageNumber, progress: number): number {
  return Math.min(
    100,
    (stage - 1) * 25 + Math.round(clampProgress(progress) * 0.25),
  );
}

async function ensurePipelineStages(runId: string) {
  const existing = await db
    .select({ stage: bookmarkPipelineStages.stage })
    .from(bookmarkPipelineStages)
    .where(eq(bookmarkPipelineStages.runId, runId));
  const present = new Set(existing.map((row) => row.stage));
  for (const stage of [1, 2, 3, 4] as PipelineStageNumber[]) {
    if (present.has(stage)) continue;
    await db.insert(bookmarkPipelineStages).values({
      id: randomUUID(),
      runId,
      stage,
      status: "pending",
      progress: 0,
      attempt: 0,
      maxAttempts: PIPELINE_STAGE_MAX_ATTEMPTS[stage],
    });
  }
}

async function refreshRunRetries(runId: string) {
  const rows = await db
    .select({ attempt: bookmarkPipelineStages.attempt })
    .from(bookmarkPipelineStages)
    .where(eq(bookmarkPipelineStages.runId, runId));
  const totalRetries = rows.reduce(
    (sum, row) => sum + Math.max(0, row.attempt - 1),
    0,
  );
  await db
    .update(bookmarkPipelineRuns)
    .set({ totalRetries, modifiedAt: new Date() })
    .where(eq(bookmarkPipelineRuns.id, runId));
}

export async function startPipelineRun(input: {
  bookmarkId: string;
  provider: string;
  ruleId?: string | null;
  triggerKey: string;
}): Promise<string> {
  const existing = await db.query.bookmarkPipelineRuns.findFirst({
    where: eq(bookmarkPipelineRuns.triggerKey, input.triggerKey),
  });
  if (existing) {
    await ensurePipelineStages(existing.id);
    await db
      .update(bookmarkPipelineRuns)
      .set({
        provider: input.provider,
        ruleId: input.ruleId ?? null,
        status: "running",
        currentStage: 1,
        overallProgress: 0,
        finishedAt: null,
        durationMs: null,
        lastError: null,
        modifiedAt: new Date(),
      })
      .where(eq(bookmarkPipelineRuns.id, existing.id));
    return existing.id;
  }

  const id = randomUUID();
  await db.insert(bookmarkPipelineRuns).values({
    id,
    bookmarkId: input.bookmarkId,
    provider: input.provider,
    ruleId: input.ruleId ?? null,
    triggerKey: input.triggerKey,
    status: "running",
    currentStage: 1,
    overallProgress: 0,
    startedAt: new Date(),
    totalRetries: 0,
  });
  await ensurePipelineStages(id);
  return id;
}

export async function startPipelineStage(input: {
  runId?: string | null;
  stage: PipelineStageNumber;
  attempt: number;
  progress?: number;
  maxAttempts?: number;
}): Promise<void> {
  if (!input.runId) return;
  const now = new Date();
  const progress = clampProgress(input.progress ?? 0);
  const maxAttempts =
    input.maxAttempts ?? PIPELINE_STAGE_MAX_ATTEMPTS[input.stage];
  const existing = await db.query.bookmarkPipelineStages.findFirst({
    where: and(
      eq(bookmarkPipelineStages.runId, input.runId),
      eq(bookmarkPipelineStages.stage, input.stage),
    ),
  });
  if (existing) {
    await db
      .update(bookmarkPipelineStages)
      .set({
        status: "running",
        progress,
        attempt: Math.max(existing.attempt, input.attempt),
        maxAttempts,
        startedAt: existing.startedAt ?? now,
        finishedAt: null,
        durationMs: null,
        error: null,
        modifiedAt: now,
      })
      .where(eq(bookmarkPipelineStages.id, existing.id));
  } else {
    await db.insert(bookmarkPipelineStages).values({
      id: randomUUID(),
      runId: input.runId,
      stage: input.stage,
      status: "running",
      progress,
      attempt: input.attempt,
      maxAttempts,
      startedAt: now,
    });
  }
  await db
    .update(bookmarkPipelineRuns)
    .set({
      status: "running",
      currentStage: input.stage,
      overallProgress: overallProgress(input.stage, progress),
      finishedAt: null,
      durationMs: null,
      lastError: null,
      modifiedAt: now,
    })
    .where(eq(bookmarkPipelineRuns.id, input.runId));
  await refreshRunRetries(input.runId);
}

export async function updatePipelineStageProgress(input: {
  runId?: string | null;
  stage: PipelineStageNumber;
  progress: number;
  outputJson?: Record<string, unknown> | null;
}): Promise<void> {
  if (!input.runId) return;
  const progress = clampProgress(input.progress);
  const now = new Date();
  await db
    .update(bookmarkPipelineStages)
    .set({
      progress,
      ...(input.outputJson !== undefined
        ? { outputJson: input.outputJson }
        : {}),
      modifiedAt: now,
    })
    .where(
      and(
        eq(bookmarkPipelineStages.runId, input.runId),
        eq(bookmarkPipelineStages.stage, input.stage),
      ),
    );
  await db
    .update(bookmarkPipelineRuns)
    .set({
      status: "running",
      currentStage: input.stage,
      overallProgress: overallProgress(input.stage, progress),
      modifiedAt: now,
    })
    .where(eq(bookmarkPipelineRuns.id, input.runId));
}

export async function completePipelineStage(input: {
  runId?: string | null;
  stage: PipelineStageNumber;
  output?: Record<string, unknown> | null;
  status?: "completed" | "degraded" | "cancelled";
  error?: string | null;
}): Promise<void> {
  if (!input.runId) return;
  const now = new Date();
  const stageRow = await db.query.bookmarkPipelineStages.findFirst({
    where: and(
      eq(bookmarkPipelineStages.runId, input.runId),
      eq(bookmarkPipelineStages.stage, input.stage),
    ),
  });
  const durationMs = stageRow?.startedAt
    ? Math.max(0, now.getTime() - new Date(stageRow.startedAt).getTime())
    : null;
  await db
    .update(bookmarkPipelineStages)
    .set({
      status: input.status ?? "completed",
      progress: 100,
      finishedAt: now,
      durationMs,
      outputJson: input.output ?? null,
      error: input.error ?? null,
      modifiedAt: now,
    })
    .where(
      and(
        eq(bookmarkPipelineStages.runId, input.runId),
        eq(bookmarkPipelineStages.stage, input.stage),
      ),
    );

  if (input.stage === 4) {
    const run = await db.query.bookmarkPipelineRuns.findFirst({
      where: eq(bookmarkPipelineRuns.id, input.runId),
    });
    const totalDuration = run?.startedAt
      ? Math.max(0, now.getTime() - new Date(run.startedAt).getTime())
      : null;
    await db
      .update(bookmarkPipelineRuns)
      .set({
        status: "completed",
        currentStage: 4,
        overallProgress: 100,
        finishedAt: now,
        durationMs: totalDuration,
        lastError: null,
        modifiedAt: now,
      })
      .where(eq(bookmarkPipelineRuns.id, input.runId));
  } else {
    await db
      .update(bookmarkPipelineRuns)
      .set({
        status: "running",
        currentStage: input.stage + 1,
        overallProgress: overallProgress(input.stage, 100),
        lastError: null,
        modifiedAt: now,
      })
      .where(eq(bookmarkPipelineRuns.id, input.runId));
  }
  await refreshRunRetries(input.runId);
}

export async function failPipelineStage(input: {
  runId?: string | null;
  stage: PipelineStageNumber;
  error: unknown;
}): Promise<void> {
  if (!input.runId) return;
  const message =
    input.error instanceof Error ? input.error.message : String(input.error);
  const now = new Date();
  const stageRow = await db.query.bookmarkPipelineStages.findFirst({
    where: and(
      eq(bookmarkPipelineStages.runId, input.runId),
      eq(bookmarkPipelineStages.stage, input.stage),
    ),
  });
  const stageDuration = stageRow?.startedAt
    ? Math.max(0, now.getTime() - new Date(stageRow.startedAt).getTime())
    : null;
  await db
    .update(bookmarkPipelineStages)
    .set({
      status: "failed",
      finishedAt: now,
      durationMs: stageDuration,
      error: message,
      modifiedAt: now,
    })
    .where(
      and(
        eq(bookmarkPipelineStages.runId, input.runId),
        eq(bookmarkPipelineStages.stage, input.stage),
      ),
    );

  const run = await db.query.bookmarkPipelineRuns.findFirst({
    where: eq(bookmarkPipelineRuns.id, input.runId),
  });
  const runDuration = run?.startedAt
    ? Math.max(0, now.getTime() - new Date(run.startedAt).getTime())
    : null;
  await db
    .update(bookmarkPipelineRuns)
    .set({
      status: "failed",
      currentStage: input.stage,
      lastError: message,
      finishedAt: now,
      durationMs: runDuration,
      modifiedAt: now,
    })
    .where(eq(bookmarkPipelineRuns.id, input.runId));
  await refreshRunRetries(input.runId);
}

export async function skipRemainingPipelineStages(input: {
  runId?: string | null;
  fromStage: PipelineStageNumber;
  reason: string;
}): Promise<void> {
  if (!input.runId) return;
  const now = new Date();
  await db
    .update(bookmarkPipelineStages)
    .set({
      status: "cancelled",
      progress: 0,
      finishedAt: now,
      durationMs: 0,
      outputJson: null,
      error: input.reason,
      modifiedAt: now,
    })
    .where(
      and(
        eq(bookmarkPipelineStages.runId, input.runId),
        gte(bookmarkPipelineStages.stage, input.fromStage),
      ),
    );
  const run = await db.query.bookmarkPipelineRuns.findFirst({
    where: eq(bookmarkPipelineRuns.id, input.runId),
  });
  const totalDuration = run?.startedAt
    ? Math.max(0, now.getTime() - new Date(run.startedAt).getTime())
    : null;
  await db
    .update(bookmarkPipelineRuns)
    .set({
      status: "completed",
      overallProgress: 100,
      finishedAt: now,
      durationMs: totalDuration,
      lastError: null,
      modifiedAt: now,
    })
    .where(eq(bookmarkPipelineRuns.id, input.runId));
  await refreshRunRetries(input.runId);
}
