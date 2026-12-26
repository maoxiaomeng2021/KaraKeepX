import { describe, expect, it, vi } from "vitest";

import {
  checkVideoCaptionerOnline,
  createVideoCaptionerUrlTask,
  fetchVideoCaptionerFile,
  getVideoCaptionerTask,
} from "./videocaptioner";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("checkVideoCaptionerOnline", () => {
  it("checks /health and enriches from /status", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ success: true, status: "healthy" }))
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          status: "idle",
          queue_length: 2,
          stats: { total: 4, completed: 2, queued: 2 },
        }),
      );

    const result = await checkVideoCaptionerOnline(
      "http://192.168.1.10:5055/",
      fetchMock,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://192.168.1.10:5055/health",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://192.168.1.10:5055/status",
    );
    expect(result).toMatchObject({
      configured: true,
      online: true,
      baseUrl: "http://192.168.1.10:5055",
      workerStatus: "idle",
      queueLength: 2,
      stats: { total: 4, completed: 2, queued: 2 },
      error: null,
    });
    expect(result.latencyMs).toEqual(expect.any(Number));
  });

  it("stays online with a warning when /status fails", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ success: true, status: "healthy" }))
      .mockResolvedValueOnce(new Response("boom", { status: 503 }));

    const result = await checkVideoCaptionerOnline(
      "http://192.168.1.10:5055",
      fetchMock,
    );

    expect(result).toMatchObject({
      online: true,
      workerStatus: null,
      queueLength: null,
      stats: null,
    });
    expect(result.error).toContain("503");
  });

  it("reports offline when /health fails", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("connection refused"));

    const result = await checkVideoCaptionerOnline(
      "http://192.168.1.10:5055",
      fetchMock,
    );

    expect(result).toMatchObject({
      configured: true,
      online: false,
      workerStatus: null,
      queueLength: null,
      stats: null,
    });
    expect(result.error).toContain("connection refused");
  });
});

describe("VideoCaptioner task helpers", () => {
  it("creates a URL task with traceId and parses the returned task", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        task_id: 7,
        task: {
          task_id: 7,
          state: "queued",
          trace_id: "karakeep:stage3:bookmark-1",
          source_url: "http://minio.local/object",
        },
      }),
    );

    const result = await createVideoCaptionerUrlTask(
      {
        baseUrl: "http://192.168.1.10:5055/",
        url: "http://minio.local/object?signature=x",
        traceId: "karakeep:stage3:bookmark-1",
        language: "zh",
      },
      fetchMock,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://192.168.1.10:5055/api/tasks",
    );
    const request = fetchMock.mock.calls[0]?.[1];
    expect(request?.method).toBe("POST");
    expect(JSON.parse(String(request?.body))).toEqual({
      url: "http://minio.local/object?signature=x",
      traceId: "karakeep:stage3:bookmark-1",
      language: "zh",
    });
    expect(result.taskId).toBe(7);
    expect(result.task.state).toBe("queued");
  });

  it("queries a task and surfaces terminal state fields", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        task: {
          task_id: 7,
          state: "completed",
          current_progress: 10000,
          trace_id: "trace-7",
          video_path: "/app/data/video.mp4",
          audio_path: "/app/data/video.audio.wav",
          raw_subtitle_path: "/app/data/video.raw.srt",
        },
      }),
    );

    const task = await getVideoCaptionerTask(
      "http://192.168.1.10:5055",
      7,
      fetchMock,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://192.168.1.10:5055/api/tasks/7",
    );
    expect(task).toMatchObject({
      task_id: 7,
      state: "completed",
      current_progress: 10000,
      trace_id: "trace-7",
      audio_path: "/app/data/video.audio.wav",
    });
  });

  it("downloads a task file and reports HTTP failures", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("srt", { status: 200 }))
      .mockResolvedValueOnce(new Response("missing", { status: 404 }));

    const ok = await fetchVideoCaptionerFile(
      "http://192.168.1.10:5055",
      7,
      "raw_subtitle_path",
      fetchMock,
    );
    expect(await ok.text()).toBe("srt");

    await expect(
      fetchVideoCaptionerFile(
        "http://192.168.1.10:5055",
        7,
        "audio_path",
        fetchMock,
      ),
    ).rejects.toThrow("404");
  });
});
