import { describe, expect, it } from "vitest";

import {
  compareAppVersions,
  findAndroidApkAsset,
  parseMobileReleaseVersion,
  selectLatestAppUpdate,
} from "./appUpdate";
import type { AppRelease } from "./appUpdate";

function release(tag: string, overrides: Partial<AppRelease> = {}): AppRelease {
  return {
    tag_name: tag,
    name: tag,
    html_url: `https://github.com/example/releases/${tag}`,
    body: "notes",
    published_at: "2026-12-27T00:00:00Z",
    draft: false,
    prerelease: false,
    assets: [
      {
        name: "karakeep.apk",
        browser_download_url: `https://github.com/example/${tag}/karakeep.apk`,
        size: 100,
      },
    ],
    ...overrides,
  };
}

describe("parseMobileReleaseVersion", () => {
  it("accepts mobile release tags with or without a v prefix", () => {
    expect(parseMobileReleaseVersion("mobile/v1.17.0")).toBe("1.17.0");
    expect(parseMobileReleaseVersion("mobile/1.17.1")).toBe("1.17.1");
    expect(parseMobileReleaseVersion(" mobile/v2.0 ")).toBe("2.0");
  });

  it("rejects non-mobile tags", () => {
    expect(parseMobileReleaseVersion("v1.17.0")).toBeNull();
    expect(parseMobileReleaseVersion("mobile/v1.17.0-beta")).toBe("1.17.0");
    expect(parseMobileReleaseVersion("desktop/v1.0.0")).toBeNull();
  });
});

describe("compareAppVersions", () => {
  it("compares semantic versions numerically", () => {
    expect(compareAppVersions("1.17.0", "1.16.9")).toBe(1);
    expect(compareAppVersions("1.9.0", "1.10.0")).toBe(-1);
    expect(compareAppVersions("v1.17", "1.17.0")).toBe(0);
  });
});

describe("findAndroidApkAsset", () => {
  it("prefers karakeep.apk and falls back to any apk", () => {
    expect(
      findAndroidApkAsset(
        release("mobile/v1.17.0", {
          assets: [
            { name: "karakeep-macos.dmg", browser_download_url: "dmg" },
            { name: "app-release.apk", browser_download_url: "apk" },
            { name: "karakeep.apk", browser_download_url: "preferred" },
          ],
        }),
      )?.browser_download_url,
    ).toBe("preferred");

    expect(
      findAndroidApkAsset(
        release("mobile/v1.17.0", {
          assets: [{ name: "app-release.apk", browser_download_url: "apk" }],
        }),
      )?.browser_download_url,
    ).toBe("apk");

    expect(
      findAndroidApkAsset(
        release("mobile/v1.17.0", {
          assets: [{ name: "karakeep-macos.dmg", browser_download_url: "dmg" }],
        }),
      ),
    ).toBeNull();
  });
});

describe("selectLatestAppUpdate", () => {
  it("selects the highest mobile release regardless of API ordering", () => {
    const result = selectLatestAppUpdate(
      [
        release("mobile/v1.17.0"),
        release("mobile/v1.18.0"),
        release("mobile/v1.16.0"),
      ],
      "1.17.0",
    );

    expect(result.status).toBe("update_available");
    if (result.status === "update_available") {
      expect(result.update.latestVersion).toBe("1.18.0");
      expect(result.update.currentVersion).toBe("1.17.0");
      expect(result.update.downloadSize).toBe(100);
    }
  });

  it("ignores drafts, prereleases and non-mobile releases", () => {
    const result = selectLatestAppUpdate(
      [
        release("mobile/v1.19.0", { draft: true }),
        release("mobile/v1.19.0", { prerelease: true }),
        release("mobile/v1.19.0", { assets: [] }),
        release("v9.0.0"),
        release("mobile/v1.18.0"),
      ],
      "1.17.0",
    );

    expect(result.status).toBe("update_available");
    if (result.status === "update_available") {
      expect(result.update.latestVersion).toBe("1.18.0");
    }
  });

  it("reports up to date when the installed version is current or newer", () => {
    const same = selectLatestAppUpdate([release("mobile/v1.17.0")], "1.17.0");
    expect(same.status).toBe("up_to_date");
    if (same.status === "up_to_date") {
      expect(same.latestVersion).toBe("1.17.0");
    }

    const newer = selectLatestAppUpdate([release("mobile/v1.17.0")], "1.18.0");
    expect(newer.status).toBe("up_to_date");
  });

  it("treats a same-version release published after this build as an update", () => {
    const result = selectLatestAppUpdate(
      [
        release("mobile/v1.17.0", {
          updated_at: "2026-12-28T02:00:00Z",
        }),
      ],
      "1.17.0",
      "2026-12-28T01:00:00Z",
    );
    expect(result.status).toBe("update_available");

    const current = selectLatestAppUpdate(
      [
        release("mobile/v1.17.0", {
          updated_at: "2026-12-27T02:00:00Z",
        }),
      ],
      "1.17.0",
      "2026-12-28T01:00:00Z",
    );
    expect(current.status).toBe("up_to_date");
  });

  it("does not flag a build's own release as an update", () => {
    const result = selectLatestAppUpdate(
      [
        release("mobile/v1.17.0-2", {
          updated_at: "2026-12-28T03:00:00Z",
        }),
      ],
      "1.17.0",
      "2026-12-28T01:00:00Z",
      "mobile/v1.17.0-2",
    );
    expect(result.status).toBe("up_to_date");

    const newerTag = selectLatestAppUpdate(
      [
        release("mobile/v1.17.0-3", {
          updated_at: "2026-12-28T05:00:00Z",
        }),
      ],
      "1.17.0",
      "2026-12-28T01:00:00Z",
      "mobile/v1.17.0-2",
    );
    expect(newerTag.status).toBe("update_available");
  });

  it("picks the newest asset when several releases share a version", () => {
    const result = selectLatestAppUpdate(
      [
        release("mobile/v1.17.0", {
          assets: [
            {
              name: "karakeep.apk",
              browser_download_url: "https://example.com/old.apk",
              updated_at: "2026-12-28T01:00:00Z",
            },
          ],
        }),
        release("mobile/v1.17.0", {
          assets: [
            {
              name: "karakeep.apk",
              browser_download_url: "https://example.com/new.apk",
              updated_at: "2026-12-28T03:00:00Z",
            },
          ],
        }),
      ],
      "1.17.0",
      "2026-12-28T02:00:00Z",
    );

    expect(result.status).toBe("update_available");
    if (result.status === "update_available") {
      expect(result.update.downloadUrl).toBe("https://example.com/new.apk");
    }
  });
});
