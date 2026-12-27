export const APP_UPDATE_REPO = "maoxiaomeng2021/KaraKeepX";
export const APP_UPDATE_RELEASES_PAGE = `https://github.com/${APP_UPDATE_REPO}/releases`;
export const APP_UPDATE_RELEASES_API = `https://api.github.com/repos/${APP_UPDATE_REPO}/releases?per_page=30`;
export const ANDROID_APK_MIME = "application/vnd.android.package-archive";

export interface AppReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

export interface AppRelease {
  tag_name: string;
  name?: string | null;
  body?: string | null;
  html_url?: string | null;
  published_at?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  assets?: AppReleaseAsset[];
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  releaseUrl: string;
  releaseNotes: string | null;
  publishedAt: string | null;
  downloadUrl: string;
  downloadSize: number | null;
}

export type AppUpdateCheckResult =
  | {
      status: "update_available";
      update: AppUpdateInfo;
    }
  | {
      status: "up_to_date";
      currentVersion: string;
      latestVersion: string | null;
      releaseUrl: string;
    };

/** Parses tags such as `mobile/v1.17.0` or `mobile/1.17.0` into `1.17.0`. */
export function parseMobileReleaseVersion(tagName: string): string | null {
  const match = /^mobile\/v?(\d+(?:\.\d+){0,2})(?:[-+].*)?$/i.exec(
    tagName.trim(),
  );
  return match ? match[1]! : null;
}

export function compareAppVersions(a: string, b: string): number {
  const parse = (version: string) =>
    version
      .trim()
      .replace(/^v/i, "")
      .split(/[-+]/)[0]!
      .split(".")
      .map((part) => {
        const value = Number.parseInt(part, 10);
        return Number.isFinite(value) ? value : 0;
      });

  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) {
      return diff > 0 ? 1 : -1;
    }
  }
  return 0;
}

export function findAndroidApkAsset(
  release: AppRelease,
): AppReleaseAsset | null {
  const assets = release.assets ?? [];
  return (
    assets.find((asset) => asset.name.toLowerCase() === "karakeep.apk") ??
    assets.find((asset) => asset.name.toLowerCase().endsWith(".apk")) ??
    null
  );
}

export function selectLatestAppUpdate(
  releases: AppRelease[],
  currentVersion: string,
): AppUpdateCheckResult {
  const candidates = releases
    .filter((release) => !release.draft && !release.prerelease)
    .map((release) => ({
      release,
      version: parseMobileReleaseVersion(release.tag_name),
      asset: findAndroidApkAsset(release),
    }))
    .filter(
      (
        candidate,
      ): candidate is {
        release: AppRelease;
        version: string;
        asset: AppReleaseAsset;
      } => candidate.version !== null && candidate.asset !== null,
    )
    .sort((left, right) => compareAppVersions(right.version, left.version));

  const latest = candidates[0];
  if (!latest) {
    return {
      status: "up_to_date",
      currentVersion,
      latestVersion: null,
      releaseUrl: APP_UPDATE_RELEASES_PAGE,
    };
  }

  if (compareAppVersions(latest.version, currentVersion) <= 0) {
    return {
      status: "up_to_date",
      currentVersion,
      latestVersion: latest.version,
      releaseUrl: latest.release.html_url ?? APP_UPDATE_RELEASES_PAGE,
    };
  }

  return {
    status: "update_available",
    update: {
      currentVersion,
      latestVersion: latest.version,
      tagName: latest.release.tag_name,
      releaseUrl: latest.release.html_url ?? APP_UPDATE_RELEASES_PAGE,
      releaseNotes: latest.release.body?.trim() || null,
      publishedAt: latest.release.published_at ?? null,
      downloadUrl: latest.asset.browser_download_url,
      downloadSize: latest.asset.size ?? null,
    },
  };
}

export async function fetchLatestAppUpdate(
  currentVersion: string,
  signal?: AbortSignal,
): Promise<AppUpdateCheckResult> {
  const response = await fetch(APP_UPDATE_RELEASES_API, {
    headers: {
      Accept: "application/vnd.github+json",
    },
    signal,
  });
  if (!response.ok) {
    throw new Error(`GitHub release request failed: HTTP ${response.status}`);
  }
  const releases = (await response.json()) as unknown;
  if (!Array.isArray(releases)) {
    throw new Error("Invalid GitHub release response");
  }
  return selectLatestAppUpdate(releases as AppRelease[], currentVersion);
}
