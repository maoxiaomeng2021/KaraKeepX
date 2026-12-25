import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CrawlContext } from "../../common";
import { ParseProviderRegistry } from "../registry";
import { DEFAULT_PARSE_PROVIDER_RULES } from "../rules";

vi.mock("../../../../network", () => ({ fetchWithProxy: vi.fn() }));

import { fetchWithProxy } from "../../../../network";
import { buildMockWechatChannelsBookmark } from "./fixtures/mockBookmark";
import {
  buildMockWechatChannelsProviderResult,
  loadWechatChannelsAnonymousFixture,
} from "./fixtures/mockProviderResult";
import {
  extractWechatChannelsShortUri,
  fetchWechatChannelsAnonymousFeed,
  generateWechatChannelsRid,
  mapWechatChannelsFeedResponse,
  wechatChannelsProvider,
  zWechatChannelsFeedResponse,
} from "./index";

const makeContext = (url: string): CrawlContext =>
  ({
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
  }) as unknown as CrawlContext;

describe("WeChat Channels URL parsing", () => {
  it("extracts the short URI from both share and preview URLs", () => {
    expect(
      extractWechatChannelsShortUri("https://weixin.qq.com/sph/AJOPC6yNtI"),
    ).toBe("AJOPC6yNtI");
    expect(
      extractWechatChannelsShortUri(
        "https://channels.weixin.qq.com/finder-preview/pages/sph?id=AJOPC6yNtI",
      ),
    ).toBe("AJOPC6yNtI");
    expect(
      extractWechatChannelsShortUri("https://example.com/sph/abc"),
    ).toBeNull();
    expect(
      extractWechatChannelsShortUri(
        "https://channels.weixin.qq.com/finder-preview/pages/sph?id=bad id",
      ),
    ).toBeNull();
  });

  it("generates a preview API request id", () => {
    expect(generateWechatChannelsRid(0)).toMatch(/^0-[0-9a-f]{8}$/);
  });
});

describe("WeChat Channels anonymous feed mapping", () => {
  it("constructs Karakeep link metadata from the anonymous response", () => {
    const result = mapWechatChannelsFeedResponse(
      loadWechatChannelsAnonymousFixture(),
    );

    expect(result.metadata).toMatchObject({
      title: "Mock 视频号：给 AI Agent 的解析 Provider 演示",
      description:
        "Mock 视频号：给 AI Agent 的解析 Provider 演示\n#Karakeep #ParseProvider",
      author: "示例作者",
      authorImageUrl: "https://wx.qlogo.cn/finderhead/ver_1/mock-author/0",
      publisher: "微信视频号",
      imageUrl: "https://finder.video.qq.com/251/20304/stodownload?mock=cover",
      favicon:
        "https://res.wx.qq.com/t/wx_fed/finder/web/finder-preview/res/favicon.svg",
    });
    expect(result.metadata.datePublished).toEqual(new Date(1798114989 * 1000));
  });

  it("posts the documented anonymous request and returns mapped metadata", async () => {
    const fixture = loadWechatChannelsAnonymousFixture();
    vi.mocked(fetchWithProxy).mockResolvedValue({
      status: 201,
      json: async () => fixture,
    } as unknown as Awaited<ReturnType<typeof fetchWithProxy>>);

    const ctx = makeContext("https://weixin.qq.com/sph/AJOPC6yNtI");
    const response = await fetchWechatChannelsAnonymousFeed("AJOPC6yNtI", ctx);
    expect(response).toEqual(zWechatChannelsFeedResponse.parse(fixture));

    const [calledUrl, calledOptions, calledProxy] =
      vi.mocked(fetchWithProxy).mock.calls[0]!;
    const parsedUrl = new URL(calledUrl);
    expect(parsedUrl.origin).toBe("https://channels.weixin.qq.com");
    expect(parsedUrl.pathname).toBe("/finder-preview/api/feed/get_feed_info");
    expect(parsedUrl.searchParams.get("_rid")).toMatch(
      /^[0-9a-f]+-[0-9a-f]{8}$/,
    );
    expect(parsedUrl.searchParams.get("_pageUrl")).toBe(
      "https://channels.weixin.qq.com/finder-preview/pages/sph",
    );
    expect(calledOptions?.method).toBe("POST");
    expect(JSON.parse(String(calledOptions?.body))).toEqual({
      baseReq: { generalToken: "" },
      shortUri: "AJOPC6yNtI",
    });
    expect(calledProxy).toEqual(ctx.runProxy);
  });

  it("rejects non-zero API error codes", () => {
    expect(() =>
      mapWechatChannelsFeedResponse({
        errCode: -1,
        errMsg: "expired",
      }),
    ).toThrow("errCode=-1");
  });
});

describe("WeChat Channels provider registration and mock effect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves the configured rule to the registered provider", () => {
    const registry = new ParseProviderRegistry({
      rules: DEFAULT_PARSE_PROVIDER_RULES,
      providers: [wechatChannelsProvider],
    });

    const resolved = registry.resolve("https://weixin.qq.com/sph/AJOPC6yNtI");
    expect(resolved?.provider.id).toBe("wechat-channels");
    expect(resolved?.rule.id).toBe("wechat-channels");
  });

  it("builds a schema-valid Karakeep link bookmark with mock video and enrichment results", () => {
    const result = buildMockWechatChannelsProviderResult();
    const bookmark = buildMockWechatChannelsBookmark();

    expect(
      result.assets
        ?.find((asset) => asset.kind === "video")
        ?.data.includes(Buffer.from("ftyp")),
    ).toBe(true);
    expect(bookmark.content.type).toBe("link");
    if (bookmark.content.type !== "link") {
      throw new Error("expected a link bookmark");
    }
    expect(bookmark.content).toMatchObject({
      url: "https://weixin.qq.com/sph/AJOPC6yNtI",
      title: "Mock 视频号：给 AI Agent 的解析 Provider 演示",
      author: "示例作者",
      authorImageUrl: "https://wx.qlogo.cn/finderhead/ver_1/mock-author/0",
      imageAssetId: "mock-banner-asset",
      videoAssetId: "mock-video-asset",
      crawlStatus: "success",
      readerViewStatus: "unavailable",
      preferredPreview: "overview",
    });
    expect(bookmark.summary).toContain("阶段 1 mock 摘要");
    expect(bookmark.assets.map((asset) => asset.assetType)).toEqual([
      "bannerImage",
      "video",
    ]);
    expect(
      bookmark.assets.find((asset) => asset.assetType === "video")?.size,
    ).toBeGreaterThan(0);
  });
});
