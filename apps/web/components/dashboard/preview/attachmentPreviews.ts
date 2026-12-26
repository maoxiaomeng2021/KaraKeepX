import type { ZBookmark } from "@karakeep/shared/types/bookmarks";

export type BookmarkAsset = ZBookmark["assets"][number];

export type AttachmentPreviewKind =
  | "audio"
  | "md"
  | "txt"
  | "srt"
  | "ass"
  | "json";

export const ATTACHMENT_PREVIEW_LABEL_KEYS = {
  audio: "preview.asset_previews.audio",
  md: "preview.asset_previews.md",
  txt: "preview.asset_previews.txt",
  srt: "preview.asset_previews.srt",
  ass: "preview.asset_previews.ass",
  json: "preview.asset_previews.json",
} as const;

const PREVIEW_KIND_BY_EXTENSION: Record<string, AttachmentPreviewKind> = {
  ".wav": "audio",
  ".mp3": "audio",
  ".m4a": "audio",
  ".aac": "audio",
  ".flac": "audio",
  ".ogg": "audio",
  ".opus": "audio",
  ".md": "md",
  ".txt": "txt",
  ".srt": "srt",
  ".ass": "ass",
  ".json": "json",
};

const PREVIEW_KIND_ORDER: Record<AttachmentPreviewKind, number> = {
  audio: 0,
  md: 1,
  txt: 2,
  srt: 3,
  ass: 4,
  json: 5,
};

export interface AttachmentPreviewAsset {
  asset: BookmarkAsset;
  kind: AttachmentPreviewKind;
}

function fileExtension(fileName: string | null | undefined): string {
  const name = fileName?.trim().toLowerCase() ?? "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot) : "";
}

export function getAttachmentPreviewKind(
  asset: BookmarkAsset,
): AttachmentPreviewKind | null {
  return PREVIEW_KIND_BY_EXTENSION[fileExtension(asset.fileName)] ?? null;
}

export function getAttachmentPreviewAssets(
  assets: BookmarkAsset[],
): AttachmentPreviewAsset[] {
  return assets
    .flatMap((asset) => {
      const kind = getAttachmentPreviewKind(asset);
      return kind ? [{ asset, kind }] : [];
    })
    .sort((a, b) => {
      const kindOrder = PREVIEW_KIND_ORDER[a.kind] - PREVIEW_KIND_ORDER[b.kind];
      if (kindOrder !== 0) return kindOrder;
      return (a.asset.fileName ?? "").localeCompare(b.asset.fileName ?? "");
    });
}

export function attachmentPreviewSectionId(assetId: string): string {
  return `attachment:${assetId}`;
}

export function parseAttachmentPreviewSectionId(
  section: string,
): string | null {
  const prefix = "attachment:";
  if (!section.startsWith(prefix)) return null;
  return section.slice(prefix.length) || null;
}
