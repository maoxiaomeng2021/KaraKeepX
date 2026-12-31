import { describe, expect, it } from "vitest";

import { sanitizeWechatArticleHtml } from "./articleHtml";

const PAGE_URL = "https://mp.weixin.qq.com/s/example";

describe("sanitizeWechatArticleHtml", () => {
  it("removes executable markup, hidden nodes and dangerous URLs", () => {
    const result = sanitizeWechatArticleHtml(
      `
        <section>
          <script>alert("xss")</script>
          <style>.x { display: none }</style>
          <p onclick="steal()">这是一段足够长的公众号正文内容。</p>
          <p style="display: none">隐藏的推广内容</p>
          <p hidden>也隐藏</p>
          <iframe src="https://evil.example/frame"></iframe>
          <a href="javascript:alert(1)">坏链接</a>
          <a href="/relative/link">相对链接</a>
        </section>
      `,
      PAGE_URL,
    );

    expect(result.readable).toBe(true);
    expect(result.html).toContain("这是一段足够长的公众号正文内容。");
    expect(result.html).not.toContain("alert");
    expect(result.html).not.toContain("隐藏的推广内容");
    expect(result.html).not.toContain("也隐藏");
    expect(result.html).not.toContain("iframe");
    expect(result.html).not.toContain("javascript:");
    expect(result.html).not.toContain("onclick");
    expect(result.html).not.toContain("display:none");
    expect(result.html).toContain(
      'href="https://mp.weixin.qq.com/relative/link"',
    );
    expect(result.html).toContain('rel="noopener noreferrer"');
  });

  it("normalizes WeChat lazy images and keeps local asset URLs relative", () => {
    const result = sanitizeWechatArticleHtml(
      `
        <div id="js_content">
          <p>图文正文内容，用来测试图片归一化。</p>
          <img data-src="//mmbiz.qpic.cn/a.jpg" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
          <img data-src="/api/assets/img_001.png">
          <img data-src="http://mmbiz.qpic.cn/b.jpg">
        </div>
      `,
      PAGE_URL,
    );

    expect(result.readable).toBe(true);
    expect(result.imageCount).toBe(3);
    expect(result.html).toContain('src="https://mmbiz.qpic.cn/a.jpg"');
    expect(result.html).toContain('src="/api/assets/img_001.png"');
    expect(result.html).toContain('src="https://mmbiz.qpic.cn/b.jpg"');
    expect(result.html).toContain('referrerpolicy="no-referrer"');
  });

  it("does not invent asset URLs for local media that was not rewritten", () => {
    const result = sanitizeWechatArticleHtml(
      `<p>正文</p><img data-src="media/unresolved.png">`,
      PAGE_URL,
    );

    expect(result.html).toContain(
      'src="https://mp.weixin.qq.com/s/media/unresolved.png"',
    );
  });

  it("marks empty or boilerplate-only bodies as unavailable", () => {
    const result = sanitizeWechatArticleHtml(
      `<script>only()</script><p style="display:none">隐藏</p><p>短</p>`,
      PAGE_URL,
    );

    expect(result.readable).toBe(false);
    expect(result.textLength).toBeLessThan(10);
    expect(result.mediaCount).toBe(0);
  });

  it("keeps a media-only article readable", () => {
    const result = sanitizeWechatArticleHtml(
      `<img data-src="/api/assets/image-asset">`,
      PAGE_URL,
    );

    expect(result.readable).toBe(true);
    expect(result.imageCount).toBe(1);
    expect(result.html).toContain('src="/api/assets/image-asset"');
  });
});
