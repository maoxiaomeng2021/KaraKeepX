import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import {
  BookmarkTypes,
  zBookmarkSchema,
} from "@karakeep/shared/types/bookmarks";

import { buildMockWechatChannelsProviderResult } from "./mockProviderResult";

/**
 * The full Karakeep bookmark shape for the stage-1 effect demo. It is kept as
 * a runtime-validated fixture so the mock video and parsed metadata stay in
 * sync with the public bookmark schema.
 */
export function buildMockWechatChannelsBookmark(): ZBookmark {
  const result = buildMockWechatChannelsProviderResult();
  const banner = result.assets?.find((asset) => asset.kind === "bannerImage");
  const video = result.assets?.find((asset) => asset.kind === "video");
  const metadata = result.metadata;
  const now = new Date("2026-12-25T00:00:00Z");

  return zBookmarkSchema.parse({
    id: "mock-wechat-channels-bookmark",
    createdAt: now,
    modifiedAt: null,
    title: null,
    archived: false,
    favourited: false,
    taggingStatus: "pending",
    summarizationStatus: metadata.summary ? "success" : "pending",
    embeddingStatus: "pending",
    note: null,
    summary: metadata.summary ?? null,
    source: "api",
    userId: "mock-user",
    tags: [],
    content: {
      type: BookmarkTypes.LINK,
      url: "https://weixin.qq.com/sph/AJOPC6yNtI",
      title: metadata.title ?? null,
      description: metadata.description ?? null,
      author: metadata.author ?? null,
      authorImageUrl: metadata.authorImageUrl ?? null,
      publisher: metadata.publisher ?? null,
      imageUrl: metadata.imageUrl ?? null,
      favicon: metadata.favicon ?? null,
      imageAssetId: banner ? "mock-banner-asset" : null,
      videoAssetId: video ? "mock-video-asset" : null,
      htmlContent: null,
      contentAssetId: null,
      crawledAt: now,
      crawlStatus: "success",
      readerViewStatus: "unavailable",
      preferredPreview: "overview",
      datePublished: metadata.datePublished ?? null,
      dateModified: metadata.dateModified ?? null,
    },
    assets: [
      ...(banner
        ? [
            {
              id: "mock-banner-asset",
              assetType: "bannerImage" as const,
              fileName: banner.fileName,
              size: banner.data.byteLength,
            },
          ]
        : []),
      ...(video
        ? [
            {
              id: "mock-video-asset",
              assetType: "video" as const,
              fileName: video.fileName,
              size: video.data.byteLength,
            },
          ]
        : []),
    ],
  });
}
