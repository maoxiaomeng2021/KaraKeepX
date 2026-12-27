"use client";

import { AdminCard } from "@/components/admin/AdminCard";
import {
  APP_BRANCH,
  APP_BRANCH_URL,
  APP_RELEASES_PAGE,
} from "@/lib/appRelease";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

function ReleaseInfo() {
  const currentRelease = useClientConfig().serverVersion ?? "NA";

  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="text-3xl font-semibold">{currentRelease}</span>
      <a
        href={APP_BRANCH_URL}
        target="_blank"
        className="text-sm text-blue-500"
        rel="noreferrer"
        title={`View ${APP_BRANCH} on GitHub`}
      >
        {APP_BRANCH}
      </a>
      <a
        href={APP_RELEASES_PAGE}
        target="_blank"
        className="text-sm text-blue-500"
        rel="noreferrer"
        title="View KaraKeepX releases"
      >
        Releases
      </a>
    </div>
  );
}

function StatsSkeleton() {
  return (
    <AdminCard>
      <div className="mb-4 h-7 w-32 animate-pulse rounded bg-gray-200 dark:bg-muted"></div>
      <div className="flex flex-col gap-4 sm:flex-row">
        {[1, 2, 3].map((i) => (
          <div key={i} className="rounded-md border bg-card p-4 sm:w-1/4">
            <div className="mb-2 h-4 w-24 animate-pulse rounded bg-gray-200 dark:bg-muted"></div>
            <div className="h-9 w-16 animate-pulse rounded bg-gray-200 dark:bg-muted"></div>
          </div>
        ))}
      </div>
    </AdminCard>
  );
}

export default function BasicStats() {
  const api = useTRPC();
  const { t } = useTranslation();
  const { data: serverStats } = useQuery(
    api.admin.stats.queryOptions(undefined, {
      refetchInterval: 5000,
    }),
  );

  if (!serverStats) {
    return <StatsSkeleton />;
  }

  return (
    <AdminCard>
      <div className="mb-4 text-xl font-medium">
        {t("admin.server_stats.server_stats")}
      </div>
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="rounded-md border bg-card p-4 sm:w-1/4">
          <div className="text-sm font-medium text-gray-400">
            {t("admin.server_stats.total_users")}
          </div>
          <div className="text-3xl font-semibold">{serverStats.numUsers}</div>
        </div>
        <div className="rounded-md border bg-card p-4 sm:w-1/4">
          <div className="text-sm font-medium text-gray-400">
            {t("admin.server_stats.total_bookmarks")}
          </div>
          <div className="text-3xl font-semibold">
            {serverStats.numBookmarks}
          </div>
        </div>
        <div className="rounded-md border bg-card p-4 sm:w-1/4">
          <div className="text-sm font-medium text-gray-400">
            {t("admin.server_stats.server_version")}
          </div>
          <ReleaseInfo />
        </div>
      </div>
    </AdminCard>
  );
}
