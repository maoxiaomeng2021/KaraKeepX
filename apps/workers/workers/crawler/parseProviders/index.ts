import serverConfig from "@karakeep/shared/config";

import { ParseProviderRegistry } from "./registry";
import { DEFAULT_PARSE_PROVIDER_RULES } from "./rules";
import type { ParseProvider } from "./types";
import { wechatChannelsProvider } from "./wechatChannels";

const providers: readonly ParseProvider[] = [wechatChannelsProvider];

/**
 * One registry is shared by the worker process. A provider branch only needs
 * to add its implementation here and its rule in `rules.ts`.
 */
export const parseProviderRegistry = new ParseProviderRegistry({
  rules: serverConfig.parseProviders.rules ?? DEFAULT_PARSE_PROVIDER_RULES,
  providers,
});

export function resolveParseProvider(url: string) {
  return parseProviderRegistry.resolve(url);
}

export type {
  ParseProvider,
  ParseProviderAsset,
  ParseProviderAssetKind,
  ParseProviderMetadata,
  ParseProviderResult,
  ResolvedParseProvider,
} from "./types";
