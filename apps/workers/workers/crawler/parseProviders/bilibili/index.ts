import { createWxmpClient } from "@karakeep/shared-server";

import type { CrawlContext } from "../../common";
import { BILIBILI_PROVIDER_ID } from "../constants";
import type { ParseProvider, ParseProviderResult } from "../types";
import { resolveBilibiliVideoUrl } from "./url";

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

export const bilibiliProvider: ParseProvider = {
  id: BILIBILI_PROVIDER_ID,
  async fetchBasic(ctx: CrawlContext) {
    const resolvedUrl = await resolveBilibiliVideoUrl(ctx.url, ctx);
    const wxmpConfig = await ctx.getWxmpConfig?.();
    if (!wxmpConfig) {
      throw new Error("wxmp 尚未在管理员页面配置，无法解析 Bilibili 视频");
    }
    const wxmp = createWxmpClient(wxmpConfig);
    ctx.log.info(`Resolving Bilibili video via wxmp: ${resolvedUrl}`);
    const detected = await wxmp.detectBilibiliUrl(resolvedUrl);
    if (detected.type !== "single") {
      throw new Error(
        `目前仅支持单个 Bilibili 视频链接，检测到类型: ${detected.type ?? "unknown"}（支持 /video/BV... 与 b23.tv 分享链接）`,
      );
    }
    return {
      metadata: {
        title: cleanText(detected.title) ?? "Bilibili 视频",
        author: cleanText(detected.author),
        publisher: "哔哩哔哩",
        imageUrl: normalizeHttpUrl(detected.cover),
        favicon: "https://www.bilibili.com/favicon.ico",
      },
    } satisfies ParseProviderResult;
  },
};
