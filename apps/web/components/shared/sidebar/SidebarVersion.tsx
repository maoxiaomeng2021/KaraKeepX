"use client";

import Link from "next/link";
import { APP_BRANCH, APP_BRANCH_URL } from "@/lib/appRelease";

interface SidebarVersionProps {
  // The actual version of the server
  serverVersion?: string;
  // Kept for call-site compatibility; KaraKeepX links to its own branch/releases.
  changeLogVersion?: string;
}

function normalizeVersion(version?: string) {
  if (!version) {
    return "unknown";
  }
  return version.replace(/^v/i, "");
}

export default function SidebarVersion({ serverVersion }: SidebarVersionProps) {
  const versionLabel = `KaraKeepX v${normalizeVersion(serverVersion)}`;

  return (
    <div className="mt-auto border-t pt-2">
      <Link
        href={APP_BRANCH_URL}
        target="_blank"
        rel="noopener noreferrer"
        title={`${versionLabel} · ${APP_BRANCH}`}
        className="flex flex-col rounded-sm text-sm text-muted-foreground transition hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span>{versionLabel}</span>
        <span className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground/70">
          {APP_BRANCH}
        </span>
      </Link>
    </div>
  );
}
