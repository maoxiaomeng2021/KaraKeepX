import { zParseProviderRulesSchema } from "@karakeep/shared/types/parseProviders";

/**
 * Built-in rules. Provider-specific branches append their rule here, while
 * `PARSE_PROVIDER_RULES` can override the whole list at deployment time.
 */
export const DEFAULT_PARSE_PROVIDER_RULES = zParseProviderRulesSchema.parse([
  {
    id: "wechat-channels",
    provider: "wechat-channels",
    enabled: true,
    priority: 100,
    match: {
      hosts: ["weixin.qq.com", "www.weixin.qq.com", "channels.weixin.qq.com"],
      pathPatterns: ["^/sph/[^/]+/?$", "^/finder-preview/pages/sph/?$"],
    },
  },
]);
