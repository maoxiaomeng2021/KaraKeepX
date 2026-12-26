import { describe, expect, it } from "vitest";

import type { BookmarkAsset } from "./attachmentPreviews";
import {
  attachmentPreviewSectionId,
  getAttachmentPreviewAssets,
  getAttachmentPreviewKind,
  parseAttachmentPreviewSectionId,
} from "./attachmentPreviews";

function asset(
  id: string,
  fileName: string | null,
  assetType: BookmarkAsset["assetType"] = "userUploaded",
): BookmarkAsset {
  return { id, fileName, assetType, size: 100 };
}

describe("attachment previews", () => {
  it("recognises audio and requested text attachment types", () => {
    expect(getAttachmentPreviewKind(asset("a", "stage3-audio.wav"))).toBe(
      "audio",
    );
    expect(getAttachmentPreviewKind(asset("md", "wxmp-article.md"))).toBe("md");
    expect(getAttachmentPreviewKind(asset("b", "stage3-transcript.txt"))).toBe(
      "txt",
    );
    expect(getAttachmentPreviewKind(asset("c", "stage3-subtitles.srt"))).toBe(
      "srt",
    );
    expect(getAttachmentPreviewKind(asset("d", "stage3-captions.ass"))).toBe(
      "ass",
    );
    expect(getAttachmentPreviewKind(asset("e", "stage3-metadata.json"))).toBe(
      "json",
    );
    expect(
      getAttachmentPreviewKind(asset("f", "stage3-source.mp4")),
    ).toBeNull();
    expect(getAttachmentPreviewKind(asset("g", "banner.webp"))).toBeNull();
  });

  it("orders previewable assets by kind and file name", () => {
    const result = getAttachmentPreviewAssets([
      asset("json", "metadata.json"),
      asset("txt", "transcript.txt"),
      asset("video", "source.mp4", "video"),
      asset("audio", "audio.wav"),
      asset("md", "article.md"),
      asset("srt", "subtitles.srt"),
      asset("ass", "captions.ass"),
    ]);

    expect(result.map(({ kind, asset }) => [kind, asset.id])).toEqual([
      ["audio", "audio"],
      ["md", "md"],
      ["txt", "txt"],
      ["srt", "srt"],
      ["ass", "ass"],
      ["json", "json"],
    ]);
  });

  it("round-trips attachment section ids and ignores other views", () => {
    const section = attachmentPreviewSectionId("asset-123");
    expect(section).toBe("attachment:asset-123");
    expect(parseAttachmentPreviewSectionId(section)).toBe("asset-123");
    expect(parseAttachmentPreviewSectionId("overview")).toBeNull();
    expect(parseAttachmentPreviewSectionId("attachment:")).toBeNull();
  });
});
