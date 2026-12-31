import { describe, expect, it, vi } from "vitest";

import {
  checkVideoCaptionerOnline,
  createVideoCaptionerUploadTask,
  createVideoCaptionerUrlTask,
  fetchVideoCaptionerFile,
  fetchVideoCaptionerTaskPage,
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

  it("uploads a local video to the RPC service with traceId", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        tasks: [
          {
            task_id: 9,
            state: "queued",
            trace_id: "karakeep:stage3:bookmark-1",
          },
        ],
      }),
    );

    const result = await createVideoCaptionerUploadTask(
      {
        baseUrl: "http://192.168.1.10:5055/",
        file: Buffer.from("video-bytes"),
        fileName: "stage3-source.mp4",
        contentType: "video/mp4",
        traceId: "karakeep:stage3:bookmark-1",
        language: "zh",
      },
      fetchMock,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://192.168.1.10:5055/api/tasks/upload",
    );
    const request = fetchMock.mock.calls[0]?.[1];
    expect(request?.method).toBe("POST");
    expect(request?.body).toBeInstanceOf(FormData);
    const form = request?.body as FormData;
    expect(form.get("traceId")).toBe("karakeep:stage3:bookmark-1");
    expect(form.get("language")).toBe("zh");
    expect(form.getAll("files")).toHaveLength(1);
    expect(result.taskId).toBe(9);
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

  it("lists paginated RPC tasks without exposing presigned source URLs", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        page: 2,
        page_size: 2,
        pages: 4,
        total: 7,
        queue_length: 1,
        processing_count: 1,
        stats: { total: 7, completed: 5, running: 1, queued: 1 },
        tasks: [
          {
            task_id: 15,
            state: "failed",
            current_progress: 3400,
            current_message: "任务失败",
            error: "transcribe failed",
            trace_id: "karakeep:stage3:bookmark-1",
            source_type: "url",
            source_url: "http://minio.local/video.mp4?X-Amz-Signature=secret",
            created_at: "2026-12-26T10:07:17.807",
            started_at: "2026-12-26T10:07:17.918",
            completed_at: "2026-12-26T10:07:25.584",
            video_path: "/app/video.mp4",
            audio_path: "/app/audio.wav",
            raw_subtitle_path: "/app/raw.srt",
            summary: "  a useful summary  ",
          },
        ],
      }),
    );

    const result = await fetchVideoCaptionerTaskPage(
      "http://192.168.1.10:5055/",
      { page: 2, pageSize: 2 },
      fetchMock,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://192.168.1.10:5055/api/tasks?page=2&page_size=2",
    );
    expect(result).toMatchObject({
      configured: true,
      connected: true,
      page: 2,
      pageSize: 2,
      total: 7,
      totalPages: 4,
      queueLength: 1,
      processingCount: 1,
      stats: { total: 7, completed: 5, running: 1, queued: 1 },
    });
    expect(result.tasks[0]).toMatchObject({
      taskId: 15,
      state: "failed",
      progress: 34,
      traceId: "karakeep:stage3:bookmark-1",
      bookmarkId: "bookmark-1",
      hasVideo: true,
      hasAudio: true,
      hasRawSubtitle: true,
      hasSummary: true,
      summaryPreview: "a useful summary",
      asrEmpty: false,
    });
    expect(JSON.stringify(result)).not.toContain("X-Amz-Signature");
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
