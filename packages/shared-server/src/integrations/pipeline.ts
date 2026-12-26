import { and, asc, count, desc, eq, gt, inArray, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import {
  bookmarkLinks,
  bookmarkPipelineRuns,
  bookmarkPipelineStages,
  bookmarks,
} from "@karakeep/db/schema";
import type {
  PipelineRun,
  PipelineRunMetrics,
  PipelineRunsQuery,
  PipelineRunsResponse,
  PipelineStage,
  PipelineStageStatus,
} from "@karakeep/shared/types/integrations";

const PIPELINE_STAGES = [1, 2, 3, 4] as const;
const PIPELINE_STAGE_MAX_ATTEMPTS: Record<number, number> = {
  1: 6,
  2: 4,
  3: 3,
  4: 4,
};

type StageNumber = (typeof PIPELINE_STAGES)[number];

function clampPage(value: number | undefined): number {
  return Math.max(1, Math.trunc(value ?? 1));
}

function clampPageSize(value: number | undefined): number {
  return Math.min(100, Math.max(1, Math.trunc(value ?? 10)));
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function toIso(value: Date | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

function normalizeStageStatus(value: string): PipelineStageStatus {
  if (
    value === "pending" ||
    value === "running" ||
    value === "completed" ||
    value === "degraded" ||
    value === "failed" ||
    value === "cancelled"
  ) {
    return value;
  }
  return "pending";
}

function pendingStage(stage: StageNumber): PipelineStage {
  return {
    stage,
    status: "pending",
    progress: 0,
    attempt: 0,
    maxAttempts: PIPELINE_STAGE_MAX_ATTEMPTS[stage] ?? 1,
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    outputJson: null,
    error: null,
  };
}

export async function listPipelineRuns(
  db: DB,
  opts: Partial<PipelineRunsQuery> = {},
): Promise<PipelineRunsResponse> {
  const requestedPage = clampPage(opts.page);
  const pageSize = clampPageSize(opts.pageSize);
  const statusFilter = opts.status;
  const statusCondition = statusFilter
    ? eq(bookmarkPipelineRuns.status, statusFilter)
    : undefined;

  const [metricsRow] = await db
    .select({
      total: count(),
      running: sql<number>`sum(case when ${bookmarkPipelineRuns.status} = 'running' then 1 else 0 end)`,
      completed: sql<number>`sum(case when ${bookmarkPipelineRuns.status} = 'completed' then 1 else 0 end)`,
      failed: sql<number>`sum(case when ${bookmarkPipelineRuns.status} = 'failed' then 1 else 0 end)`,
      cancelled: sql<number>`sum(case when ${bookmarkPipelineRuns.status} = 'cancelled' then 1 else 0 end)`,
      totalRetries: sql<number>`coalesce(sum(${bookmarkPipelineRuns.totalRetries}), 0)`,
      averageDurationMs: sql<
        number | null
      >`avg(case when ${bookmarkPipelineRuns.durationMs} is not null then ${bookmarkPipelineRuns.durationMs} end)`,
    })
    .from(bookmarkPipelineRuns);
  const metrics: PipelineRunMetrics = {
    total: Number(metricsRow?.total ?? 0),
    running: Number(metricsRow?.running ?? 0),
    completed: Number(metricsRow?.completed ?? 0),
    failed: Number(metricsRow?.failed ?? 0),
    cancelled: Number(metricsRow?.cancelled ?? 0),
    totalRetries: Number(metricsRow?.totalRetries ?? 0),
    averageDurationMs:
      metricsRow?.averageDurationMs === null ||
      metricsRow?.averageDurationMs === undefined
        ? null
        : Math.max(0, Math.round(Number(metricsRow.averageDurationMs))),
  };

  const totalRow = await db
    .select({ value: count() })
    .from(bookmarkPipelineRuns)
    .where(statusCondition);
  const total = totalRow[0]?.value ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);

  const rows = await db
    .select({
      id: bookmarkPipelineRuns.id,
      bookmarkId: bookmarkPipelineRuns.bookmarkId,
      bookmarkTitle: bookmarks.title,
      bookmarkUrl: bookmarkLinks.url,
      provider: bookmarkPipelineRuns.provider,
      ruleId: bookmarkPipelineRuns.ruleId,
      status: bookmarkPipelineRuns.status,
      currentStage: bookmarkPipelineRuns.currentStage,
      overallProgress: bookmarkPipelineRuns.overallProgress,
      startedAt: bookmarkPipelineRuns.startedAt,
      finishedAt: bookmarkPipelineRuns.finishedAt,
      durationMs: bookmarkPipelineRuns.durationMs,
      totalRetries: bookmarkPipelineRuns.totalRetries,
      lastError: bookmarkPipelineRuns.lastError,
    })
    .from(bookmarkPipelineRuns)
    .leftJoin(bookmarks, eq(bookmarkPipelineRuns.bookmarkId, bookmarks.id))
    .leftJoin(bookmarkLinks, eq(bookmarks.id, bookmarkLinks.id))
    .where(statusCondition)
    .orderBy(
      desc(bookmarkPipelineRuns.startedAt),
      desc(bookmarkPipelineRuns.id),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const runIds = rows.map((row) => row.id);
  const stageRows =
    runIds.length > 0
      ? await db
          .select({
            runId: bookmarkPipelineStages.runId,
            stage: bookmarkPipelineStages.stage,
            status: bookmarkPipelineStages.status,
            progress: bookmarkPipelineStages.progress,
            attempt: bookmarkPipelineStages.attempt,
            maxAttempts: bookmarkPipelineStages.maxAttempts,
            startedAt: bookmarkPipelineStages.startedAt,
            finishedAt: bookmarkPipelineStages.finishedAt,
            durationMs: bookmarkPipelineStages.durationMs,
            outputJson: bookmarkPipelineStages.outputJson,
            error: bookmarkPipelineStages.error,
          })
          .from(bookmarkPipelineStages)
          .where(inArray(bookmarkPipelineStages.runId, runIds))
          .orderBy(asc(bookmarkPipelineStages.stage))
      : [];

  const stagesByRun = new Map<string, PipelineStage[]>();
  for (const row of stageRows) {
    if (!PIPELINE_STAGES.includes(row.stage as StageNumber)) {
      continue;
    }
    const stages = stagesByRun.get(row.runId) ?? [];
    stages.push({
      stage: row.stage,
      status: normalizeStageStatus(row.status),
      progress: clampPercent(row.progress),
      attempt: Math.max(0, row.attempt),
      maxAttempts: Math.max(1, row.maxAttempts),
      startedAt: toIso(row.startedAt),
      finishedAt: toIso(row.finishedAt),
      durationMs:
        row.durationMs === null
          ? null
          : Math.max(0, Math.round(row.durationMs)),
      outputJson: row.outputJson ?? null,
      error: row.error ?? null,
    });
    stagesByRun.set(row.runId, stages);
  }

  const runs: PipelineRun[] = rows.map((row) => {
    const existing = stagesByRun.get(row.id) ?? [];
    const existingByStage = new Map(
      existing.map((stage) => [stage.stage, stage]),
    );
    const stages = PIPELINE_STAGES.map(
      (stage) => existingByStage.get(stage) ?? pendingStage(stage),
    );
    return {
      id: row.id,
      bookmarkId: row.bookmarkId,
      bookmarkTitle: row.bookmarkTitle ?? null,
      bookmarkUrl: row.bookmarkUrl ?? null,
      provider: row.provider,
      ruleId: row.ruleId ?? null,
      status: row.status,
      currentStage: Math.min(4, Math.max(1, row.currentStage)),
      overallProgress: clampPercent(row.overallProgress),
      startedAt: toIso(row.startedAt) ?? new Date(0).toISOString(),
      finishedAt: toIso(row.finishedAt),
      durationMs:
        row.durationMs === null
          ? null
          : Math.max(0, Math.round(row.durationMs)),
      totalRetries: Math.max(0, row.totalRetries),
      lastError: row.lastError ?? null,
      stages,
    };
  });

  return {
    runs,
    metrics,
    page,
    pageSize,
    total,
    totalPages,
  };
}

export interface PipelineRetryTarget {
  runId: string;
  bookmarkId: string;
  provider: string;
  stage: StageNumber;
  attempt: number;
}

export async function preparePipelineStageRetry(
  db: DB,
  input: { runId: string; stage: number },
): Promise<PipelineRetryTarget> {
  if (!PIPELINE_STAGES.includes(input.stage as StageNumber)) {
    throw new Error("流水线阶段必须是 1 到 4");
  }
  const stage = input.stage as StageNumber;
  const run = await db.query.bookmarkPipelineRuns.findFirst({
    where: eq(bookmarkPipelineRuns.id, input.runId),
  });
  if (!run) {
    throw new Error("流水线任务不存在");
  }
  const stageRow = await db.query.bookmarkPipelineStages.findFirst({
    where: and(
      eq(bookmarkPipelineStages.runId, input.runId),
      eq(bookmarkPipelineStages.stage, stage),
    ),
  });
  if (!stageRow) {
    throw new Error(`流水线阶段 ${stage} 不存在`);
  }
  if (stageRow.status === "running") {
    throw new Error(`流水线阶段 ${stage} 正在运行，不能重复触发`);
  }
  const nextAttempt = Math.max(1, stageRow.attempt + 1);
  const now = new Date();

  await db.transaction((tx) => {
    tx.update(bookmarkPipelineStages)
      .set({
        status: "pending",
        progress: 0,
        attempt: nextAttempt,
        maxAttempts: Math.max(
          stageRow.maxAttempts,
          PIPELINE_STAGE_MAX_ATTEMPTS[stage],
        ),
        startedAt: null,
        finishedAt: null,
        durationMs: null,
        outputJson: null,
        error: null,
        modifiedAt: now,
      })
      .where(eq(bookmarkPipelineStages.id, stageRow.id))
      .run();

    tx.update(bookmarkPipelineStages)
      .set({
        status: "pending",
        progress: 0,
        attempt: 0,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
        outputJson: null,
        error: null,
        modifiedAt: now,
      })
      .where(
        and(
          eq(bookmarkPipelineStages.runId, input.runId),
          gt(bookmarkPipelineStages.stage, stage),
        ),
      )
      .run();

    tx.update(bookmarkPipelineRuns)
      .set({
        status: "running",
        currentStage: stage,
        overallProgress: (stage - 1) * 25,
        finishedAt: null,
        durationMs: null,
        lastError: null,
        modifiedAt: now,
      })
      .where(eq(bookmarkPipelineRuns.id, input.runId))
      .run();
  });

  const attempts = await db
    .select({ attempt: bookmarkPipelineStages.attempt })
    .from(bookmarkPipelineStages)
    .where(eq(bookmarkPipelineStages.runId, input.runId));
  const totalRetries = attempts.reduce(
    (sum, row) => sum + Math.max(0, row.attempt - 1),
    0,
  );
  await db
    .update(bookmarkPipelineRuns)
    .set({ totalRetries, modifiedAt: now })
    .where(eq(bookmarkPipelineRuns.id, input.runId));

  return {
    runId: run.id,
    bookmarkId: run.bookmarkId,
    provider: run.provider,
    stage,
    attempt: nextAttempt,
  };
}
