import type { RunProxyConfig } from "../../../../network";
import { resolveValidatedRedirectUrl } from "../../../../network";

const BILIBILI_SHORT_HOSTS = new Set(["b23.tv", "bili2233.cn"]);
const BILIBILI_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function extractBilibiliBvid(url: string): string | null {
  const match = /BV[A-Za-z0-9]{10}/i.exec(url);
  return match ? match[0] : null;
}

export function extractBilibiliPageNumber(url: string): number | null {
  try {
    const raw = new URL(url).searchParams.get("p");
    if (!raw) return null;
    const page = Number.parseInt(raw, 10);
    return Number.isInteger(page) && page > 0 ? page : null;
  } catch {
    return null;
  }
}

export function isBilibiliVideoUrl(url: URL): boolean {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname === "b23.tv" || hostname === "bili2233.cn") {
    return true;
  }
  return (
    (hostname === "bilibili.com" ||
      hostname === "www.bilibili.com" ||
      hostname === "m.bilibili.com") &&
    /^\/video\/[^/]+\/?$/.test(url.pathname)
  );
}

export async function resolveBilibiliVideoUrl(
  rawUrl: string,
  ctx: { runProxy?: RunProxyConfig; abortSignal: AbortSignal },
): Promise<string> {
  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!BILIBILI_SHORT_HOSTS.has(hostname)) {
    return parsed.toString();
  }
  const resolved = await resolveValidatedRedirectUrl(
    parsed.toString(),
    {
      headers: {
        "User-Agent": BILIBILI_USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: ctx.abortSignal,
      maxRedirects: 6,
    },
    ctx.runProxy,
  );
  return resolved.toString();
}
