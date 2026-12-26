import serverConfig from "@karakeep/shared/config";

import { ParseProviderRegistry } from "./registry";
import { DEFAULT_PARSE_PROVIDER_RULES } from "./rules";
import { bilibiliProvider } from "./bilibili";
import type { ParseProvider } from "./types";
import { wechatChannelsProvider } from "./wechatChannels";
import { wechatOfficialAccountProvider } from "./wechatOfficialAccount";
import { xiaohongshuProvider } from "./xiaohongshu";

const providers: readonly ParseProvider[] = [
  wechatChannelsProvider,
  wechatOfficialAccountProvider,
  bilibiliProvider,
  xiaohongshuProvider,
];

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

export {
  CUSTOM_PARSE_PROVIDER_IDS,
  isCustomParseProviderId,
} from "./constants";
export type { CustomParseProviderId } from "./constants";
export type {
  ParseProvider,
  ParseProviderAsset,
  ParseProviderAssetKind,
  ParseProviderMetadata,
  ParseProviderResult,
  ResolvedParseProvider,
} from "./types";
