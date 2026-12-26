import { describe, expect, it, vi } from "vitest";

import { WxmpClient, wxmpQueueItemFromProfile } from "./wxmp";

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

describe("WxmpClient", () => {
  it("logs in and sanitizes queue tasks", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true }, 200, {
          "set-cookie": "wmp_session=session-token; Path=/; HttpOnly",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          tasks: [
            {
              id: "task-1",
              work_id: "work-1",
              title: "测试视频",
              author: "测试作者",
              status: "downloading",
              progress: 42,
              downloaded: "1.2MB",
              total: "3.0MB",
              speed: "300KB/s",
              url: "https://private.example/video.mp4?token=secret",
              decrypt_key: "secret-key",
              result: null,
              updated_at: 1798185720,
            },
          ],
        }),
      );

    const client = new WxmpClient(
      {
        baseUrl: "http://wxmp.local:5200/",
        username: "admin",
        password: "password",
      },
      fetchMock,
    );

    const result = await client.listQueueTasks();

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://wxmp.local:5200/api/admin/login",
      expect.objectContaining({ method: "POST" }),
    );
    const queueCall = fetchMock.mock.calls[1]!;
    expect(queueCall[0]).toBe(
      "http://wxmp.local:5200/api/channels/queue?status=all",
    );
    expect(new Headers(queueCall[1]?.headers).get("Cookie")).toBe(
      "wmp_session=session-token",
    );
    expect(result).toMatchObject({
      configured: true,
      connected: true,
      error: null,
      summary: { total: 1, downloading: 1 },
    });
    expect(result.tasks[0]).toMatchObject({
      id: "task-1",
      status: "downloading",
      progress: 42,
      fileName: null,
    });
    expect(JSON.stringify(result)).not.toContain("private.example");
    expect(JSON.stringify(result)).not.toContain("secret-key");
  });

  it("paginates tasks after sorting while keeping the full summary", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true }, 200, {
          "set-cookie": "wmp_session=session-token; Path=/",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          tasks: [
            { id: "task-old", status: "completed", updated_at: 100 },
            { id: "task-new", status: "completed", updated_at: 300 },
            { id: "task-mid", status: "failed", updated_at: 200 },
          ],
        }),
      );

    const client = new WxmpClient(
      {
        baseUrl: "http://wxmp.local:5200",
        username: "admin",
        password: "password",
      },
      fetchMock,
    );

    const result = await client.listQueueTasks({ page: 2, pageSize: 1 });

    expect(result).toMatchObject({
      page: 2,
      pageSize: 1,
      total: 3,
      totalPages: 3,
      summary: { total: 3, completed: 2, failed: 1 },
    });
    expect(result.tasks.map((task) => task.id)).toEqual(["task-mid"]);
  });

  it("calls WeChat article, Bilibili and Xiaohongshu helper endpoints", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true }, 200, {
          "set-cookie": "wmp_session=session-token; Path=/",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ task_id: "url_1" }))
      .mockResolvedValueOnce(
        jsonResponse({
          status: "completed",
          results: [
            {
              title: "文章",
              success: true,
              path: "/app/data/articles_full/公众号/文章",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          type: "single",
          id: "BV1vXStz5Ecg",
          title: "Bilibili 视频",
          cover: "//i0.hdslb.com/cover.jpg",
          author: "UP 主",
          page_count: 1,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ task_started: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          history: [
            {
              title: "Bilibili 视频",
              bvid: "BV1vXStz5Ecg",
              path: "/app/data/bilibili_downloads/video.mp4",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          note_id: "note-1",
          title: "小红书笔记",
          desc: "笔记正文",
          type: "图文",
          author: { nickname: "博主", avatar: "https://example.com/a.jpg" },
          images: ["https://example.com/image.jpg"],
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ task_id: "xhs_1" }))
      .mockResolvedValueOnce(
        jsonResponse({
          status: "completed",
          results: [
            {
              title: "小红书笔记",
              success: true,
              path: "/app/data/xhs_downloads/note-1",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          history: [
            {
              note_id: "note-1",
              title: "小红书笔记",
              success: true,
              path: "/app/data/xhs_downloads/note-1",
            },
          ],
        }),
      );

    const client = new WxmpClient(
      {
        baseUrl: "http://wxmp.local:5200",
        username: "admin",
        password: "password",
      },
      fetchMock,
    );

    const articleStart = await client.startWechatArticleDownload(
      "https://mp.weixin.qq.com/s/test",
    );
    const articleStatus = await client.getWechatArticleDownloadStatus(
      articleStart.taskId,
    );
    const bili = await client.detectBilibiliUrl(
      "https://www.bilibili.com/video/BV1vXStz5Ecg",
    );
    await client.startBilibiliDownload(
      "https://www.bilibili.com/video/BV1vXStz5Ecg",
    );
    const biliHistory = await client.listBilibiliHistory();
    const xhs = await client.parseXiaohongshuNote(
      "https://www.xiaohongshu.com/explore/note-1",
    );
    const xhsStart = await client.startXiaohongshuDownload(
      "https://www.xiaohongshu.com/explore/note-1",
    );
    const xhsStatus = await client.getXiaohongshuDownloadStatus(
      xhsStart.taskId,
    );
    const xhsHistory = await client.listXiaohongshuHistory();

    expect(articleStart.taskId).toBe("url_1");
    expect(articleStatus.results?.[0]?.path).toContain("articles_full");
    expect(bili).toMatchObject({
      type: "single",
      id: "BV1vXStz5Ecg",
      title: "Bilibili 视频",
    });
    expect(biliHistory[0]?.bvid).toBe("BV1vXStz5Ecg");
    expect(xhs).toMatchObject({
      note_id: "note-1",
      title: "小红书笔记",
      type: "图文",
    });
    expect(xhsStatus.results?.[0]?.path).toContain("xhs_downloads");
    expect(xhsHistory[0]?.note_id).toBe("note-1");
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://wxmp.local:5200/api/articles/download-url",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      new Headers(fetchMock.mock.calls[9]?.[1]?.headers).get("Cookie"),
    ).toBe("wmp_session=session-token");
  });

  it("passes the selected Bilibili page to the single-video download endpoint", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true }, 200, {
          "set-cookie": "wmp_session=session-token; Path=/",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ message: "下载已启动", task_started: true }),
      );

    const client = new WxmpClient(
      {
        baseUrl: "http://wxmp.local:5200",
        username: "admin",
        password: "password",
      },
      fetchMock,
    );

    await client.startBilibiliDownload(
      "https://www.bilibili.com/video/BV1vXStz5Ecg/?p=2",
      [2],
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://wxmp.local:5200/api/bilibili/download-single",
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      url: "https://www.bilibili.com/video/BV1vXStz5Ecg/?p=2",
      pages: [2],
    });
  });

  it("re-authenticates once after a 401", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true }, 200, {
          "set-cookie": "wmp_session=first-session; Path=/",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ error: "expired" }, 401))
      .mockResolvedValueOnce(
        jsonResponse({ ok: true }, 200, {
          "set-cookie": "wmp_session=second-session; Path=/",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    const client = new WxmpClient(
      {
        baseUrl: "http://wxmp.local:5200",
        username: "admin",
        password: "password",
      },
      fetchMock,
    );

    await client.testConnection();

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "http://wxmp.local:5200/api/admin/me",
    );
  });

  it("builds a queue item from the wxmp profile shape", () => {
    const item = wxmpQueueItemFromProfile({
      data: {
        authorInfo: { nickname: "测试作者" },
        feedInfo: {
          description: "测试描述",
          videoUrl: "https://cdn.example/video.mp4",
          h264VideoInfo: { videoUrl: "https://cdn.example/h264.mp4" },
          h265VideoInfo: { videoUrl: "https://cdn.example/h265.mp4" },
          createtime: 1798114989,
        },
      },
    });

    expect(item).toMatchObject({
      url: "https://cdn.example/video.mp4",
      video_url_h264: "https://cdn.example/h264.mp4",
      description: "测试描述",
      author: "测试作者",
      quality: "raw",
    });
  });
});
