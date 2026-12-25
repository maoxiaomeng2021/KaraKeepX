import type { ParseProviderRule } from "@karakeep/shared/types/parseProviders";

import type { CrawlContext } from "../common";

/**
 * The normalized link metadata a provider can hand back to Karakeep. Optional
 * fields are deliberately nullable: some providers may want to clear a field
 * on a recrawl while leaving it untouched on another provider.
 */
export interface ParseProviderMetadata {
  title?: string | null;
  description?: string | null;
  /** Persisted on the bookmark (not the link) as Karakeep's summary field. */
  summary?: string | null;
  author?: string | null;
  authorImageUrl?: string | null;
  publisher?: string | null;
  imageUrl?: string | null;
  favicon?: string | null;
  datePublished?: Date | null;
  dateModified?: Date | null;
  htmlContent?: string | null;
}

/**
 * Small provider-owned binary results for the basic parser. Downloading a full
 * video through the generic yt-dlp path is intentionally not part of this
 * contract; that belongs to the provider's asynchronous enrichment stage.
 */
export type ParseProviderAssetKind = "bannerImage" | "video";

export interface ParseProviderAsset {
  kind: ParseProviderAssetKind;
  fileName: string;
  contentType: string;
  data: Buffer;
  sourceUrl?: string | null;
}

export interface ParseProviderResult {
  metadata: ParseProviderMetadata;
  assets?: ParseProviderAsset[];
}

export interface ParseProvider {
  /** Must match the `provider` field of one or more configured rules. */
  id: string;
  fetchBasic(ctx: CrawlContext): Promise<ParseProviderResult>;
}

export interface ResolvedParseProvider {
  rule: ParseProviderRule;
  provider: ParseProvider;
}
