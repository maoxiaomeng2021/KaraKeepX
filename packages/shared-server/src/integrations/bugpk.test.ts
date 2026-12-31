import { describe, expect, it, vi } from "vitest";

import { BugPkApiError, BugPkClient, createBugPkClient } from "./bugpk";

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("BugPkClient", () => {
  it("parses a video response and exposes the gateway requestId", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        code: 200,
        msg: "解析成功",
        requestId: "gw_request_123",
        data: {
          type: "video",
          title: "测试视频",
          desc: "测试描述",
          author: { name: "测试作者", id: "author-1", avatar: "" },
          cover: "https://cdn.example/cover.jpg",
          url: "https://cdn.example/video.mp4?signature=secret",
          quality: "1080p",
          duration: 15,
          size: 1024,
          images: [],
          live_photo: [],
          video_backup: [
            {
              label: "720p",
              quality: "720p",
              url: "https://cdn.example/video_720.mp4",
              size: 512,
            },
            { label: "broken", url: "" },
          ],
        },
      }),
    );

    const client = new BugPkClient(
      { baseUrl: "https://api.bugpk.cn/", apiKey: "bp_live_test" },
      fetchMock,
    );
    const result = await client.parseWork("https://b23.tv/abc?x=1");

    const [url, init] = fetchMock.mock.calls[0]!;
    const parsedUrl = new URL(String(url));
    expect(parsedUrl.origin + parsedUrl.pathname).toBe(
      "https://api.bugpk.cn/api/svparse",
    );
    expect(parsedUrl.searchParams.get("url")).toBe("https://b23.tv/abc?x=1");
    expect(parsedUrl.searchParams.get("key")).toBeNull();
    expect(new Headers(init?.headers).get("X-API-Key")).toBe("bp_live_test");
    expect(init?.redirect).toBe("error");

    expect(result).toMatchObject({
      requestId: "gw_request_123",
      type: "video",
      title: "测试视频",
      authorName: "测试作者",
      videoUrl: "https://cdn.example/video.mp4?signature=secret",
      quality: "1080p",
      sizeBytes: 1024,
    });
    expect(result.videoBackup).toHaveLength(1);
    expect(result.videoBackup[0]).toMatchObject({
      url: "https://cdn.example/video_720.mp4",
      label: "720p",
      sizeBytes: 512,
    });
  });

  it("keeps the requestId when the gateway rejects the API key", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          code: -1,
          data: null,
          error: "API Key不能为空",
          requestId: "gw_auth_failed",
        },
        401,
      ),
    );
    const client = createBugPkClient(
      { baseUrl: "https://api.bugpk.cn", apiKey: "wrong" },
      fetchMock,
    );

    const error = await client
      .parseWork("https://www.bilibili.com/video/BV1xx411c7mD")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BugPkApiError);
    expect(error).toMatchObject({
      httpStatus: 401,
      code: -1,
      requestId: "gw_auth_failed",
      retryable: false,
      aborted: false,
    });
  });

  it("treats non-200 business codes and non-object data as failures", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          code: 404,
          msg: "需要登录或作品不可访问",
          data: [],
          requestId: "gw_business_404",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          code: 200,
          msg: "解析成功",
          data: [],
          requestId: "gw_bad_data",
        }),
      );

    const client = createBugPkClient(
      { baseUrl: "https://api.bugpk.cn", apiKey: "bp_live_test" },
      fetchMock,
    );

    await expect(
      client.parseWork("https://xhslink.com/a"),
    ).rejects.toMatchObject({
      code: 404,
      requestId: "gw_business_404",
    });
    await expect(
      client.parseWork("https://xhslink.com/b"),
    ).rejects.toMatchObject({
      message: "BugPk 响应缺少媒体对象",
      requestId: "gw_bad_data",
    });
  });

  it("classifies request timeouts as retryable and caller aborts as cancelled", async () => {
    const timeoutError = new Error("The operation was aborted due to timeout");
    timeoutError.name = "TimeoutError";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(timeoutError)
      .mockRejectedValue(timeoutError);
    const client = createBugPkClient(
      {
        baseUrl: "https://api.bugpk.cn",
        apiKey: "bp_live_test",
        timeoutMs: 1000,
      },
      fetchMock,
    );

    await expect(
      client.parseWork("https://www.bilibili.com/video/BV1"),
    ).rejects.toMatchObject({
      timeout: true,
      retryable: true,
      aborted: false,
    });

    const controller = new AbortController();
    controller.abort();
    await expect(
      client.parseWork("https://www.bilibili.com/video/BV1", {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      aborted: true,
      retryable: false,
    });
  });

  it("accepts any non-auth response to testConnection and reports auth errors", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { code: 400, data: null, error: "非法 URL", requestId: "gw_invalid" },
          400,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            code: -1,
            data: null,
            error: "API Key无效",
            requestId: "gw_forbidden",
          },
          403,
        ),
      );
    const client = createBugPkClient(
      { baseUrl: "https://api.bugpk.cn", apiKey: "bp_live_test" },
      fetchMock,
    );

    await expect(client.testConnection()).resolves.toEqual({
      requestId: "gw_invalid",
    });
    await expect(client.testConnection()).rejects.toMatchObject({
      httpStatus: 403,
      requestId: "gw_forbidden",
      message: expect.stringContaining("鉴权失败"),
    });
  });
});
