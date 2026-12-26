import { z } from "zod";

import type { VideoCaptionerStatus } from "@karakeep/shared/types/integrations";

import { normalizeVideoCaptionerBaseUrl } from "./config";

const HEALTH_TIMEOUT_MS = 8_000;
const STATUS_TIMEOUT_MS = 8_000;

const zHealthResponse = z.looseObject({
  success: z.boolean(),
  status: z.string(),
});

const zStatusResponse = z.looseObject({
  success: z.boolean().optional(),
  status: z.string().optional(),
  queue_length: z.number().optional(),
  stats: z.record(z.string(), z.unknown()).optional(),
  current_task: z.unknown().nullable().optional(),
  error: z.string().optional(),
});

type FetchLike = typeof fetch;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function responseText(response: Response): Promise<string> {
  return (await response.text().catch(() => "")).trim().slice(0, 300);
}

export async function checkVideoCaptionerOnline(
  rawBaseUrl: string,
  fetchImpl: FetchLike = fetch,
): Promise<VideoCaptionerStatus> {
  const baseUrl = normalizeVideoCaptionerBaseUrl(rawBaseUrl);
  const startedAt = Date.now();

  try {
    const healthResponse = await fetchImpl(`${baseUrl}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    if (!healthResponse.ok) {
      const detail = await responseText(healthResponse);
      throw new Error(
        detail
          ? `健康检查返回 HTTP ${healthResponse.status}: ${detail}`
          : `健康检查返回 HTTP ${healthResponse.status}`,
      );
    }
    const health = zHealthResponse.parse(await healthResponse.json());
    if (!health.success || health.status !== "healthy") {
      throw new Error(`服务未处于 healthy 状态: ${health.status}`);
    }

    let workerStatus: string | null = null;
    let queueLength: number | null = null;
    let stats: Record<string, number> | null = null;
    let statusError: string | null = null;

    try {
      const statusResponse = await fetchImpl(`${baseUrl}/status`, {
        method: "GET",
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      });
      if (!statusResponse.ok) {
        const detail = await responseText(statusResponse);
        throw new Error(
          detail
            ? `状态接口返回 HTTP ${statusResponse.status}: ${detail}`
            : `状态接口返回 HTTP ${statusResponse.status}`,
        );
      }
      const parsed = zStatusResponse.parse(await statusResponse.json());
      workerStatus = parsed.status ?? null;
      queueLength = parsed.queue_length ?? null;
      if (parsed.stats) {
        const numericStats = Object.fromEntries(
          Object.entries(parsed.stats).filter(
            (entry): entry is [string, number] =>
              typeof entry[1] === "number" && Number.isFinite(entry[1]),
          ),
        );
        stats = Object.keys(numericStats).length > 0 ? numericStats : null;
      }
    } catch (error) {
      statusError = `服务健康，但状态接口查询失败：${errorMessage(error)}`;
    }

    return {
      configured: true,
      online: true,
      baseUrl,
      latencyMs: Date.now() - startedAt,
      workerStatus,
      queueLength,
      stats,
      error: statusError,
    };
  } catch (error) {
    return {
      configured: true,
      online: false,
      baseUrl,
      latencyMs: Date.now() - startedAt,
      workerStatus: null,
      queueLength: null,
      stats: null,
      error: errorMessage(error),
    };
  }
}
