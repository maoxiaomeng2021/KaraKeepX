import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { Response } from "node-fetch";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BugPkVideoCandidate } from "./bugpkMedia";

const mocks = vi.hoisted(() => ({
  fetchWithProxy: vi.fn(),
}));

vi.mock("../../network", () => ({
  fetchWithProxy: mocks.fetchWithProxy,
}));

import { BugPkMediaError, downloadBugPkVideo } from "./bugpkMedia";

const cleanupPaths: string[] = [];

function candidate(
  overrides: Partial<BugPkVideoCandidate> = {},
): BugPkVideoCandidate {
  return {
    url: "https://cdn.example/video.mp4",
    source: "primary",
    quality: "1080p",
    label: null,
    sizeBytes: 10,
    ...overrides,
  };
}

function videoResponse(
  body: string,
  options: {
    status: number;
    total: number;
    range?: string;
    contentType?: string;
  },
) {
  const headers: Record<string, string> = {
    "content-type": options.contentType ?? "video/mp4",
    "content-length": String(body.length),
  };
  if (options.range) {
    headers["content-range"] = options.range;
  }
  return new Response(Buffer.from(body), {
    status: options.status,
    headers,
  });
}

afterEach(() => {
  mocks.fetchWithProxy.mockReset();
  for (const path of cleanupPaths.splice(0)) {
    void fs.promises.rm(path, { force: true });
  }
});

describe("downloadBugPkVideo", () => {
  it("probes, streams to a temp file and returns its hash", async () => {
    const payload = "0123456789";
    mocks.fetchWithProxy.mockImplementation(
      async (_url: string, init?: RequestInit) => {
        const range = new Headers(init?.headers).get("Range");
        if (range === "bytes=0-0") {
          return videoResponse("", {
            status: 206,
            total: payload.length,
            range: `bytes 0-0/${payload.length}`,
          });
        }
        return videoResponse(payload, {
          status: 206,
          total: payload.length,
          range: `bytes 0-${payload.length - 1}/${payload.length}`,
        });
      },
    );

    const result = await downloadBugPkVideo({
      candidates: [candidate()],
      bookmarkId: "bookmark-1",
      abortSignal: new AbortController().signal,
      timeoutMs: 5_000,
      maxSizeBytes: 0,
      requestId: "gw_download",
    });
    cleanupPaths.push(result.filePath);

    expect(result).toMatchObject({
      sizeBytes: payload.length,
      contentType: "video/mp4",
      candidate: { source: "primary" },
    });
    expect(result.sha256).toBe(
      createHash("sha256").update(payload).digest("hex"),
    );
    expect(await fs.promises.readFile(result.filePath, "utf8")).toBe(payload);
    expect(result.filePath).toMatch(/bugpk-bookmark-1-.*\.mp4$/);
  });

  it("falls back to a backup rendition when the primary size mismatches", async () => {
    mocks.fetchWithProxy.mockImplementation(
      async (url: string, init?: RequestInit) => {
        const range = new Headers(init?.headers).get("Range");
        if (url.includes("primary")) {
          // Metadata says 10 bytes but the CDN reports 99.
          return videoResponse("", {
            status: 206,
            total: 99,
            range: "bytes 0-0/99",
          });
        }
        const payload = "720p";
        if (range === "bytes=0-0") {
          return videoResponse("", {
            status: 206,
            total: payload.length,
            range: `bytes 0-0/${payload.length}`,
          });
        }
        return videoResponse(payload, {
          status: 206,
          total: payload.length,
          range: `bytes 0-${payload.length - 1}/${payload.length}`,
        });
      },
    );

    const result = await downloadBugPkVideo({
      candidates: [
        candidate({ url: "https://cdn.example/primary-video-10.mp4" }),
        candidate({
          url: "https://cdn.example/backup-720.mp4",
          source: "backup",
          quality: "720p",
          label: "720p",
          sizeBytes: 4,
        }),
      ],
      bookmarkId: "bookmark-2",
      abortSignal: new AbortController().signal,
      timeoutMs: 5_000,
      maxSizeBytes: 0,
      requestId: "gw_fallback",
    });
    cleanupPaths.push(result.filePath);

    expect(result.candidate).toMatchObject({
      source: "backup",
      label: "720p",
    });
    expect(result.sizeBytes).toBe(4);
  });

  it("does not fall back or retry another candidate when a URL fails SSRF validation", async () => {
    mocks.fetchWithProxy.mockRejectedValue(
      new Error("Refusing to access disallowed IP address 127.0.0.1"),
    );

    const error = await downloadBugPkVideo({
      candidates: [
        candidate(),
        candidate({
          url: "https://cdn.example/backup.mp4",
          source: "backup",
        }),
      ],
      bookmarkId: "bookmark-3",
      abortSignal: new AbortController().signal,
      timeoutMs: 5_000,
      maxSizeBytes: 0,
      requestId: "gw_ssrf",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BugPkMediaError);
    expect(error).toMatchObject({
      fallback: false,
      requestId: "gw_ssrf",
    });
    expect(mocks.fetchWithProxy).toHaveBeenCalledTimes(1);
  });
});
