import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { getAttachmentPreviewAssets } from "@karakeep/shared/utils/attachmentPreviews";

export type BookmarkAttachmentViewType = `attachment:${string}`;

export type BookmarkLinkViewType =
  | "overview"
  | "browser"
  | "reader"
  | "screenshot"
  | "archive"
  | "pdf"
  | "video"
  | BookmarkAttachmentViewType;

export function attachmentPreviewViewId(
  assetId: string,
): BookmarkAttachmentViewType {
  return `attachment:${assetId}`;
}

export function parseAttachmentPreviewViewId(
  view: BookmarkLinkViewType,
): string | null {
  const prefix = "attachment:";
  return view.startsWith(prefix) ? view.slice(prefix.length) || null : null;
}

/**
 * Mirrors the PC preview menu: the reader is only offered when the server did
 * not mark the bookmark as unreadable. The other views depend on which saved
 * assets actually exist.
 */
export function getAvailableLinkViewTypes(
  bookmark: ZBookmark,
): BookmarkLinkViewType[] {
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    return [];
  }

  const available: BookmarkLinkViewType[] = ["overview", "browser"];
  if (bookmark.content.readerViewStatus !== "unavailable") {
    available.push("reader");
  }
  if (bookmark.assets.some((asset) => asset.assetType === "screenshot")) {
    available.push("screenshot");
  }
  if (
    bookmark.assets.some(
      (asset) =>
        asset.assetType === "precrawledArchive" ||
        asset.assetType === "fullPageArchive",
    )
  ) {
    available.push("archive");
  }
  if (bookmark.assets.some((asset) => asset.assetType === "pdf")) {
    available.push("pdf");
  }
  if (
    bookmark.content.videoAssetId ||
    bookmark.assets.some((asset) => asset.assetType === "video")
  ) {
    available.push("video");
  }
  for (const { asset } of getAttachmentPreviewAssets(bookmark.assets)) {
    available.push(attachmentPreviewViewId(asset.id));
  }
  return available;
}

export function resolveAvailableLinkViewType(
  available: readonly BookmarkLinkViewType[],
  preferred: BookmarkLinkViewType,
): BookmarkLinkViewType {
  if (available.includes(preferred)) {
    return preferred;
  }
  return available[0] ?? "overview";
}
