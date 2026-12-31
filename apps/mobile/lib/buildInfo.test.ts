import { describe, expect, it } from "vitest";

import {
  formatBuildLabel,
  formatBuiltAt,
  parseAppBuildInfo,
} from "./buildInfo";

describe("parseAppBuildInfo", () => {
  it("reads the build metadata baked into expo config", () => {
    const info = parseAppBuildInfo({
      version: "1.17.0",
      extra: {
        buildInfo: {
          version: "1.17.0",
          versionCode: 64,
          buildNumber: "128",
          commitSha: "1e5addd505aff4af020bf9cad0be3f65a6b33c82",
          commitShortSha: "1e5addd",
          builtAt: "2026-12-28T01:05:47.226Z",
          releaseTag: "mobile/v1.17.0",
        },
      },
    });

    expect(info).toEqual({
      version: "1.17.0",
      versionCode: "64",
      buildNumber: "128",
      commitSha: "1e5addd505aff4af020bf9cad0be3f65a6b33c82",
      commitShortSha: "1e5addd",
      builtAt: "2026-12-28T01:05:47.226Z",
      releaseTag: "mobile/v1.17.0",
    });
    expect(formatBuildLabel(info)).toBe("v1.17.0 · 1e5addd");
    expect(formatBuiltAt(info.builtAt)).toBe("2026-12-28 01:05 UTC");
  });

  it("falls back to the Expo version and tolerates missing metadata", () => {
    const info = parseAppBuildInfo({
      version: "1.17.0",
      android: { versionCode: 64 },
      extra: { buildInfo: { buildNumber: "", releaseTag: {} } },
    });

    expect(info.version).toBe("1.17.0");
    expect(info.versionCode).toBe("64");
    expect(info.buildNumber).toBeNull();
    expect(info.commitShortSha).toBeNull();
    expect(info.releaseTag).toBeNull();
    expect(formatBuildLabel(info)).toBe("v1.17.0");
  });
});
