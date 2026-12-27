import { describe, expect, it } from "vitest";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";

import {
  getAvailableLinkViewTypes,
  resolveAvailableLinkViewType,
} from "./linkViews";

function linkBookmark(
  readerViewStatus: "readable" | "unavailable" | null = "readable",
  assetTypes: { assetType: string }[] = [],
): ZBookmark {
  return {
    id: "bookmark-1",
    createdAt: new Date(),
    modifiedAt: null,
    title: "Test",
    summary: null,
    note: null,
    archived: false,
    favourited: false,
    taggingStatus: null,
    summarizationStatus: null,
    embeddingStatus: null,
    userId: "user-1",
    source: "cli",
    type: "link",
    content: {
      type: BookmarkTypes.LINK,
      url: "https://example.com",
      title: "Test",
      htmlContent: null,
      readerViewStatus,
      preferredPreview:
        readerViewStatus === "unavailable" ? "overview" : "reader_view",
    },
    tags: [],
    assets: assetTypes.map((asset, index) => ({
      id: `asset-${index}`,
      assetType: asset.assetType as never,
      fileName: null,
      size: null,
    })),
  } as ZBookmark;
}

describe("getAvailableLinkViewTypes", () => {
  it("hides the reader when the server marked it unavailable", () => {
    expect(getAvailableLinkViewTypes(linkBookmark("unavailable"))).toEqual([
      "overview",
      "browser",
    ]);
    expect(getAvailableLinkViewTypes(linkBookmark("readable"))).toContain(
      "reader",
    );
  });

  it("only offers views backed by saved assets", () => {
    expect(
      getAvailableLinkViewTypes(
        linkBookmark("readable", [
          { assetType: "screenshot" },
          { assetType: "pdf" },
        ]),
      ),
    ).toEqual(["overview", "browser", "reader", "screenshot", "pdf"]);

    expect(
      getAvailableLinkViewTypes(
        linkBookmark("readable", [{ assetType: "fullPageArchive" }]),
      ),
    ).toEqual(["overview", "browser", "reader", "archive"]);
  });
});

describe("resolveAvailableLinkViewType", () => {
  it("keeps the requested view when available and falls back otherwise", () => {
    expect(
      resolveAvailableLinkViewType(["overview", "browser"], "reader"),
    ).toBe("overview");
    expect(
      resolveAvailableLinkViewType(["overview", "browser", "reader"], "reader"),
    ).toBe("reader");
  });
});
