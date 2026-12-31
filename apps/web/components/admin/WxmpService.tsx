"use client";

import { useEffect, useState } from "react";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPagination } from "@/components/admin/AdminPagination";
import type { BadgeProps } from "@/components/ui/badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  RefreshCw,
  Server,
  Zap,
} from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";
import type { WxmpTask } from "@karakeep/shared/types/integrations";

const DEFAULT_WXMP_URL = "http://192.168.1.8:5200";
const DEFAULT_MINIO_ENDPOINT = "http://192.168.1.8:9000";
const DEFAULT_MINIO_BUCKET = "karakeep-staging";
const DEFAULT_BUGPK_BASE_URL = "https://api.bugpk.cn";
const DEFAULT_BUGPK_TIMEOUT_SECS = 30;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatDuration(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function taskDurationSeconds(task: WxmpTask): number | null {
  if (!task.createdAt) return null;
  const isActive = ["pending", "downloading", "paused"].includes(task.status);
  const end = isActive
    ? Math.floor(Date.now() / 1000)
    : (task.updatedAt ?? task.createdAt);
  return Math.max(0, end - task.createdAt);
}

function taskBadgeVariant(status: string): BadgeProps["variant"] {
  if (status === "failed" || status === "cancelled") {
    return "destructive";
  }
  if (status === "downloading") {
    return "default";
  }
  if (status === "completed" || status === "skipped") {
    return "secondary";
  }
  return "outline";
}

function TaskRow({ task }: { task: WxmpTask }) {
  const { t } = useTranslation();
  const updated = task.updatedAt
    ? new Date(task.updatedAt * 1000).toLocaleString()
    : null;
  const duration = taskDurationSeconds(task);

  return (
    <div className="rounded-lg border bg-background/50 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p
            className="line-clamp-2 break-words font-medium"
            title={task.title || task.fileName || task.id}
          >
            {task.title || task.fileName || task.id}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {task.author || "—"} · wxmp ID: {task.id}
          </p>
          {task.traceId || task.bookmarkId ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              {task.traceId ? (
                <code className="max-w-full select-all truncate rounded bg-muted px-1.5 py-0.5 font-mono">
                  {t("admin.wxmp_service.task_trace_id")}: {task.traceId}
                </code>
              ) : null}
              {task.bookmarkId ? (
                <code className="max-w-full select-all truncate rounded bg-muted px-1.5 py-0.5 font-mono">
                  {t("admin.wxmp_service.task_bookmark_id")}: {task.bookmarkId}
                </code>
              ) : null}
            </div>
          ) : null}
        </div>
        <Badge variant={taskBadgeVariant(task.status)}>
          {t(`admin.wxmp_service.status_${task.status}`, task.status)}
        </Badge>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Progress
          value={Math.min(100, Math.max(0, task.progress))}
          className="h-2 flex-1"
        />
        <span className="w-11 text-right text-xs tabular-nums">
          {Math.round(task.progress)}%
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {task.downloaded || task.total ? (
          <span>
            {task.downloaded || "0"} / {task.total || "?"}
          </span>
        ) : null}
        {task.speed ? <span>{task.speed}</span> : null}
        {duration !== null ? (
          <span>
            {t("admin.wxmp_service.task_duration")}: {formatDuration(duration)}
          </span>
        ) : null}
        {task.error ? (
          <span className="text-destructive">{task.error}</span>
        ) : null}
        {updated ? <span>{updated}</span> : null}
      </div>
    </div>
  );
}

export default function WxmpService() {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();

  const configQuery = useQuery(
    api.admin.integrations.getConfig.queryOptions(undefined, {
      staleTime: 30_000,
    }),
  );
  const config = configQuery.data;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const queueQuery = useQuery(
    api.admin.integrations.listWxmpTasks.queryOptions(
      { page, pageSize },
      {
        refetchInterval: 3_000,
        refetchOnWindowFocus: false,
      },
    ),
  );

  const [wxmp, setWxmp] = useState({
    baseUrl: DEFAULT_WXMP_URL,
    username: "admin",
    password: "",
  });
  const [minio, setMinio] = useState({
    endpoint: DEFAULT_MINIO_ENDPOINT,
    bucket: DEFAULT_MINIO_BUCKET,
    accessKey: "",
    secretKey: "",
  });
  const [bugpk, setBugpk] = useState({
    baseUrl: DEFAULT_BUGPK_BASE_URL,
    apiKey: "",
    enabled: true,
    timeoutSecs: String(DEFAULT_BUGPK_TIMEOUT_SECS),
  });
  const [wxmpTest, setWxmpTest] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [minioTest, setMinioTest] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [bugpkTest, setBugpkTest] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!config) {
      return;
    }
    setWxmp((current) => ({
      ...current,
      baseUrl: config.wxmp.baseUrl || DEFAULT_WXMP_URL,
      username: config.wxmp.username || "admin",
    }));
    setMinio((current) => ({
      ...current,
      endpoint: config.minio.endpoint || DEFAULT_MINIO_ENDPOINT,
      bucket: config.minio.bucket || DEFAULT_MINIO_BUCKET,
    }));
    setBugpk((current) => ({
      ...current,
      baseUrl: config.bugpk.baseUrl || DEFAULT_BUGPK_BASE_URL,
      enabled: config.bugpk.enabled,
      timeoutSecs: String(
        Math.max(1, Math.round(config.bugpk.timeoutMs / 1000)),
      ),
    }));
  }, [
    config?.wxmp.baseUrl,
    config?.wxmp.username,
    config?.minio.endpoint,
    config?.minio.bucket,
    config?.bugpk.baseUrl,
    config?.bugpk.enabled,
    config?.bugpk.timeoutMs,
  ]);

  const bugpkTimeoutMs = () => {
    const secs = Number(bugpk.timeoutSecs);
    return Number.isFinite(secs) && secs > 0
      ? Math.min(120_000, Math.max(1_000, Math.round(secs * 1000)))
      : DEFAULT_BUGPK_TIMEOUT_SECS * 1000;
  };

  const refreshConfig = () =>
    queryClient.invalidateQueries(
      api.admin.integrations.getConfig.pathFilter(),
    );

  const saveWxmp = useMutation(
    api.admin.integrations.saveWxmp.mutationOptions({
      onSuccess: () => {
        setWxmp((current) => ({ ...current, password: "" }));
        setWxmpTest(null);
        toast({ description: t("admin.wxmp_service.saved") });
        void refreshConfig();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const testWxmp = useMutation(
    api.admin.integrations.testWxmp.mutationOptions({
      onSuccess: (result) => {
        setWxmpTest({
          ok: result.ok,
          message: result.ok
            ? t("admin.wxmp_service.test_success")
            : `${t("admin.wxmp_service.test_failed")}: ${result.error}`,
        });
        toast({
          variant: result.ok ? undefined : "destructive",
          description: result.ok
            ? t("admin.wxmp_service.test_success")
            : result.error,
        });
      },
      onError: (error) => {
        setWxmpTest({
          ok: false,
          message: `${t("admin.wxmp_service.test_failed")}: ${errorMessage(error)}`,
        });
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const clearWxmp = useMutation(
    api.admin.integrations.clearWxmp.mutationOptions({
      onSuccess: () => {
        setWxmp({
          baseUrl: DEFAULT_WXMP_URL,
          username: "admin",
          password: "",
        });
        setWxmpTest(null);
        toast({ description: t("admin.wxmp_service.cleared") });
        void refreshConfig();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const saveBugpk = useMutation(
    api.admin.integrations.saveBugpk.mutationOptions({
      onSuccess: () => {
        setBugpk((current) => ({ ...current, apiKey: "" }));
        setBugpkTest(null);
        toast({ description: t("admin.wxmp_service.saved") });
        void refreshConfig();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const testBugpk = useMutation(
    api.admin.integrations.testBugpk.mutationOptions({
      onSuccess: (result) => {
        setBugpkTest({
          ok: result.ok,
          message: result.ok
            ? t("admin.wxmp_service.test_success")
            : `${t("admin.wxmp_service.test_failed")}: ${result.error}`,
        });
        toast({
          variant: result.ok ? undefined : "destructive",
          description: result.ok
            ? t("admin.wxmp_service.test_success")
            : result.error,
        });
      },
      onError: (error) => {
        setBugpkTest({
          ok: false,
          message: `${t("admin.wxmp_service.test_failed")}: ${errorMessage(error)}`,
        });
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const clearBugpk = useMutation(
    api.admin.integrations.clearBugpk.mutationOptions({
      onSuccess: () => {
        setBugpk({
          baseUrl: DEFAULT_BUGPK_BASE_URL,
          apiKey: "",
          enabled: true,
          timeoutSecs: String(DEFAULT_BUGPK_TIMEOUT_SECS),
        });
        setBugpkTest(null);
        toast({ description: t("admin.wxmp_service.cleared") });
        void refreshConfig();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const saveMinio = useMutation(
    api.admin.integrations.saveMinio.mutationOptions({
      onSuccess: () => {
        setMinio((current) => ({
          ...current,
          accessKey: "",
          secretKey: "",
        }));
        setMinioTest(null);
        toast({ description: t("admin.wxmp_service.saved") });
        void refreshConfig();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const testMinio = useMutation(
    api.admin.integrations.testMinio.mutationOptions({
      onSuccess: (result) => {
        setMinioTest({
          ok: result.ok,
          message: result.ok
            ? t("admin.wxmp_service.test_success")
            : `${t("admin.wxmp_service.test_failed")}: ${result.error}`,
        });
        toast({
          variant: result.ok ? undefined : "destructive",
          description: result.ok
            ? t("admin.wxmp_service.test_success")
            : result.error,
        });
      },
      onError: (error) => {
        setMinioTest({
          ok: false,
          message: `${t("admin.wxmp_service.test_failed")}: ${errorMessage(error)}`,
        });
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const createMinioBucket = useMutation(
    api.admin.integrations.createMinioBucket.mutationOptions({
      onSuccess: (result) => {
        const message = result.ok
          ? result.created
            ? t("admin.wxmp_service.bucket_created")
            : t("admin.wxmp_service.bucket_exists")
          : `${t("admin.wxmp_service.bucket_create_failed")}: ${result.error}`;
        setMinioTest({ ok: result.ok, message });
        toast({
          variant: result.ok ? undefined : "destructive",
          description: message,
        });
      },
      onError: (error) => {
        setMinioTest({
          ok: false,
          message: `${t("admin.wxmp_service.bucket_create_failed")}: ${errorMessage(error)}`,
        });
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const clearMinio = useMutation(
    api.admin.integrations.clearMinio.mutationOptions({
      onSuccess: () => {
        setMinio({
          endpoint: DEFAULT_MINIO_ENDPOINT,
          bucket: DEFAULT_MINIO_BUCKET,
          accessKey: "",
          secretKey: "",
        });
        setMinioTest(null);
        toast({ description: t("admin.wxmp_service.cleared") });
        void refreshConfig();
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description: errorMessage(error),
        });
      },
    }),
  );

  const queue = queueQuery.data;
  const tasks = queue?.tasks ?? [];
  const summary = queue?.summary;
  const summaryItems = summary
    ? [
        { label: t("admin.wxmp_service.summary_total"), value: summary.total },
        {
          label: t("admin.wxmp_service.summary_pending"),
          value: summary.pending,
        },
        {
          label: t("admin.wxmp_service.summary_downloading"),
          value: summary.downloading,
        },
        {
          label: t("admin.wxmp_service.summary_completed"),
          value: summary.completed,
        },
        {
          label: t("admin.wxmp_service.summary_failed"),
          value: summary.failed,
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <AdminCard className="space-y-2">
        <div className="flex items-center gap-2">
          <Server className="size-5 text-muted-foreground" />
          <h1 className="text-xl font-semibold">
            {t("admin.wxmp_service.title")}
          </h1>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("admin.wxmp_service.description")}
        </p>
      </AdminCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <AdminCard className="space-y-4">
          <div>
            <h2 className="font-semibold">
              {t("admin.wxmp_service.wxmp_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.wxmp_service.wxmp_description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={config?.wxmp.configured ? "secondary" : "outline"}>
              {config?.wxmp.configured
                ? t("admin.wxmp_service.configured")
                : t("admin.wxmp_service.not_configured")}
            </Badge>
            {wxmpTest ? (
              <Badge variant={wxmpTest.ok ? "default" : "destructive"}>
                {wxmpTest.ok ? (
                  <CheckCircle2 className="mr-1 size-3" />
                ) : (
                  <AlertCircle className="mr-1 size-3" />
                )}
                {wxmpTest.ok
                  ? t("admin.wxmp_service.connected")
                  : t("admin.wxmp_service.disconnected")}
              </Badge>
            ) : null}
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="wxmp-base-url">
                {t("admin.wxmp_service.base_url")}
              </Label>
              <Input
                id="wxmp-base-url"
                value={wxmp.baseUrl}
                onChange={(event) =>
                  setWxmp((current) => ({
                    ...current,
                    baseUrl: event.target.value,
                  }))
                }
                placeholder={DEFAULT_WXMP_URL}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wxmp-username">
                {t("admin.wxmp_service.username")}
              </Label>
              <Input
                id="wxmp-username"
                value={wxmp.username}
                onChange={(event) =>
                  setWxmp((current) => ({
                    ...current,
                    username: event.target.value,
                  }))
                }
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wxmp-password">
                {t("admin.wxmp_service.password")}
              </Label>
              <PasswordInput
                id="wxmp-password"
                value={wxmp.password}
                onChange={(event) =>
                  setWxmp((current) => ({
                    ...current,
                    password: event.target.value,
                  }))
                }
                placeholder={
                  config?.wxmp.hasPassword
                    ? t("admin.wxmp_service.password_placeholder_configured")
                    : t("admin.wxmp_service.password_placeholder")
                }
                autoComplete="new-password"
              />
            </div>
          </div>
          {wxmpTest?.message ? (
            <p
              className={
                wxmpTest.ok
                  ? "text-sm text-muted-foreground"
                  : "text-sm text-destructive"
              }
            >
              {wxmpTest.message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={saveWxmp.isPending || !wxmp.baseUrl || !wxmp.username}
              onClick={() =>
                saveWxmp.mutate({
                  baseUrl: wxmp.baseUrl,
                  username: wxmp.username,
                  password: wxmp.password || undefined,
                })
              }
            >
              {saveWxmp.isPending
                ? t("admin.wxmp_service.saving")
                : t("admin.wxmp_service.save")}
            </Button>
            <Button
              variant="outline"
              disabled={testWxmp.isPending}
              onClick={() =>
                testWxmp.mutate({
                  baseUrl: wxmp.baseUrl,
                  username: wxmp.username,
                  password: wxmp.password || undefined,
                })
              }
            >
              {t("admin.wxmp_service.test")}
            </Button>
            {config?.wxmp.configured ? (
              <Button
                variant="ghost"
                disabled={clearWxmp.isPending}
                onClick={() => clearWxmp.mutate()}
              >
                {t("admin.wxmp_service.clear")}
              </Button>
            ) : null}
          </div>
        </AdminCard>

        <AdminCard className="space-y-4">
          <div>
            <h2 className="flex items-center gap-2 font-semibold">
              <Zap className="size-4 text-muted-foreground" />
              {t("admin.wxmp_service.bugpk_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.wxmp_service.bugpk_description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={config?.bugpk.configured ? "secondary" : "outline"}>
              {config?.bugpk.configured
                ? t("admin.wxmp_service.configured")
                : t("admin.wxmp_service.not_configured")}
            </Badge>
            <Badge variant={bugpk.enabled ? "default" : "outline"}>
              {bugpk.enabled
                ? t("admin.wxmp_service.bugpk_enabled")
                : t("admin.wxmp_service.bugpk_disabled")}
            </Badge>
            {bugpkTest ? (
              <Badge variant={bugpkTest.ok ? "default" : "destructive"}>
                {bugpkTest.ok ? (
                  <CheckCircle2 className="mr-1 size-3" />
                ) : (
                  <AlertCircle className="mr-1 size-3" />
                )}
                {bugpkTest.ok
                  ? t("admin.wxmp_service.connected")
                  : t("admin.wxmp_service.disconnected")}
              </Badge>
            ) : null}
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bugpk-base-url">
                {t("admin.wxmp_service.bugpk_base_url")}
              </Label>
              <Input
                id="bugpk-base-url"
                value={bugpk.baseUrl}
                onChange={(event) =>
                  setBugpk((current) => ({
                    ...current,
                    baseUrl: event.target.value,
                  }))
                }
                placeholder={DEFAULT_BUGPK_BASE_URL}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bugpk-api-key">
                {t("admin.wxmp_service.bugpk_api_key")}
              </Label>
              <PasswordInput
                id="bugpk-api-key"
                value={bugpk.apiKey}
                onChange={(event) =>
                  setBugpk((current) => ({
                    ...current,
                    apiKey: event.target.value,
                  }))
                }
                placeholder={
                  config?.bugpk.hasApiKey
                    ? t(
                        "admin.wxmp_service.bugpk_api_key_placeholder_configured",
                        { hint: config.bugpk.apiKeyHint },
                      )
                    : t("admin.wxmp_service.bugpk_api_key_placeholder")
                }
                autoComplete="new-password"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bugpk-timeout">
                {t("admin.wxmp_service.bugpk_timeout")}
              </Label>
              <Input
                id="bugpk-timeout"
                type="number"
                min={1}
                max={120}
                step={1}
                value={bugpk.timeoutSecs}
                onChange={(event) =>
                  setBugpk((current) => ({
                    ...current,
                    timeoutSecs: event.target.value,
                  }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {t("admin.wxmp_service.bugpk_timeout_hint")}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label htmlFor="bugpk-enabled">
                  {t("admin.wxmp_service.bugpk_enable_label")}
                </Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("admin.wxmp_service.bugpk_enable_hint")}
                </p>
              </div>
              <Switch
                id="bugpk-enabled"
                checked={bugpk.enabled}
                onCheckedChange={(checked) =>
                  setBugpk((current) => ({ ...current, enabled: checked }))
                }
              />
            </div>
          </div>
          {bugpkTest?.message ? (
            <p
              className={
                bugpkTest.ok
                  ? "text-sm text-muted-foreground"
                  : "text-sm text-destructive"
              }
            >
              {bugpkTest.message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={saveBugpk.isPending || !bugpk.baseUrl}
              onClick={() =>
                saveBugpk.mutate({
                  baseUrl: bugpk.baseUrl,
                  apiKey: bugpk.apiKey || undefined,
                  enabled: bugpk.enabled,
                  timeoutMs: bugpkTimeoutMs(),
                })
              }
            >
              {saveBugpk.isPending
                ? t("admin.wxmp_service.saving")
                : t("admin.wxmp_service.save")}
            </Button>
            <Button
              variant="outline"
              disabled={testBugpk.isPending}
              onClick={() =>
                testBugpk.mutate({
                  baseUrl: bugpk.baseUrl,
                  apiKey: bugpk.apiKey || undefined,
                  timeoutMs: bugpkTimeoutMs(),
                })
              }
            >
              {t("admin.wxmp_service.bugpk_test")}
            </Button>
            {config?.bugpk.configured ? (
              <Button
                variant="ghost"
                disabled={clearBugpk.isPending}
                onClick={() => clearBugpk.mutate()}
              >
                {t("admin.wxmp_service.clear")}
              </Button>
            ) : null}
          </div>
        </AdminCard>

        <AdminCard className="space-y-4">
          <div>
            <h2 className="flex items-center gap-2 font-semibold">
              <Database className="size-4 text-muted-foreground" />
              {t("admin.wxmp_service.minio_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.wxmp_service.minio_description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={config?.minio.configured ? "secondary" : "outline"}>
              {config?.minio.configured
                ? t("admin.wxmp_service.configured")
                : t("admin.wxmp_service.not_configured")}
            </Badge>
            {minioTest ? (
              <Badge variant={minioTest.ok ? "default" : "destructive"}>
                {minioTest.ok ? (
                  <CheckCircle2 className="mr-1 size-3" />
                ) : (
                  <AlertCircle className="mr-1 size-3" />
                )}
                {minioTest.ok
                  ? t("admin.wxmp_service.connected")
                  : t("admin.wxmp_service.disconnected")}
              </Badge>
            ) : null}
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="minio-endpoint">
                {t("admin.wxmp_service.endpoint")}
              </Label>
              <Input
                id="minio-endpoint"
                value={minio.endpoint}
                onChange={(event) =>
                  setMinio((current) => ({
                    ...current,
                    endpoint: event.target.value,
                  }))
                }
                placeholder={DEFAULT_MINIO_ENDPOINT}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="minio-bucket">
                {t("admin.wxmp_service.bucket")}
              </Label>
              <Input
                id="minio-bucket"
                value={minio.bucket}
                onChange={(event) =>
                  setMinio((current) => ({
                    ...current,
                    bucket: event.target.value,
                  }))
                }
                placeholder={DEFAULT_MINIO_BUCKET}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="minio-access-key">
                {t("admin.wxmp_service.access_key")}
              </Label>
              <Input
                id="minio-access-key"
                value={minio.accessKey}
                onChange={(event) =>
                  setMinio((current) => ({
                    ...current,
                    accessKey: event.target.value,
                  }))
                }
                placeholder={
                  config?.minio.configured
                    ? t(
                        "admin.wxmp_service.access_key_placeholder_configured",
                        {
                          hint: config.minio.accessKeyHint,
                        },
                      )
                    : t("admin.wxmp_service.access_key_placeholder")
                }
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="minio-secret-key">
                {t("admin.wxmp_service.secret_key")}
              </Label>
              <PasswordInput
                id="minio-secret-key"
                value={minio.secretKey}
                onChange={(event) =>
                  setMinio((current) => ({
                    ...current,
                    secretKey: event.target.value,
                  }))
                }
                placeholder={
                  config?.minio.hasSecretKey
                    ? t("admin.wxmp_service.secret_key_placeholder_configured")
                    : t("admin.wxmp_service.secret_key_placeholder")
                }
                autoComplete="new-password"
              />
            </div>
          </div>
          {minioTest?.message ? (
            <p
              className={
                minioTest.ok
                  ? "text-sm text-muted-foreground"
                  : "text-sm text-destructive"
              }
            >
              {minioTest.message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={saveMinio.isPending || !minio.endpoint || !minio.bucket}
              onClick={() =>
                saveMinio.mutate({
                  endpoint: minio.endpoint,
                  bucket: minio.bucket,
                  accessKey: minio.accessKey || undefined,
                  secretKey: minio.secretKey || undefined,
                })
              }
            >
              {saveMinio.isPending
                ? t("admin.wxmp_service.saving")
                : t("admin.wxmp_service.save")}
            </Button>
            <Button
              variant="outline"
              disabled={testMinio.isPending}
              onClick={() =>
                testMinio.mutate({
                  endpoint: minio.endpoint,
                  bucket: minio.bucket,
                  accessKey: minio.accessKey || undefined,
                  secretKey: minio.secretKey || undefined,
                })
              }
            >
              {t("admin.wxmp_service.test_minio")}
            </Button>
            <Button
              variant="outline"
              disabled={createMinioBucket.isPending}
              onClick={() =>
                createMinioBucket.mutate({
                  endpoint: minio.endpoint,
                  bucket: minio.bucket,
                  accessKey: minio.accessKey || undefined,
                  secretKey: minio.secretKey || undefined,
                })
              }
            >
              {t("admin.wxmp_service.create_bucket")}
            </Button>
            {config?.minio.configured ? (
              <Button
                variant="ghost"
                disabled={clearMinio.isPending}
                onClick={() => clearMinio.mutate()}
              >
                {t("admin.wxmp_service.clear")}
              </Button>
            ) : null}
          </div>
        </AdminCard>
      </div>

      <AdminCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              {t("admin.wxmp_service.progress_title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("admin.wxmp_service.progress_description")}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={queueQuery.isFetching}
            onClick={() => void queueQuery.refetch()}
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${queueQuery.isFetching ? "animate-spin" : ""}`}
            />
            {t("admin.wxmp_service.refresh")}
          </Button>
        </div>

        {!queue ? (
          <p className="text-sm text-muted-foreground">…</p>
        ) : !queue.configured ? (
          <p className="text-sm text-muted-foreground">
            {t("admin.wxmp_service.not_configured_hint")}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={queue.connected ? "default" : "destructive"}>
                {queue.connected
                  ? t("admin.wxmp_service.connected")
                  : t("admin.wxmp_service.disconnected")}
              </Badge>
              {summaryItems.map((item) => (
                <Badge key={item.label} variant="outline">
                  {item.label}: {item.value}
                </Badge>
              ))}
            </div>
            {queue.error ? (
              <p className="text-sm text-destructive">{queue.error}</p>
            ) : null}
            {tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("admin.wxmp_service.no_tasks")}
              </p>
            ) : (
              <div className="grid gap-2">
                {tasks.map((task) => (
                  <TaskRow key={task.id} task={task} />
                ))}
              </div>
            )}
            {queue.total > 0 ? (
              <AdminPagination
                page={queue.page}
                pageSize={queue.pageSize}
                total={queue.total}
                totalPages={queue.totalPages}
                disabled={queueQuery.isFetching}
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
