import { decode } from "html-entities";

import type { CrawlContext } from "../../common";
import { fetchWithProxy } from "../../../../network";
import { WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID } from "../constants";
import type { ParseProvider, ParseProviderResult } from "../types";

const WECHAT_OFFICIAL_ACCOUNT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const TITLE_MAX_LENGTH = 120;

function cleanText(value: string | null | undefined): string | null {
  const normalized = value?.replace(/\s+/g, " ").trim();
  return normalized ? normalized : null;
}

function normalizeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function metaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta\\b[^>]*(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`,
      "i",
    ),
    new RegExp(
      `<meta\\b[^>]*content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`,
      "i",
    ),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1]) {
      return cleanText(decode(match[1]));
    }
  }
  return null;
}

function htmlTitle(html: string): string | null {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    return cleanText(decode(titleMatch[1].replace(/<[^>]+>/g, " ")));
  }
  const articleTitle =
    /id=["']activity-name["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(html);
  return articleTitle?.[1]
    ? cleanText(decode(articleTitle[1].replace(/<[^>]+>/g, " ")))
    : null;
}

function htmlAuthorName(html: string): string | null {
  const jsName = /id=["']js_name["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(html);
  if (jsName?.[1]) {
    return cleanText(decode(jsName[1].replace(/<[^>]+>/g, " ")));
  }
  return null;
}

function htmlAuthorAvatar(html: string): string | null {
  const match = /round_head_img\s*=\s*["']([^"']+)["']/i.exec(html);
  return match?.[1] ? normalizeHttpUrl(decode(match[1])) : null;
}

function htmlPublishedAt(html: string): Date | null {
  const patterns = [
    /(?:var\s+)?ct\s*=\s*["']?(\d{10})/i,
    /publish_time\s*=\s*["']?(\d{10})/i,
    /createTime\s*[:=]\s*["']?(\d{10})/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (!match?.[1]) continue;
    const seconds = Number(match[1]);
    if (Number.isFinite(seconds)) {
      const date = new Date(seconds * 1000);
      if (!Number.isNaN(date.getTime())) return date;
    }
  }
  return null;
}

export function mapWechatOfficialAccountHtml(
  html: string,
): ParseProviderResult {
  const title =
    metaContent(html, "og:title") ??
    metaContent(html, "twitter:title") ??
    htmlTitle(html);
  const description =
    metaContent(html, "og:description") ??
    metaContent(html, "description") ??
    metaContent(html, "twitter:description");
  const author =
    metaContent(html, "author") ??
    metaContent(html, "og:article:author") ??
    metaContent(html, "twitter:creator") ??
    htmlAuthorName(html);
  const imageUrl =
    metaContent(html, "og:image") ?? metaContent(html, "twitter:image");
  const normalizedTitle = title?.slice(0, TITLE_MAX_LENGTH) ?? null;

  return {
    metadata: {
      title: normalizedTitle ?? "微信公众号文章",
      description,
      author,
      authorImageUrl: htmlAuthorAvatar(html),
      publisher: "微信公众号",
      imageUrl: normalizeHttpUrl(imageUrl),
      datePublished: htmlPublishedAt(html),
    },
  };
}

export const wechatOfficialAccountProvider: ParseProvider = {
  id: WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID,
  async fetchBasic(ctx: CrawlContext) {
    ctx.log.info(`Fetching WeChat article metadata for ${ctx.url}`);
    try {
      const response = await fetchWithProxy(
        ctx.url,
        {
          method: "GET",
          headers: {
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "User-Agent": WECHAT_OFFICIAL_ACCOUNT_USER_AGENT,
          },
          signal: ctx.abortSignal,
          maxRedirects: 5,
        },
        ctx.runProxy,
      );
      if (!response.ok) {
        throw new Error(`WeChat article returned HTTP ${response.status}`);
      }
      return mapWechatOfficialAccountHtml(await response.text());
    } catch (error) {
      if (ctx.abortSignal.aborted) throw error;
      ctx.log.warn(
        `Failed to fetch WeChat article metadata; stage 2 will retry via wxmp: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {
        metadata: {
          title: "微信公众号文章",
          publisher: "微信公众号",
        },
      };
    }
  },
};
