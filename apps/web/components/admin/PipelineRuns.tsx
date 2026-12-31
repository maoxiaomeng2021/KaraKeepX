"use client";

import { useState } from "react";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPagination } from "@/components/admin/AdminPagination";
import type { BadgeProps } from "@/components/ui/badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";
import type {
  PipelineRun,
  PipelineRunMetrics,
  PipelineRunStatus,
  PipelineStage,
  PipelineStageStatus,
} from "@karakeep/shared/types/integrations";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const STAGE_KEYS = {
  1: "admin.pipeline_service.stage_1",
  2: "admin.pipeline_service.stage_2",
  3: "admin.pipeline_service.stage_3",
  4: "admin.pipeline_service.stage_4",
} as const;

const STAGE_STATUS_KEYS = {
  pending: "admin.pipeline_service.stage_status_pending",
  running: "admin.pipeline_service.stage_status_running",
  completed: "admin.pipeline_service.stage_status_completed",
  degraded: "admin.pipeline_service.stage_status_degraded",
  failed: "admin.pipeline_service.stage_status_failed",
  cancelled: "admin.pipeline_service.stage_status_cancelled",
} as const;

const RUN_STATUS_KEYS = {
  running: "admin.pipeline_service.run_status_running",
  completed: "admin.pipeline_service.run_status_completed",
  failed: "admin.pipeline_service.run_status_failed",
  cancelled: "admin.pipeline_service.run_status_cancelled",
} as const;

const STATUS_FILTERS = [
  {
    status: undefined,
    labelKey: "admin.pipeline_service.filter_all",
    metricKey: "total",
  },
  {
    status: "running",
    labelKey: RUN_STATUS_KEYS.running,
    metricKey: "running",
  },
  {
    status: "completed",
    labelKey: RUN_STATUS_KEYS.completed,
    metricKey: "completed",
  },
  {
    status: "failed",
    labelKey: RUN_STATUS_KEYS.failed,
    metricKey: "failed",
  },
  {
    status: "cancelled",
    labelKey: RUN_STATUS_KEYS.cancelled,
    metricKey: "cancelled",
  },
] as const satisfies readonly {
  status: PipelineRunStatus | undefined;
  labelKey: string;
  metricKey: keyof PipelineRunMetrics;
}[];

function stageKey(stage: number) {
  return STAGE_KEYS[Math.min(4, Math.max(1, stage)) as keyof typeof STAGE_KEYS];
}

function runBadgeVariant(status: string): BadgeProps["variant"] {
  if (status === "failed" || status === "cancelled") return "destructive";
  if (status === "completed") return "secondary";
  return "default";
}

function stageBadgeVariant(status: PipelineStageStatus): BadgeProps["variant"] {
  if (status === "failed") return "destructive";
  if (status === "completed") return "secondary";
  if (status === "running") return "default";
  return "outline";
}

function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  const rounded = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function effectiveDuration(
  durationMs: number | null,
  startedAt: string | null,
  running: boolean,
): number | null {
  if (durationMs !== null) return durationMs;
  if (!running || !startedAt) return null;
  const start = Date.parse(startedAt);
  return Number.isFinite(start) ? Math.max(0, Date.now() - start) : null;
}

function formatTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function MetricCard({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string | number;
  tone?: "default" | "active" | "success" | "danger";
}) {
  return (
    <div className="rounded-md border bg-background/50 px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-0.5 text-lg font-semibold tabular-nums",
          tone === "active" && "text-primary",
          tone === "success" && "text-emerald-600 dark:text-emerald-400",
          tone === "danger" && "text-destructive",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function stage2ResolverInfo(stage: PipelineStage): {
  resolver: "bugpk" | "wxmp";
  fallbackFromBugPk: boolean;
  requestId: string | null;
} | null {
  if (stage.stage !== 2) return null;
  const output = stage.outputJson;
  if (!output) return null;
  let resolver: "bugpk" | "wxmp" | null = null;
  if (output.resolver === "bugpk" || output.resolver === "wxmp") {
    resolver = output.resolver;
  } else if (
    typeof output.wxmpTaskId === "string" &&
    output.wxmpTaskId.length > 0
  ) {
    // Runs recorded before the resolver field existed only carry a wxmp task.
    resolver = "wxmp";
  }
  if (!resolver) return null;
  return {
    resolver,
    fallbackFromBugPk: resolver === "wxmp" && output.fallbackFrom === "bugpk",
    requestId: typeof output.requestId === "string" ? output.requestId : null,
  };
}

function StageCard({
  runId,
  stage,
  retryingKey,
  onRetry,
}: {
  runId: string;
  stage: PipelineStage;
  retryingKey: string | null;
  onRetry: (runId: string, stage: number) => void;
}) {
  const { t } = useTranslation();
  const canRetry = stage.status === "failed" || stage.status === "degraded";
  const retryKey = `${runId}:${stage.stage}`;
  const stageName = t(stageKey(stage.stage));
  const outputText =
    stage.outputJson && Object.keys(stage.outputJson).length > 0
      ? JSON.stringify(stage.outputJson, null, 2)
      : null;
  const skipReason =
    stage.status === "cancelled" && typeof stage.outputJson?.reason === "string"
      ? stage.outputJson.reason
      : null;
  const resolverInfo = stage2ResolverInfo(stage);

  return (
    <div className="flex min-w-0 flex-col rounded-lg border bg-background/50 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            {stage.stage}. {stageName}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {t("admin.pipeline_service.attempts")}: {stage.attempt}/
            {stage.maxAttempts}
          </p>
        </div>
        <Badge variant={stageBadgeVariant(stage.status)}>
          {t(STAGE_STATUS_KEYS[stage.status])}
        </Badge>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <Progress value={stage.progress} className="h-2 flex-1" />
        <span className="w-9 text-right text-[11px] tabular-nums">
          {stage.progress}%
        </span>
      </div>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>
          {t("admin.pipeline_service.duration")}:{" "}
          {formatDuration(
            effectiveDuration(
              stage.durationMs,
              stage.startedAt,
              stage.status === "running",
            ),
          )}
        </span>
        {stage.startedAt ? <span>{formatTime(stage.startedAt)}</span> : null}
      </div>

      {resolverInfo ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span>{t("admin.pipeline_service.resolver")}:</span>
          <Badge
            variant={resolverInfo.resolver === "bugpk" ? "default" : "outline"}
          >
            {resolverInfo.resolver === "bugpk"
              ? t("admin.pipeline_service.resolver_bugpk")
              : resolverInfo.fallbackFromBugPk
                ? t("admin.pipeline_service.resolver_wxmp_fallback")
                : t("admin.pipeline_service.resolver_wxmp")}
          </Badge>
          {resolverInfo.requestId ? (
            <span className="break-all font-mono">
              requestId {resolverInfo.requestId}
            </span>
          ) : null}
        </div>
      ) : null}

      {stage.error ? (
        <p className="mt-2 break-words text-xs text-destructive">
          {stage.error}
        </p>
      ) : null}
      {skipReason ? (
        <p className="mt-2 break-words text-xs text-muted-foreground">
          {skipReason}
        </p>
      ) : null}

      {outputText ? (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
            {t("admin.pipeline_service.output")}
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-[11px] leading-relaxed">
            {outputText}
          </pre>
        </details>
      ) : null}

      {canRetry ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-3 self-start"
          disabled={retryingKey !== null}
          onClick={() => onRetry(runId, stage.stage)}
        >
          {retryingKey === retryKey
            ? t("admin.pipeline_service.retrying")
            : t("admin.pipeline_service.retry_stage")}
        </Button>
      ) : null}
    </div>
  );
}

function PipelineRunCard({
  run,
  retryingKey,
  onRetry,
}: {
  run: PipelineRun;
  retryingKey: string | null;
  onRetry: (runId: string, stage: number) => void;
}) {
  const { t } = useTranslation();
  const duration = effectiveDuration(
    run.durationMs,
    run.startedAt,
    run.status === "running",
  );

  return (
    <AdminCard className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p
            className="line-clamp-2 break-words font-medium"
            title={run.bookmarkTitle ?? run.bookmarkUrl ?? run.bookmarkId}
          >
            {run.bookmarkTitle ||
              run.bookmarkUrl ||
              t("admin.pipeline_service.untitled_bookmark")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("admin.pipeline_service.bookmark_id")}:{" "}
            <span className="select-all font-mono">{run.bookmarkId}</span>
          </p>
          {run.bookmarkUrl ? (
            <p
              className="mt-0.5 truncate text-xs text-muted-foreground"
              title={run.bookmarkUrl}
            >
              {run.bookmarkUrl}
            </p>
          ) : null}
        </div>
        <Badge variant={runBadgeVariant(run.status)}>
          {t(RUN_STATUS_KEYS[run.status])}
        </Badge>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            {t("admin.pipeline_service.current_stage")}: {run.currentStage}.{" "}
            {t(stageKey(run.currentStage))}
          </span>
          <span className="tabular-nums">{run.overallProgress}%</span>
        </div>
        <Progress value={run.overallProgress} className="h-2.5" />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {t("admin.pipeline_service.duration")}: {formatDuration(duration)}
        </span>
        <span>
          {t("admin.pipeline_service.started_at")}: {formatTime(run.startedAt)}
        </span>
        <span>
          {t("admin.pipeline_service.retries")}: {run.totalRetries}
        </span>
        <span>
          {t("admin.pipeline_service.provider")}: {run.provider}
        </span>
        {run.ruleId ? (
          <span>
            {t("admin.pipeline_service.rule_id")}: {run.ruleId}
          </span>
        ) : null}
      </div>

      {run.lastError ? (
        <p className="break-words rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
          {run.lastError}
        </p>
      ) : null}

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
        {run.stages.map((stage) => (
          <StageCard
            key={stage.stage}
            runId={run.id}
            stage={stage}
            retryingKey={retryingKey}
            onRetry={onRetry}
          />
        ))}
      </div>
    </AdminCard>
  );
}

export default function PipelineRuns() {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [statusFilter, setStatusFilter] = useState<
    PipelineRunStatus | undefined
  >(undefined);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);

  const runsQuery = useQuery(
    api.admin.integrations.listPipelineRuns.queryOptions(
      { page, pageSize, status: statusFilter },
      {
        refetchInterval: 5_000,
        refetchOnWindowFocus: false,
      },
    ),
  );

  const retryStage = useMutation(
    api.admin.integrations.retryPipelineStage.mutationOptions({
      onSuccess: (result) => {
        setRetryingKey(null);
        toast({
          description: t("admin.pipeline_service.retry_queued", {
            stage: result.stage,
            attempt: result.attempt,
          }),
        });
        void queryClient.invalidateQueries(
          api.admin.integrations.listPipelineRuns.pathFilter(),
        );
      },
      onError: (error) => {
        setRetryingKey(null);
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const onRetry = (runId: string, stage: number) => {
    setRetryingKey(`${runId}:${stage}`);
    retryStage.mutate({ runId, stage });
  };

  const selectStatusFilter = (nextStatus: PipelineRunStatus | undefined) => {
    setStatusFilter(nextStatus);
    setPage(1);
  };

  const data = runsQuery.data;
  const metrics = data?.metrics;

  return (
    <div className="flex flex-col gap-4">
      <AdminCard className="space-y-4">
        <div className="space-y-2">
          <h1 className="text-xl font-semibold">
            {t("admin.pipeline_service.title")}
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            {t("admin.pipeline_service.description")}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
          <MetricCard
            label={t("admin.pipeline_service.metrics_total")}
            value={metrics?.total ?? "—"}
          />
          <MetricCard
            label={t("admin.pipeline_service.metrics_running")}
            value={metrics?.running ?? "—"}
            tone="active"
          />
          <MetricCard
            label={t("admin.pipeline_service.metrics_completed")}
            value={metrics?.completed ?? "—"}
            tone="success"
          />
          <MetricCard
            label={t("admin.pipeline_service.metrics_failed")}
            value={metrics?.failed ?? "—"}
            tone="danger"
          />
          <MetricCard
            label={t("admin.pipeline_service.metrics_cancelled")}
            value={metrics?.cancelled ?? "—"}
          />
          <MetricCard
            label={t("admin.pipeline_service.metrics_average_duration")}
            value={metrics ? formatDuration(metrics.averageDurationMs) : "—"}
          />
          <MetricCard
            label={t("admin.pipeline_service.metrics_total_retries")}
            value={metrics?.totalRetries ?? "—"}
          />
        </div>
      </AdminCard>

      <AdminCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              {t("admin.pipeline_service.list_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.pipeline_service.list_description")}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={runsQuery.isFetching}
            onClick={() => void runsQuery.refetch()}
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${runsQuery.isFetching ? "animate-spin" : ""}`}
            />
            {t("admin.pipeline_service.refresh")}
          </Button>
        </div>

        <div
          role="group"
          className="flex flex-wrap items-center gap-1.5"
          aria-label={t("admin.pipeline_service.status_filter")}
        >
          {STATUS_FILTERS.map((filter) => {
            const active = statusFilter === filter.status;
            return (
              <Button
                key={filter.metricKey}
                variant={active ? "default" : "outline"}
                size="sm"
                aria-pressed={active}
                onClick={() => selectStatusFilter(filter.status)}
              >
                {t(filter.labelKey)}
                <span className="ml-1 text-xs tabular-nums opacity-80">
                  {metrics?.[filter.metricKey] ?? 0}
                </span>
              </Button>
            );
          })}
        </div>

        {!data ? (
          <p className="text-sm text-muted-foreground">…</p>
        ) : data.runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              statusFilter
                ? "admin.pipeline_service.empty_filtered"
                : "admin.pipeline_service.empty",
            )}
          </p>
        ) : (
          <>
            <div className="grid gap-3">
              {data.runs.map((run) => (
                <PipelineRunCard
                  key={run.id}
                  run={run}
                  retryingKey={retryingKey}
                  onRetry={onRetry}
                />
              ))}
            </div>
            {data.total > 0 ? (
              <AdminPagination
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                totalPages={data.totalPages}
                disabled={runsQuery.isFetching}
                onPageChange={setPage}
                onPageSizeChange={(nextPageSize) => {
                  setPageSize(nextPageSize);
                  setPage(1);
                }}
              />
            ) : null}
          </>
        )}
      </AdminCard>
    </div>
  );
}
