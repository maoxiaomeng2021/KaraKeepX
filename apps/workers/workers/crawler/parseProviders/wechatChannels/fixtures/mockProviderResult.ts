import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { ParseProviderResult } from "../../types";
import type { WechatChannelsFeedResponse } from "../index";
import { mapWechatChannelsFeedResponse } from "../index";

const fixtureDir = fileURLToPath(new URL(".", import.meta.url));

export function loadWechatChannelsAnonymousFixture(): WechatChannelsFeedResponse {
  return JSON.parse(
    readFileSync(`${fixtureDir}/anonymous-feed-response.json`, "utf8"),
  ) as WechatChannelsFeedResponse;
}

/**
 * Stage-1 effect fixture: anonymous metadata comes from the recorded response
 * shape, while the enhanced summary and binary media are deliberately mocked.
 */
export function buildMockWechatChannelsProviderResult(): ParseProviderResult {
  const base = mapWechatChannelsFeedResponse(
    loadWechatChannelsAnonymousFixture(),
  );

  return {
    ...base,
    metadata: {
      ...base.metadata,
      summary:
        "阶段 1 mock 摘要：验证标题、摘要、作者、封面和视频资源能绑定到同一个 Karakeep 书签。",
    },
    assets: [
      {
        kind: "bannerImage",
        fileName: "mock-cover.jpg",
        contentType: "image/jpeg",
        data: readFileSync(`${fixtureDir}/mock-cover.jpg`),
      },
      {
        kind: "video",
        fileName: "mock-wechat-channels.mp4",
        contentType: "video/mp4",
        data: readFileSync(`${fixtureDir}/mock-video.mp4`),
      },
    ],
  };
}
