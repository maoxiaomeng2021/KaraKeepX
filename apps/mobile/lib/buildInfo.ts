export interface AppBuildInfo {
  version: string;
  versionCode: string | null;
  buildNumber: string | null;
  commitSha: string | null;
  commitShortSha: string | null;
  builtAt: string | null;
  releaseTag: string | null;
}

interface ExpoConfigLike {
  version?: string | null;
  android?: { versionCode?: number | null } | null;
  ios?: { buildNumber?: string | null } | null;
  extra?: unknown;
}

function stringValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

/**
 * Reads the build metadata baked into app.config.js by Expo prebuild. It is
 * independent of the display version so builds with the same 1.17.0 version
 * can still be told apart by commit and build time.
 */
export function parseAppBuildInfo(
  config: ExpoConfigLike | null | undefined,
): AppBuildInfo {
  const extra =
    config?.extra && typeof config.extra === "object"
      ? (config.extra as { buildInfo?: Record<string, unknown> })
      : undefined;
  const raw = extra?.buildInfo;

  const version =
    stringValue(raw?.version) ?? stringValue(config?.version) ?? "0.0.0";
  const versionCode =
    stringValue(raw?.versionCode) ??
    (config?.android?.versionCode != null
      ? String(config.android.versionCode)
      : null) ??
    stringValue(config?.ios?.buildNumber);
  const commitSha = stringValue(raw?.commitSha);

  return {
    version,
    versionCode,
    buildNumber: stringValue(raw?.buildNumber),
    commitSha,
    commitShortSha:
      stringValue(raw?.commitShortSha) ??
      (commitSha ? commitSha.slice(0, 7) : null),
    builtAt: stringValue(raw?.builtAt),
    releaseTag: stringValue(raw?.releaseTag),
  };
}

export function formatBuildLabel(info: AppBuildInfo): string {
  return info.commitShortSha
    ? `v${info.version} · ${info.commitShortSha}`
    : `v${info.version}`;
}

export function formatBuiltAt(iso: string | null): string | null {
  if (!iso) {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return match ? `${match[1]} ${match[2]} UTC` : iso;
}
