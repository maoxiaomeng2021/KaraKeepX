import { zParseProviderRulesSchema } from "@karakeep/shared/types/parseProviders";

import {
  BILIBILI_PROVIDER_ID,
  WECHAT_CHANNELS_PROVIDER_ID,
  WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID,
  XIAOHONGSHU_PROVIDER_ID,
} from "./constants";

/**
 * Built-in rules. Provider-specific branches append their rule here, while
 * `PARSE_PROVIDER_RULES` can override the whole list at deployment time.
 */
export const DEFAULT_PARSE_PROVIDER_RULES = zParseProviderRulesSchema.parse([
  {
    id: "wechat-channels",
    provider: WECHAT_CHANNELS_PROVIDER_ID,
    enabled: true,
    priority: 100,
    match: {
      hosts: ["weixin.qq.com", "www.weixin.qq.com", "channels.weixin.qq.com"],
      pathPatterns: ["^/sph/[^/]+/?$", "^/finder-preview/pages/sph/?$"],
    },
  },
  {
    id: "wechat-official-account",
    provider: WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID,
    enabled: true,
    priority: 110,
    match: {
      hosts: ["mp.weixin.qq.com", "weixin.qq.com", "www.weixin.qq.com"],
      pathPatterns: ["^/s(?:/.*)?$"],
    },
  },
  {
    id: "bilibili-video",
    provider: BILIBILI_PROVIDER_ID,
    enabled: true,
    priority: 110,
    match: {
      hosts: ["bilibili.com", "www.bilibili.com", "m.bilibili.com"],
      pathPatterns: ["^/video/[^/]+/?$"],
    },
  },
  {
    id: "bilibili-short",
    provider: BILIBILI_PROVIDER_ID,
    enabled: true,
    priority: 110,
    match: {
      hosts: ["b23.tv", "bili2233.cn"],
    },
  },
  {
    id: "xiaohongshu-note",
    provider: XIAOHONGSHU_PROVIDER_ID,
    enabled: true,
    priority: 110,
    match: {
      hosts: ["xiaohongshu.com", "www.xiaohongshu.com"],
      pathPatterns: ["^/(?:explore|discovery/item|user/profile)/.+"],
    },
  },
  {
    id: "xiaohongshu-short",
    provider: XIAOHONGSHU_PROVIDER_ID,
    enabled: true,
    priority: 110,
    match: {
      hosts: ["xhslink.com", "xhslink.cn"],
    },
  },
]);
