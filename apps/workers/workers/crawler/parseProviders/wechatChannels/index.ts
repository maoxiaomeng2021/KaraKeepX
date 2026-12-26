import { randomBytes } from "node:crypto";
import { z } from "zod";

import type { CrawlContext } from "../../common";
import { fetchWithProxy } from "../../../../network";
import { WECHAT_CHANNELS_PROVIDER_ID } from "../constants";
import type { ParseProvider, ParseProviderResult } from "../types";

export { WECHAT_CHANNELS_PROVIDER_ID };
export const WECHAT_CHANNELS_PREVIEW_PAGE_URL =
  "https://channels.weixin.qq.com/finder-preview/pages/sph";
const WECHAT_CHANNELS_FEED_INFO_URL =
  "https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info";
const WECHAT_CHANNELS_FAVICON_URL =
  "https://res.wx.qq.com/t/wx_fed/finder/web/finder-preview/res/favicon.svg";
const WECHAT_CHANNELS_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const SHORT_URI_PATTERN = /^[A-Za-z0-9_-]+$/;
const TITLE_MAX_LENGTH = 80;

const zWechatChannelsFeedResponse = z.object({
  errCode: z.number().optional(),
  errMsg: z.string().nullish(),
  data: z
    .object({
      authorInfo: z
        .object({
          authIconUrl: z.string().nullish(),
          headImgUrl: z.string().nullish(),
          nickname: z.string().nullish(),
        })
        .optional(),
      feedInfo: z
        .object({
          commentCountFmt: z.string().nullish(),
          coverUrl: z.string().nullish(),
          createtime: z.union([z.number(), z.string(), z.null()]).optional(),
          description: z.string().nullish(),
          favCountFmt: z.string().nullish(),
          forwardCountFmt: z.string().nullish(),
          isHardAd: z.boolean().optional(),
          likeCountFmt: z.string().nullish(),
        })
        .optional(),
    })
    .optional(),
});

export type WechatChannelsFeedResponse = z.infer<
  typeof zWechatChannelsFeedResponse
>;

function cleanText(value: string | null | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function parseWechatCreatetime(
  value: number | string | null | undefined,
): Date | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    // The preview API reports Unix seconds. Accept milliseconds too so the
    // mapper keeps working if the endpoint changes its unit.
    const millis = numeric > 1e12 ? numeric : numeric * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

/**
 * Accepts both the share link (`weixin.qq.com/sph/<id>`) and the preview page
 * it redirects to (`channels.weixin.qq.com/finder-preview/pages/sph?id=<id>`).
 */
export function extractWechatChannelsShortUri(
  input: string | URL,
): string | null {
  let url: URL;
  try {
    url = input instanceof URL ? input : new URL(input);
  } catch {
    return null;
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname === "weixin.qq.com" || hostname === "www.weixin.qq.com") {
    const match = /^\/sph\/([^/]+)\/?$/.exec(url.pathname);
    return match && SHORT_URI_PATTERN.test(match[1]!) ? match[1]! : null;
  }

  if (
    hostname === "channels.weixin.qq.com" &&
    url.pathname.replace(/\/$/, "") === "/finder-preview/pages/sph"
  ) {
    const id = url.searchParams.get("id");
    return id && SHORT_URI_PATTERN.test(id) ? id : null;
  }

  return null;
}

export function generateWechatChannelsRid(now = Date.now()): string {
  return `${Math.floor(now / 1000).toString(16)}-${randomBytes(4).toString("hex")}`;
}

function buildWechatChannelsTitle(
  description: string | null,
  author: string | null,
): string {
  if (description) {
    const firstLine = description.split(/\r?\n/)[0]!.trim();
    if (firstLine) {
      return firstLine.length > TITLE_MAX_LENGTH
        ? `${firstLine.slice(0, TITLE_MAX_LENGTH).trimEnd()}…`
        : firstLine;
    }
  }
  return author ? `${author}的视频号` : "微信视频号";
}

/**
 * Pure mapping from the anonymous preview response to Karakeep's provider
 * metadata. Keeping this separate from the HTTP call makes the contract
 * testable and reusable by both the provider and the mock demo fixture.
 */
export function mapWechatChannelsFeedResponse(
  response: WechatChannelsFeedResponse,
): ParseProviderResult {
  if (response.errCode !== undefined && response.errCode !== 0) {
    throw new Error(
      `WeChat Channels feed API returned errCode=${response.errCode}: ${response.errMsg ?? "unknown error"}`,
    );
  }

  const author = response.data?.authorInfo;
  const feed = response.data?.feedInfo;
  if (!author && !feed) {
    throw new Error("WeChat Channels feed API returned no feed metadata");
  }

  const nickname = cleanText(author?.nickname);
  const description = cleanText(feed?.description);

  return {
    metadata: {
      title: buildWechatChannelsTitle(description, nickname),
      description,
      author: nickname,
      authorImageUrl: safeHttpUrl(author?.headImgUrl),
      publisher: "微信视频号",
      imageUrl: safeHttpUrl(feed?.coverUrl),
      favicon: WECHAT_CHANNELS_FAVICON_URL,
      datePublished: parseWechatCreatetime(feed?.createtime),
    },
  };
}

export async function fetchWechatChannelsAnonymousFeed(
  shortUri: string,
  ctx: Pick<CrawlContext, "runProxy" | "abortSignal">,
): Promise<WechatChannelsFeedResponse> {
  const rid = generateWechatChannelsRid();
  const url = new URL(WECHAT_CHANNELS_FEED_INFO_URL);
  url.searchParams.set("_rid", rid);
  url.searchParams.set("_pageUrl", WECHAT_CHANNELS_PREVIEW_PAGE_URL);

  const response = await fetchWithProxy(
    url.toString(),
    {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Content-Type": "application/json",
        Origin: "https://channels.weixin.qq.com",
        Referer: `${WECHAT_CHANNELS_PREVIEW_PAGE_URL}?id=${encodeURIComponent(shortUri)}`,
        "User-Agent": WECHAT_CHANNELS_USER_AGENT,
      },
      body: JSON.stringify({
        baseReq: { generalToken: "" },
        shortUri,
      }),
      signal: ctx.abortSignal,
    },
    ctx.runProxy,
  );

  if (response.status !== 200 && response.status !== 201) {
    throw new Error(
      `WeChat Channels feed API returned HTTP ${response.status}`,
    );
  }

  const parsed = zWechatChannelsFeedResponse.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      `WeChat Channels feed API returned an unexpected response: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

export const wechatChannelsProvider: ParseProvider = {
  id: WECHAT_CHANNELS_PROVIDER_ID,
  async fetchBasic(ctx) {
    const shortUri = extractWechatChannelsShortUri(ctx.url);
    if (!shortUri) {
      throw new Error(`Unsupported WeChat Channels URL: ${ctx.url}`);
    }

    ctx.log.info(
      `Fetching anonymous WeChat Channels metadata for shortUri "${shortUri}"`,
    );
    const response = await fetchWechatChannelsAnonymousFeed(shortUri, ctx);
    return mapWechatChannelsFeedResponse(response);
  },
};

/** Exported for tests and for the mock effect fixture. */
export { zWechatChannelsFeedResponse };
