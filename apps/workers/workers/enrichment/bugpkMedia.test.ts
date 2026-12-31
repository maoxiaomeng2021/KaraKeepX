import { describe, expect, it } from "vitest";

import type { BugPkMediaResult } from "@karakeep/shared-server";

import {
  BugPkMediaError,
  classifyBugPkMediaError,
  downloadBugPkVideo,
  isAllowedVideoContentType,
  normalizeContentType,
  parseContentLength,
  parseContentRangeTotal,
  selectBugPkVideoCandidates,
} from "./bugpkMedia";

function media(overrides: Partial<BugPkMediaResult> = {}): BugPkMediaResult {
  return {
    requestId: "gw_test",
    type: "video",
    title: "测试视频",
    description: null,
    authorName: "作者",
    authorId: null,
    authorAvatar: null,
    coverUrl: null,
    videoUrl: "https://cdn.example/primary.mp4",
    quality: "1080p",
    durationSecs: 10,
    sizeBytes: 1024,
    images: [],
    livePhotoCount: 0,
    videoBackup: [],
    createTime: null,
    publishTime: null,
    ...overrides,
  };
}

describe("selectBugPkVideoCandidates", () => {
  it("puts the primary URL first and keeps backup sizes independent", () => {
    const candidates = selectBugPkVideoCandidates(
      media({
        videoBackup: [
          {
            url: "https://cdn.example/backup-720.mp4",
            label: "720p",
            quality: "720p",
            gearName: null,
            sizeBytes: 512,
            bitRate: null,
            width: null,
            height: null,
            format: "mp4",
            codec: "h264",
          },
          {
            url: "https://cdn.example/primary.mp4",
            label: "duplicate",
            quality: null,
            gearName: null,
            sizeBytes: null,
            bitRate: null,
            width: null,
            height: null,
            format: null,
            codec: null,
          },
        ],
      }),
    );

    expect(candidates).toEqual([
      {
        url: "https://cdn.example/primary.mp4",
        source: "primary",
        quality: "1080p",
        label: null,
        sizeBytes: 1024,
      },
      {
        url: "https://cdn.example/backup-720.mp4",
        source: "backup",
        quality: "720p",
        label: "720p",
        sizeBytes: 512,
      },
    ]);
  });

  it("does not treat image or live-photo payloads as downloadable videos", () => {
    expect(
      selectBugPkVideoCandidates(
        media({ type: "image", videoUrl: null, images: ["https://cdn/1.jpg"] }),
      ),
    ).toEqual([]);
    expect(
      selectBugPkVideoCandidates(media({ type: "live", videoUrl: null })),
    ).toEqual([]);
  });

  it("skips non-http media urls", () => {
    expect(
      selectBugPkVideoCandidates(
        media({ videoUrl: "file:///etc/passwd", videoBackup: [] }),
      ),
    ).toEqual([]);
  });
});

describe("BugPk media response helpers", () => {
  it("parses content ranges and lengths", () => {
    expect(parseContentRangeTotal("bytes 0-0/1048576")).toBe(1048576);
    expect(parseContentRangeTotal("bytes 0-0/*")).toBeNull();
    expect(parseContentRangeTotal(null)).toBeNull();
    expect(parseContentLength(" 2048 ")).toBe(2048);
    expect(parseContentLength("chunked")).toBeNull();
  });

  it("accepts only video-like content types", () => {
    expect(normalizeContentType("video/mp4; charset=binary")).toBe("video/mp4");
    expect(isAllowedVideoContentType("video/mp4")).toBe(true);
    expect(isAllowedVideoContentType("video/webm")).toBe(true);
    expect(isAllowedVideoContentType("application/octet-stream")).toBe(true);
    expect(isAllowedVideoContentType("text/html")).toBe(false);
    expect(isAllowedVideoContentType("image/jpeg")).toBe(false);
  });

  it("keeps timeout and network failures fallback-able but blocks SSRF failures", () => {
    const timeout = new Error("timeout");
    timeout.name = "TimeoutError";
    expect(
      classifyBugPkMediaError(timeout, { requestId: "gw_timeout" }),
    ).toMatchObject({
      fallback: true,
      aborted: false,
      requestId: "gw_timeout",
    });

    const controller = new AbortController();
    controller.abort();
    expect(
      classifyBugPkMediaError(new Error("aborted"), {
        requestId: "gw_abort",
        callerSignal: controller.signal,
      }),
    ).toMatchObject({
      fallback: false,
      aborted: true,
    });

    expect(
      classifyBugPkMediaError(
        new Error("Refusing to access disallowed IP address 127.0.0.1"),
        { requestId: "gw_ssrf" },
      ),
    ).toMatchObject({
      fallback: false,
      aborted: false,
      requestId: "gw_ssrf",
    });
  });

  it("falls back when there are no BugPk candidates", async () => {
    const error = await downloadBugPkVideo({
      candidates: [],
      bookmarkId: "bookmark-1",
      abortSignal: new AbortController().signal,
      timeoutMs: 1000,
      maxSizeBytes: 0,
      requestId: "gw_empty",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BugPkMediaError);
    expect(error).toMatchObject({
      fallback: true,
      requestId: "gw_empty",
    });
  });
});
