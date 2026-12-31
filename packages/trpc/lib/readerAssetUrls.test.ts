import { describe, expect, it } from "vitest";

import { rewriteReaderAssetUrls } from "./readerAssetUrls";

const PUBLIC_URL = "https://keep.example.com";
const sign = (assetId: string, userId: string, expiresAt: number) =>
  `https://keep.example.com/api/public/assets/${assetId}?token=${encodeURIComponent(`${userId}:${expiresAt}`)}`;

describe("rewriteReaderAssetUrls", () => {
  it("rewrites relative local asset URLs into signed public URLs", () => {
    const result = rewriteReaderAssetUrls(
      "<p>正文</p><img src=\"/api/assets/image-asset\"><img src='/api/assets/image-asset'>",
      "user-1",
      123456,
      { publicUrl: PUBLIC_URL, signAssetUrl: sign },
    );

    expect(result).toBe(
      "<p>正文</p><img src=\"https://keep.example.com/api/public/assets/image-asset?token=user-1%3A123456\"><img src='https://keep.example.com/api/public/assets/image-asset?token=user-1%3A123456'>",
    );
    expect(result).not.toContain("/api/assets/");
  });

  it("rewrites absolute local URLs and drops their query strings", () => {
    const result = rewriteReaderAssetUrls(
      '<img src="https://keep.example.com/api/assets/video-asset?download=1">',
      "user-1",
      123456,
      { publicUrl: PUBLIC_URL, signAssetUrl: sign },
    );

    expect(result).toBe(
      '<img src="https://keep.example.com/api/public/assets/video-asset?token=user-1%3A123456">',
    );
  });

  it("leaves external URLs and embedded paths untouched", () => {
    const html =
      '<img src="https://cdn.example.com/api/assets/external"><p>foo/api/assets/embedded</p>';
    const result = rewriteReaderAssetUrls(html, "user-1", 123456, {
      publicUrl: PUBLIC_URL,
      signAssetUrl: sign,
    });

    expect(result).toBe(html);
  });

  it("returns the original string when there are no local assets", () => {
    const html = "<p>没有本地图片</p>";
    expect(
      rewriteReaderAssetUrls(html, "user-1", 123456, {
        publicUrl: PUBLIC_URL,
        signAssetUrl: sign,
      }),
    ).toBe(html);
  });
});
