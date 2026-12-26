import { describe, expect, it, vi } from "vitest";

import { checkVideoCaptionerOnline } from "./videocaptioner";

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
