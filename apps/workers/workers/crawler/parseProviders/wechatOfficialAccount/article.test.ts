import { describe, expect, it } from "vitest";

import {
  extractWechatArticleBodyHtml,
  rewriteWechatLocalMedia,
} from "./article";

describe("WeChat article media helpers", () => {
  it("extracts the article body from the localized HTML wrapper", () => {
    const body = extractWechatArticleBodyHtml(`
      <!doctype html>
      <html><head><style>body { color: red; }</style></head>
      <body>
        <h1>文章标题</h1>
        <div id="js_content"><p>正文</p><img src="media/img_001.png"></div>
      </body></html>
    `);

    expect(body).toContain("<p>正文</p>");
    expect(body).toContain('src="media/img_001.png"');
    expect(body).not.toContain("<style>");
    expect(body).not.toContain("<h1>");
  });

  it("rewrites local media references to Karakeep asset URLs", () => {
    const assets = new Map([
      ["img_001.png", "image-asset"],
      ["video_1.mp4", "video-asset"],
    ]);
    const result = rewriteWechatLocalMedia(
      [
        "![图](media/img_001.png)",
        '<video controls src="./media/video_1.mp4"></video>',
        '<img src="https://cdn.example.com/media/img_001.png">',
      ].join("\n"),
      assets,
    );

    expect(result).toContain("![图](/api/assets/image-asset)");
    expect(result).toContain('src="/api/assets/video-asset"');
    expect(result).toContain('src="https://cdn.example.com/media/img_001.png"');
  });
});
