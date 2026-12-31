import { escapeHtml } from "@karakeep/shared/utils/escapeHtml";
import { createWxmpClient } from "@karakeep/shared-server";

import type { CrawlContext } from "../../common";
import { XIAOHONGSHU_PROVIDER_ID } from "../constants";
import type { ParseProvider, ParseProviderResult } from "../types";

function cleanText(value: string | null | undefined): string | null {
  const normalized = value?.trim();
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

function parseXhsPublishTime(
  timestamp: number | undefined,
  publishTime: string | undefined,
): Date | null {
  if (timestamp && Number.isFinite(timestamp) && timestamp > 0) {
    const date = new Date(timestamp * 1000);
    if (!Number.isNaN(date.getTime())) return date;
  }
  const text = publishTime?.trim();
  if (!text) return null;
  const date = new Date(text.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildNoteHtml(input: {
  title: string;
  description: string | null;
  images: string[];
}): string | undefined {
  const parts: string[] = [];
  if (input.description) {
    for (const paragraph of input.description.split(/\r?\n+/)) {
      const text = paragraph.trim();
      if (text) {
        parts.push(`<p>${escapeHtml(text)}</p>`);
      }
    }
  }
  if (input.images.length > 0) {
    parts.push(
      `<div>${input.images
        .slice(0, 20)
        .map(
          (url) =>
            `<p><img src="${escapeHtml(url)}" alt="${escapeHtml(input.title)}" /></p>`,
        )
        .join("")}</div>`,
    );
  }
  return parts.length > 0 ? `<article>${parts.join("")}</article>` : undefined;
}

export const xiaohongshuProvider: ParseProvider = {
  id: XIAOHONGSHU_PROVIDER_ID,
  async fetchBasic(ctx: CrawlContext) {
    const wxmpConfig = await ctx.getWxmpConfig?.();
    if (!wxmpConfig) {
      throw new Error("wxmp 尚未在管理员页面配置，无法解析小红书笔记");
    }
    const wxmp = createWxmpClient(wxmpConfig);
    ctx.log.info(`Resolving Xiaohongshu note via wxmp: ${ctx.url}`);
    const detail = await wxmp.parseXiaohongshuNote(ctx.url);
    const title =
      cleanText(detail.title) ??
      cleanText(detail.desc?.split(/\r?\n/, 1)[0]) ??
      "小红书笔记";
    const description = cleanText(detail.desc);
    const images = (detail.images ?? [])
      .map((url) => normalizeHttpUrl(url))
      .filter((url): url is string => Boolean(url));
    const imageUrl = normalizeHttpUrl(detail.cover) ?? images[0] ?? null;
    const htmlContent = buildNoteHtml({
      title,
      description,
      images,
    });

    return {
      metadata: {
        title,
        description,
        author: cleanText(detail.author?.nickname),
        authorImageUrl: normalizeHttpUrl(detail.author?.avatar),
        publisher: "小红书",
        imageUrl,
        favicon: "https://www.xiaohongshu.com/favicon.ico",
        datePublished: parseXhsPublishTime(
          detail.timestamp,
          detail.publish_time,
        ),
        htmlContent,
      },
    } satisfies ParseProviderResult;
  },
};
