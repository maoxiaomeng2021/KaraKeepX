import serverConfig from "@karakeep/shared/config";
import { getAlignedExpiry } from "@karakeep/shared-server/signedTokens";

import { getPublicSignedAssetUrl } from "./assetUrls";

export const READER_ASSET_URL_TTL_SECONDS = 60 * 60;
export const READER_ASSET_URL_GRACE_SECONDS = 15 * 60;

// Matches both relative /api/assets/<id> URLs and absolute URLs pointing at
// this Karakeep instance. The lookbehind avoids matching paths embedded in a
// larger word (for example "foo/api/assets/...").
const ASSET_URL_PATTERN =
  /(?<![A-Za-z0-9_./-])(?:https?:\/\/[^\s"'<>()]+?)?\/api\/assets\/([A-Za-z0-9_-]+)(?:\?[^\s"'<>()]*)?/g;

export type AssetUrlSigner = (
  assetId: string,
  userId: string,
  expiresAt: number,
) => string;

export interface RewriteReaderAssetUrlsOptions {
  publicUrl?: string;
  signAssetUrl?: AssetUrlSigner;
}

/**
 * Reader HTML stores local media as /api/assets/<id>, which only works on the
 * web app where cookies are sent with image requests. Mobile renders the HTML
 * inside a DOM WebView on another origin, so rewrite those URLs into short-lived
 * signed public asset URLs for the bookmark owner.
 */
export function rewriteReaderAssetUrls(
  html: string,
  userId: string,
  expiresAt: number,
  options: RewriteReaderAssetUrlsOptions = {},
): string {
  if (!html.includes("/api/assets/")) {
    return html;
  }

  const publicUrl = options.publicUrl ?? serverConfig.publicUrl;
  const signAssetUrl = options.signAssetUrl ?? getPublicSignedAssetUrl;
  let localOrigin: string | null = null;
  try {
    localOrigin = new URL(publicUrl).origin;
  } catch {
    // Only relative URLs will be rewritten when publicUrl is invalid.
  }

  const signedCache = new Map<string, string>();
  return html.replace(ASSET_URL_PATTERN, (match, assetId: string) => {
    if (!match.startsWith("/api/assets/")) {
      try {
        if (!localOrigin || new URL(match).origin !== localOrigin) {
          return match;
        }
      } catch {
        return match;
      }
    }

    const cached = signedCache.get(assetId);
    if (cached) {
      return cached;
    }
    const signed = signAssetUrl(assetId, userId, expiresAt);
    signedCache.set(assetId, signed);
    return signed;
  });
}

export function signReaderAssetUrls(html: string, userId: string): string {
  return rewriteReaderAssetUrls(
    html,
    userId,
    getAlignedExpiry(
      READER_ASSET_URL_TTL_SECONDS,
      READER_ASSET_URL_GRACE_SECONDS,
    ),
  );
}
