import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CrawlContext } from "../common";
import { ParseProviderRegistry } from "./registry";
import { DEFAULT_PARSE_PROVIDER_RULES } from "./rules";
import { bilibiliProvider } from "./bilibili";
import {
  extractBilibiliBvid,
  extractBilibiliPageNumber,
  isBilibiliVideoUrl,
  resolveBilibiliVideoUrl,
} from "./bilibili/url";
import { wechatChannelsProvider } from "./wechatChannels";
import {
  mapWechatOfficialAccountHtml,
  wechatOfficialAccountProvider,
} from "./wechatOfficialAccount";
import { xiaohongshuProvider } from "./xiaohongshu";

vi.mock("@karakeep/shared-server", () => ({ createWxmpClient: vi.fn() }));

import { createWxmpClient } from "@karakeep/shared-server";

function makeContext(url: string): CrawlContext {
  return {
    jobId: "job-1",
    bookmarkId: "bookmark-1",
    userId: "user-1",
    url,
    abortSignal: new AbortController().signal,
    runProxy: {
      httpProxy: undefined,
      httpsProxy: undefined,
      noProxy: undefined,
    },
    browserCrawlingEnabled: true,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    getWxmpConfig: async () => ({
      baseUrl: "http://wxmp.local:5200",
      username: "admin",
      password: "password",
    }),
  } as unknown as CrawlContext;
}

describe("built-in parse provider rules", () => {
  const registry = new ParseProviderRegistry({
    rules: DEFAULT_PARSE_PROVIDER_RULES,
    providers: [
      wechatChannelsProvider,
      wechatOfficialAccountProvider,
      bilibiliProvider,
      xiaohongshuProvider,
    ],
  });

  it.each([
    [
      "https://weixin.qq.com/sph/AHrYMtjCKD",
      "wechat-channels",
      "wechat-channels",
    ],
    [
      "https://mp.weixin.qq.com/s/Ot-sVDop7GUmwgATxRWCtQ",
      "wechat-official-account",
      "wechat-official-account",
    ],
    [
      "https://mp.weixin.qq.com/s?__biz=MzA1&mid=123&idx=1",
      "wechat-official-account",
      "wechat-official-account",
    ],
    [
      "https://www.bilibili.com/video/BV1vXStz5Ecg/?spm_id_from=333.1",
      "bilibili",
      "bilibili-video",
    ],
    ["https://b23.tv/abc123", "bilibili", "bilibili-short"],
    [
      "https://www.xiaohongshu.com/explore/65f1a2b3?xsec_token=abc",
      "xiaohongshu",
      "xiaohongshu-note",
    ],
    ["https://xhslink.com/a/abc123", "xiaohongshu", "xiaohongshu-short"],
  ])("routes %s to %s", (url, providerId, ruleId) => {
    const resolved = registry.resolve(url);
    expect(resolved?.provider.id).toBe(providerId);
    expect(resolved?.rule.id).toBe(ruleId);
  });

  it("keeps unrelated URLs on the generic crawler", () => {
    expect(registry.resolve("https://example.com/article/1")).toBeNull();
    expect(
      registry.resolve("https://www.bilibili.com/video/BV1vXStz5Ecg/extra"),
    ).toBeNull();
  });
});

describe("WeChat official account metadata mapping", () => {
  it("extracts article metadata, author avatar and publish time from HTML", () => {
    const result = mapWechatOfficialAccountHtml(`
      <html><head>
        <meta property="og:title" content="测试 &amp; 标题" />
        <meta name="description" content="文章简介" />
        <meta property="og:image" content="//mmbiz.qpic.cn/cover.jpg" />
        <meta property="og:article:author" content="作者名称" />
        <script>
          var ct = "1700000000";
          var round_head_img = "//wx.qlogo.cn/avatar.jpg";
        </script>
      </head></html>
    `);

    expect(result.metadata).toMatchObject({
      title: "测试 & 标题",
      description: "文章简介",
      author: "作者名称",
      authorImageUrl: "https://wx.qlogo.cn/avatar.jpg",
      publisher: "微信公众号",
      imageUrl: "https://mmbiz.qpic.cn/cover.jpg",
      datePublished: new Date(1700000000 * 1000),
    });
  });
});

describe("Bilibili provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("recognizes video and short URLs without accepting playlists", () => {
    expect(
      extractBilibiliBvid("https://www.bilibili.com/video/BV1vXStz5Ecg"),
    ).toBe("BV1vXStz5Ecg");
    expect(
      isBilibiliVideoUrl(
        new URL(
          "https://www.bilibili.com/video/BV1vXStz5Ecg/?spm_id_from=333.1",
        ),
      ),
    ).toBe(true);
    expect(
      extractBilibiliPageNumber(
        "https://www.bilibili.com/video/BV1vXStz5Ecg/?p=3&spm_id_from=333.1",
      ),
    ).toBe(3);
    expect(
      extractBilibiliPageNumber(
        "https://www.bilibili.com/video/BV1vXStz5Ecg/?p=not-a-page",
      ),
    ).toBeNull();
    expect(isBilibiliVideoUrl(new URL("https://b23.tv/abc"))).toBe(true);
    expect(
      isBilibiliVideoUrl(new URL("https://www.bilibili.com/list/ml123")),
    ).toBe(false);
  });

  it("returns a long video URL unchanged before calling wxmp", async () => {
    const url = "https://www.bilibili.com/video/BV1vXStz5Ecg";
    const resolved = await resolveBilibiliVideoUrl(url, {
      abortSignal: new AbortController().signal,
    });
    expect(resolved).toBe(url);
  });

  it("maps wxmp detection metadata into a Karakeep result", async () => {
    vi.mocked(createWxmpClient).mockReturnValue({
      detectBilibiliUrl: vi.fn().mockResolvedValue({
        type: "single",
        id: "BV1vXStz5Ecg",
        title: "Bilibili 视频",
        author: "UP 主",
        cover: "//i0.hdslb.com/cover.jpg",
      }),
    } as unknown as ReturnType<typeof createWxmpClient>);

    const result = await bilibiliProvider.fetchBasic(
      makeContext("https://www.bilibili.com/video/BV1vXStz5Ecg"),
    );

    expect(result.metadata).toMatchObject({
      title: "Bilibili 视频",
      author: "UP 主",
      publisher: "哔哩哔哩",
      imageUrl: "https://i0.hdslb.com/cover.jpg",
    });
  });
});

describe("Xiaohongshu provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps wxmp note detail into metadata and note HTML", async () => {
    vi.mocked(createWxmpClient).mockReturnValue({
      parseXiaohongshuNote: vi.fn().mockResolvedValue({
        note_id: "65f1a2b3",
        title: "小红书笔记",
        desc: "第一段正文\n第二段正文",
        type: "视频",
        tags: ["AI", "效率"],
        author: {
          nickname: "博主",
          avatar: "https://sns-avatar-qc.xhscdn.com/avatar.jpg",
        },
        images: ["https://sns-img-bd.xhscdn.com/image.jpg"],
        timestamp: 1700000000,
        video_watermarked: true,
      }),
    } as unknown as ReturnType<typeof createWxmpClient>);

    const result = await xiaohongshuProvider.fetchBasic(
      makeContext("https://www.xiaohongshu.com/explore/65f1a2b3"),
    );

    expect(result.metadata).toMatchObject({
      title: "小红书笔记",
      description: "第一段正文\n第二段正文",
      author: "博主",
      authorImageUrl: "https://sns-avatar-qc.xhscdn.com/avatar.jpg",
      publisher: "小红书",
      imageUrl: "https://sns-img-bd.xhscdn.com/image.jpg",
      datePublished: new Date(1700000000 * 1000),
    });
    expect(result.metadata.htmlContent).toContain("<p>第一段正文</p>");
    expect(result.metadata.htmlContent).toContain(
      "https://sns-img-bd.xhscdn.com/image.jpg",
    );
  });
});
