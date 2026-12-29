"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPagination } from "@/components/admin/AdminPagination";
import type { BadgeProps } from "@/components/ui/badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, RefreshCw, Video } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";
import type {
  VideoCaptionerStatus,
  VideoCaptionerTaskSummary,
} from "@karakeep/shared/types/integrations";

const DEFAULT_VIDEOCAPTIONER_URL = "http://192.168.1.10:5055";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border bg-background/50 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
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

function formatTaskTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function taskBadgeVariant(state: string): BadgeProps["variant"] {
  if (state === "failed" || state === "cancelled") return "destructive";
  if (state === "completed") return "secondary";
  if (state === "running" || state === "processing") return "default";
  return "outline";
}

function ClampableText({
  text,
  lines,
  className,
}: {
  text: string;
  lines: 2 | 3;
  className?: string;
}) {
  const { t } = useTranslation();
  const textId = useId();
  const textRef = useRef<HTMLParagraphElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);

  useEffect(() => {
    if (isExpanded) {
      return;
    }
    const element = textRef.current;
    if (!element) {
      return;
    }

    const updateOverflow = () =>
      setCanExpand(element.scrollHeight > element.clientHeight + 1);
    updateOverflow();

    const observer = new ResizeObserver(updateOverflow);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isExpanded, text]);

  return (
    <div className={cn("min-w-0", className)}>
      <p
        id={textId}
        ref={textRef}
        className={cn(
          "whitespace-pre-wrap [overflow-wrap:anywhere]",
          !isExpanded && (lines === 2 ? "line-clamp-2" : "line-clamp-3"),
          isExpanded && "max-h-64 overflow-y-auto pe-1",
        )}
      >
        {text}
      </p>
      {(canExpand || isExpanded) && (
        <Button
          type="button"
          variant="link"
          size="none"
          className="mt-1 h-auto p-0 text-xs font-medium"
          aria-controls={textId}
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((expanded) => !expanded)}
        >
          {isExpanded ? t("actions.collapse") : t("actions.expand")}
        </Button>
      )}
    </div>
  );
}

function CaptionerTaskRow({ task }: { task: VideoCaptionerTaskSummary }) {
  const { t } = useTranslation();
  const artifacts = [
    {
      label: t("admin.video_captioner_service.task_asset_video"),
      show: task.hasVideo,
    },
    {
      label: t("admin.video_captioner_service.task_asset_audio"),
      show: task.hasAudio,
    },
    {
      label: t("admin.video_captioner_service.task_asset_subtitle"),
      show:
        task.hasRawSubtitle ||
        task.hasTranslatedSubtitle ||
        task.hasAssSubtitle,
    },
    {
      label: t("admin.video_captioner_service.task_asset_summary"),
      show: task.hasSummary,
    },
  ].filter((artifact) => artifact.show);
  const createdAt = formatTaskTime(task.createdAt);
  const completedAt = formatTaskTime(task.completedAt);

  return (
    <div className="min-w-0 rounded-lg border bg-background/50 p-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-medium">RPC #{task.taskId}</span>
          {task.sourceType ? (
            <Badge variant="outline" className="min-w-0 truncate">
              {task.sourceType}
            </Badge>
          ) : null}
        </div>
        <Badge
          variant={taskBadgeVariant(task.state)}
          className="shrink-0 whitespace-nowrap"
        >
          {t(
            `admin.video_captioner_service.task_state_${task.state}`,
            task.state,
          )}
        </Badge>
      </div>
      {task.traceId || task.bookmarkId ? (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          {task.traceId ? (
            <code className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono">
              {t("admin.video_captioner_service.task_trace_id")}: {task.traceId}
            </code>
          ) : null}
          {task.bookmarkId ? (
            <code className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono">
              {t("admin.video_captioner_service.task_bookmark_id")}:{" "}
              {task.bookmarkId}
            </code>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex items-center gap-3">
        <Progress value={task.progress} className="h-2 flex-1" />
        <span className="w-11 text-right text-xs tabular-nums">
          {task.progress}%
        </span>
      </div>

      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          {t("admin.video_captioner_service.task_duration")}:{" "}
          {formatDuration(task.durationMs)}
        </span>
        {task.message ? (
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {task.message}
          </span>
        ) : null}
        {createdAt ? <span>{createdAt}</span> : null}
        {completedAt ? <span>→ {completedAt}</span> : null}
      </div>

      {task.error ? (
        <div className="mt-2 flex min-w-0 items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <ClampableText
            text={task.error}
            lines={3}
            className="min-w-0 flex-1 text-xs text-destructive"
          />
        </div>
      ) : null}
      {task.summaryError ? (
        <div className="mt-2 min-w-0 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <AlertCircle className="size-3.5 shrink-0" />
            <span>{t("admin.video_captioner_service.task_summary_error")}</span>
          </div>
          <ClampableText
            text={task.summaryError}
            lines={3}
            className="mt-1 text-xs text-destructive"
          />
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {artifacts.length > 0 ? (
          artifacts.map((artifact) => (
            <Badge key={artifact.label} variant="secondary">
              {artifact.label}
            </Badge>
          ))
        ) : (
          <span className="text-xs text-muted-foreground">
            {t("admin.video_captioner_service.task_no_artifacts")}
          </span>
        )}
        {task.asrEmpty ? (
          <Badge variant="outline">
            {t("admin.video_captioner_service.task_asr_empty")}
          </Badge>
        ) : null}
      </div>

      {task.summaryPreview ? (
        <div className="mt-3 min-w-0 rounded-md bg-muted/50 px-3 py-2">
          <p className="text-[11px] font-medium text-muted-foreground">
            {t("admin.video_captioner_service.task_summary_preview")}
          </p>
          <ClampableText
            text={task.summaryPreview}
            lines={2}
            className="mt-1 text-xs text-foreground/80"
          />
        </div>
      ) : null}
    </div>
  );
}

export default function VideoCaptionerService() {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();

  const configQuery = useQuery(
    api.admin.integrations.getConfig.queryOptions(undefined, {
      staleTime: 30_000,
    }),
  );
  const statusQuery = useQuery(
    api.admin.integrations.getVideoCaptionerStatus.queryOptions(undefined, {
      refetchInterval: 10_000,
      refetchOnWindowFocus: false,
    }),
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const tasksQuery = useQuery(
    api.admin.integrations.listVideoCaptionerTasks.queryOptions(
      { page, pageSize },
      {
        refetchInterval: 10_000,
        refetchOnWindowFocus: false,
      },
    ),
  );

  const configuredUrl = configQuery.data?.videocaptioner.baseUrl ?? "";
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<VideoCaptionerStatus | null>(
    null,
  );
  const baseUrl = editedUrl ?? (configuredUrl || DEFAULT_VIDEOCAPTIONER_URL);
  const status = testStatus ?? statusQuery.data;
  const isConfigured =
    configQuery.data?.videocaptioner.configured || status?.configured || false;

  const refreshQueries = () =>
    Promise.all([
      queryClient.invalidateQueries(
        api.admin.integrations.getConfig.pathFilter(),
      ),
      queryClient.invalidateQueries(
        api.admin.integrations.getVideoCaptionerStatus.pathFilter(),
      ),
      queryClient.invalidateQueries(
        api.admin.integrations.listVideoCaptionerTasks.pathFilter(),
      ),
    ]);

  const saveConfig = useMutation(
    api.admin.integrations.saveVideoCaptioner.mutationOptions({
      onSuccess: () => {
        setEditedUrl(null);
        setTestStatus(null);
        toast({ description: t("admin.video_captioner_service.saved") });
        void refreshQueries();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const testConnection = useMutation(
    api.admin.integrations.testVideoCaptioner.mutationOptions({
      onSuccess: (result) => {
        setTestStatus(result);
        if (result.online) {
          toast({
            description: t("admin.video_captioner_service.test_success"),
          });
        } else {
          toast({
            variant: "destructive",
            description:
              result.error ?? t("admin.video_captioner_service.test_failed"),
          });
        }
      },
      onError: (error) => {
        setTestStatus({
          configured: false,
          online: false,
          baseUrl,
          latencyMs: null,
          workerStatus: null,
          queueLength: null,
          stats: null,
          error: errorMessage(error),
        });
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const clearConfig = useMutation(
    api.admin.integrations.clearVideoCaptioner.mutationOptions({
      onSuccess: () => {
        setEditedUrl("");
        setTestStatus(null);
        toast({ description: t("admin.video_captioner_service.cleared") });
        void refreshQueries();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const stats = status?.stats;
  const statItems = stats
    ? [
        { key: "total", label: t("admin.video_captioner_service.stats_total") },
        {
          key: "queued",
          label: t("admin.video_captioner_service.stats_queued"),
        },
        {
          key: "running",
          label: t("admin.video_captioner_service.stats_running"),
        },
        {
          key: "completed",
          label: t("admin.video_captioner_service.stats_completed"),
        },
        {
          key: "failed",
          label: t("admin.video_captioner_service.stats_failed"),
        },
        {
          key: "cancelled",
          label: t("admin.video_captioner_service.stats_cancelled"),
        },
      ].filter((item) => typeof stats[item.key] === "number")
    : [];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AdminCard className="space-y-2">
        <div className="flex items-center gap-2">
          <Video className="size-5 text-muted-foreground" />
          <h1 className="text-xl font-semibold">
            {t("admin.video_captioner_service.title")}
          </h1>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("admin.video_captioner_service.description")}
        </p>
      </AdminCard>

      <AdminCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              {t("admin.video_captioner_service.service_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.video_captioner_service.service_description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={isConfigured ? "secondary" : "outline"}>
              {isConfigured
                ? t("admin.video_captioner_service.configured")
                : t("admin.video_captioner_service.not_configured")}
            </Badge>
            {status?.online ? (
              <Badge variant="default">
                <CheckCircle2 className="mr-1 size-3" />
                {t("admin.video_captioner_service.online")}
              </Badge>
            ) : status && status.configured ? (
              <Badge variant="destructive">
                <AlertCircle className="mr-1 size-3" />
                {t("admin.video_captioner_service.offline")}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="videocaptioner-base-url">
            {t("admin.video_captioner_service.base_url")}
          </Label>
          <Input
            id="videocaptioner-base-url"
            value={baseUrl}
            onChange={(event) => {
              setEditedUrl(event.target.value);
              setTestStatus(null);
            }}
            placeholder={DEFAULT_VIDEOCAPTIONER_URL}
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            {t("admin.video_captioner_service.check_hint")}
          </p>
        </div>

        {status?.configured ? (
          <div className="grid gap-3 border-t pt-4 text-sm sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">
                {t("admin.video_captioner_service.worker_status")}
              </p>
              <p className="mt-1 font-medium">
                {status.workerStatus
                  ? t(
                      `admin.video_captioner_service.worker_${status.workerStatus}`,
                      status.workerStatus,
                    )
                  : "—"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                {t("admin.video_captioner_service.queue_length")}
              </p>
              <p className="mt-1 font-medium tabular-nums">
                {status.queueLength ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                {t("admin.video_captioner_service.latency")}
              </p>
              <p className="mt-1 font-medium tabular-nums">
                {status.latencyMs !== null ? `${status.latencyMs} ms` : "—"}
              </p>
            </div>
          </div>
        ) : null}

        {status?.error ? (
          <ClampableText
            text={status.error}
            lines={2}
            className={
              status.online
                ? "text-sm text-muted-foreground"
                : "text-sm text-destructive"
            }
          />
        ) : null}

        {statItems.length > 0 ? (
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm font-medium">
              {t("admin.video_captioner_service.stats_title")}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {statItems.map((item) => (
                <StatCard
                  key={item.key}
                  label={item.label}
                  value={stats?.[item.key] ?? 0}
                />
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button
            disabled={saveConfig.isPending || !baseUrl.trim()}
            onClick={() =>
              saveConfig.mutate({
                baseUrl: baseUrl.trim(),
              })
            }
          >
            {saveConfig.isPending
              ? t("admin.video_captioner_service.saving")
              : t("admin.video_captioner_service.save")}
          </Button>
          <Button
            variant="outline"
            disabled={testConnection.isPending || !baseUrl.trim()}
            onClick={() =>
              testConnection.mutate({
                baseUrl: baseUrl.trim() || undefined,
              })
            }
          >
            {t("admin.video_captioner_service.test")}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("admin.video_captioner_service.refresh")}
            disabled={statusQuery.isFetching}
            onClick={() => {
              setTestStatus(null);
              void Promise.all([statusQuery.refetch(), tasksQuery.refetch()]);
            }}
          >
            <RefreshCw
              className={
                statusQuery.isFetching ? "size-4 animate-spin" : "size-4"
              }
            />
          </Button>
          {isConfigured ? (
            <Button
              variant="ghost"
              disabled={clearConfig.isPending}
              onClick={() => clearConfig.mutate()}
            >
              {t("admin.video_captioner_service.clear")}
            </Button>
          ) : null}
        </div>
      </AdminCard>

      <AdminCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              {t("admin.video_captioner_service.task_list_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.video_captioner_service.task_list_description")}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={tasksQuery.isFetching}
            onClick={() => void tasksQuery.refetch()}
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${tasksQuery.isFetching ? "animate-spin" : ""}`}
            />
            {t("admin.video_captioner_service.task_refresh")}
          </Button>
        </div>

        {!tasksQuery.data ? (
          <p className="text-sm text-muted-foreground">…</p>
        ) : !tasksQuery.data.configured ? (
          <p className="text-sm text-muted-foreground">
            {t("admin.video_captioner_service.task_not_configured_hint")}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={tasksQuery.data.connected ? "default" : "destructive"}
              >
                {tasksQuery.data.connected
                  ? t("admin.video_captioner_service.connected")
                  : t("admin.video_captioner_service.disconnected")}
              </Badge>
              {tasksQuery.data.queueLength !== null ? (
                <Badge variant="outline">
                  {t("admin.video_captioner_service.queue_length")}:{" "}
                  {tasksQuery.data.queueLength}
                </Badge>
              ) : null}
              {tasksQuery.data.processingCount !== null ? (
                <Badge variant="outline">
                  {t("admin.video_captioner_service.task_processing_count")}:{" "}
                  {tasksQuery.data.processingCount}
                </Badge>
              ) : null}
            </div>
            {tasksQuery.data.error ? (
              <ClampableText
                text={tasksQuery.data.error}
                lines={2}
                className="text-sm text-destructive"
              />
            ) : null}
            {tasksQuery.data.tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("admin.video_captioner_service.task_no_tasks")}
              </p>
            ) : (
              <div className="grid gap-2">
                {tasksQuery.data.tasks.map((task) => (
                  <CaptionerTaskRow key={task.taskId} task={task} />
                ))}
              </div>
            )}
            {tasksQuery.data.total > 0 ? (
              <AdminPagination
                page={tasksQuery.data.page}
                pageSize={tasksQuery.data.pageSize}
                total={tasksQuery.data.total}
                totalPages={tasksQuery.data.totalPages}
                disabled={tasksQuery.isFetching}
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
