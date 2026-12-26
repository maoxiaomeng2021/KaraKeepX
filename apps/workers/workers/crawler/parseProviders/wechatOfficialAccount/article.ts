import * as cheerio from "cheerio";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractWechatArticleBodyHtml(
  localizedHtml: string,
): string | null {
  const $ = cheerio.load(localizedHtml);
  for (const selector of ["#js_content", "#js_article", "body"]) {
    const element = $(selector).first();
    if (!element.length) continue;
    const html = element.html()?.trim();
    if (html) return html;
  }
  return null;
}

export function rewriteWechatLocalMedia(
  text: string,
  assetIds: ReadonlyMap<string, string>,
): string {
  let rewritten = text;
  const names = [...assetIds.keys()].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const assetId = assetIds.get(name);
    if (!assetId) continue;
    const assetUrl = `/api/assets/${assetId}`;
    // Only resolve local media paths, not URLs that merely contain "media/".
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_./-])(?:\\./)?media/${escapeRegExp(name)}`,
      "g",
    );
    rewritten = rewritten.replace(pattern, assetUrl);
  }
  return rewritten;
}
