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
