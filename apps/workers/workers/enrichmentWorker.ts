import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { eq } from "drizzle-orm";

import { db } from "@karakeep/db";
import {
  bookmarkEnrichments,
  bookmarkWxmpTaskLinks,
} from "@karakeep/db/schema";
import {
  addLogFields,
  createWxmpClient,
  EnrichmentQueue,
  getStoredIntegrationsConfig,
  Stage3Queue,
  uploadFileToMinio,
  wxmpQueueItemFromProfile,
  zEnrichmentRequestSchema,
} from "@karakeep/shared-server";
import type { ZEnrichmentRequest } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { DequeuedJob, getQueueClient } from "@karakeep/shared/queueing";

import { workerStatsCounter } from "../metrics";
import {
  completePipelineStage,
  failPipelineStage,
  skipRemainingPipelineStages,
  startPipelineStage,
  updatePipelineStageProgress,
} from "../pipeline";
import { getBookmarkDetails } from "../workerUtils";
import { withWorkerEventLog, withWorkerTracing } from "../workerTracing";

const WXMP_CONTAINER_DATA_ROOT = "/app/data";
const POLL_INTERVAL_MS = 2_000;

type EnrichmentStatus =
  | "queued"
  | "resolving"
  | "downloading"
  | "uploading"
  | "completed"
  | "failed";

export class EnrichmentWorker {
  static async build() {
    logger.info("Starting enrichment worker ...");
    return (await getQueueClient())!.createRunner<ZEnrichmentRequest>(
      EnrichmentQueue,
      {
        run: withWorkerTracing(
          "enrichmentWorker.run",
          withWorkerEventLog("enrichmentWorker.run", runEnrichment),
        ),
        onComplete: async () => {
          workerStatsCounter.labels("enrichment", "completed").inc();
        },
        onError: async (job) => {
          workerStatsCounter.labels("enrichment", "failed").inc();
          logger.error(
            `[Enrichment][${job.id}] enrichment job failed: ${job.error}`,
          );
        },
      },
      {
        pollIntervalMs: 1_000,
        timeoutSecs: serverConfig.crawler.downloadVideoTimeout + 60,
        concurrency: 1,
        validator: zEnrichmentRequestSchema,
      },
    );
  }
}

async function updateJob(
  jobRowId: string,
  data: {
    status?: EnrichmentStatus;
    progress?: number;
    stage?: string | null;
    wxmpTaskId?: string | null;
    error?: string | null;
    bucket?: string | null;
    objectKey?: string | null;
    fileName?: string | null;
    contentType?: string | null;
    sizeBytes?: number | null;
    sha256?: string | null;
  },
) {
  await db
    .update(bookmarkEnrichments)
    .set(data)
    .where(eq(bookmarkEnrichments.id, jobRowId));
}

async function upsertJobRow(bookmarkId: string, provider: string) {
  const existing = await db.query.bookmarkEnrichments.findFirst({
    where: eq(bookmarkEnrichments.bookmarkId, bookmarkId),
  });
  if (existing) {
    await updateJob(existing.id, {
      status: "resolving",
      progress: 5,
      stage: "resolve_profile",
      wxmpTaskId: null,
      error: null,
      bucket: null,
      objectKey: null,
      fileName: null,
      contentType: null,
      sizeBytes: null,
      sha256: null,
    });
    return existing.id;
  }

  const id = randomUUID();
  await db.insert(bookmarkEnrichments).values({
    id,
    bookmarkId,
    provider,
    status: "resolving",
    progress: 5,
    stage: "resolve_profile",
  });
  return id;
}

function mapWxmpResultPath(resultPath: string): string {
  const outputRoot = path.resolve(serverConfig.integrations.wxmpOutputRoot);
  if (resultPath === outputRoot || resultPath.startsWith(`${outputRoot}/`)) {
    return path.resolve(resultPath);
  }

  const relative = resultPath.startsWith(`${WXMP_CONTAINER_DATA_ROOT}/`)
    ? resultPath.slice(WXMP_CONTAINER_DATA_ROOT.length + 1)
    : resultPath.replace(/^\/+/, "");
  const resolved = path.resolve(outputRoot, relative);
  if (
    resolved !== outputRoot &&
    !resolved.startsWith(`${outputRoot}${path.sep}`)
  ) {
    throw new Error(`wxmp 结果路径超出挂载目录范围: ${resultPath}`);
  }
  return resolved;
}

function contentTypeForPath(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mkv":
      return "video/x-matroska";
    case ".mov":
      return "video/quicktime";
    case ".m4a":
      return "audio/mp4";
    case ".mp3":
      return "audio/mpeg";
    default:
      return "application/octet-stream";
  }
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("enrichment aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function runEnrichment(job: DequeuedJob<ZEnrichmentRequest>) {
  const { bookmarkId, provider, pipelineRunId } = job.data;
  const jobRowId = await upsertJobRow(bookmarkId, provider);
  addLogFields<"enrichmentWorker.run">({
    "bookmark.id": bookmarkId,
    "enrichment.provider": provider,
  });

  try {
    if (pipelineRunId) {
      await startPipelineStage({
        runId: pipelineRunId,
        stage: 2,
        attempt: job.runNumber + 1,
        progress: 5,
      });
    }
    if (provider !== "wechat-channels") {
      throw new Error(`不支持的 enrichment provider: ${provider}`);
    }

    const { url, userId } = await getBookmarkDetails(bookmarkId);
    const integrations = await getStoredIntegrationsConfig(db);
    if (!integrations.wxmp) {
      throw new Error("wxmp 尚未在管理员页面配置");
    }
    if (!integrations.minio) {
      throw new Error("MinIO 尚未在管理员页面配置");
    }

    const wxmp = createWxmpClient(integrations.wxmp);
    const profile = await wxmp.resolveVideoProfile(url);
    const queueItem = wxmpQueueItemFromProfile(profile);
    if (!queueItem) {
      throw new Error("wxmp 没有返回可下载的视频地址");
    }

    let wxmpTaskId: string | undefined = (
      await wxmp.enqueueDownload(queueItem)
    )[0];
    if (!wxmpTaskId) {
      const queue = await wxmp.getQueueRaw();
      const existing = queue.tasks.find(
        (task) =>
          (queueItem.work_id && task.work_id === queueItem.work_id) ||
          (queueItem.url && task.url === queueItem.url),
      );
      wxmpTaskId = existing?.id;
    }
    if (!wxmpTaskId) {
      throw new Error("wxmp 队列没有返回 taskId");
    }

    await db
      .insert(bookmarkWxmpTaskLinks)
      .values({
        wxmpTaskId: String(wxmpTaskId),
        bookmarkId,
        provider,
      })
      .onConflictDoUpdate({
        target: bookmarkWxmpTaskLinks.wxmpTaskId,
        set: { bookmarkId, provider },
      });

    await updateJob(jobRowId, {
      status: "downloading",
      progress: 20,
      stage: "wxmp_queue",
      wxmpTaskId,
    });
    if (pipelineRunId) {
      await updatePipelineStageProgress({
        runId: pipelineRunId,
        stage: 2,
        progress: 20,
        outputJson: { wxmpTaskId },
      });
    }
    addLogFields<"enrichmentWorker.run">({ "wxmp.task_id": wxmpTaskId });

    const deadline =
      Date.now() + serverConfig.crawler.downloadVideoTimeout * 1000;
    let completedTask:
      | Awaited<ReturnType<typeof wxmp.getQueueRaw>>["tasks"][number]
      | null = null;

    while (Date.now() < deadline) {
      job.abortSignal.throwIfAborted();
      const queue = await wxmp.getQueueRaw();
      const task = queue.tasks.find((candidate) => candidate.id === wxmpTaskId);
      if (!task) {
        await sleep(POLL_INTERVAL_MS, job.abortSignal);
        continue;
      }

      if (task.status === "failed" || task.status === "cancelled") {
        throw new Error(`wxmp 下载失败: ${task.error ?? task.status}`);
      }
      if (task.status === "skipped") {
        throw new Error("wxmp 跳过了下载（重复任务或没有可下载内容）");
      }
      if (task.status === "completed") {
        completedTask = task;
        break;
      }

      const downloadProgress = Math.max(
        20,
        Math.min(85, 20 + Math.round((task.progress ?? 0) * 0.65)),
      );
      await updateJob(jobRowId, {
        status: "downloading",
        progress: downloadProgress,
        stage: task.status,
      });
      if (pipelineRunId) {
        await updatePipelineStageProgress({
          runId: pipelineRunId,
          stage: 2,
          progress: downloadProgress,
        });
      }
      await sleep(POLL_INTERVAL_MS, job.abortSignal);
    }

    if (!completedTask) {
      throw new Error("等待 wxmp 下载超时");
    }
    if (!completedTask.result?.path) {
      throw new Error("wxmp 任务完成但没有返回文件路径");
    }

    const localPath = mapWxmpResultPath(completedTask.result.path);
    const stats = await fs.promises.stat(localPath);
    if (!stats.isFile()) {
      throw new Error(`wxmp 结果不是文件: ${localPath}`);
    }
    const sha256 = await sha256File(localPath);
    const contentType = contentTypeForPath(localPath);
    const fileName = path.basename(localPath);
    const objectKey = `wechat-channels/${bookmarkId}/${fileName}`;

    await updateJob(jobRowId, {
      status: "uploading",
      progress: 90,
      stage: "minio_upload",
    });
    if (pipelineRunId) {
      await updatePipelineStageProgress({
        runId: pipelineRunId,
        stage: 2,
        progress: 90,
      });
    }
    addLogFields<"enrichmentWorker.run">({
      "enrichment.status": "uploading",
    });

    await uploadFileToMinio({
      config: integrations.minio,
      filePath: localPath,
      objectKey,
      contentType,
      sha256,
    });

    await updateJob(jobRowId, {
      status: "completed",
      progress: 100,
      stage: "done",
      error: null,
      bucket: integrations.minio.bucket,
      objectKey,
      fileName,
      contentType,
      sizeBytes: stats.size,
      sha256,
    });
    addLogFields<"enrichmentWorker.run">({
      "enrichment.status": "completed",
    });
    logger.info(
      `[Enrichment][${job.id}] Uploaded ${fileName} to ${integrations.minio.bucket}/${objectKey} (${stats.size} bytes)`,
    );

    if (pipelineRunId) {
      await completePipelineStage({
        runId: pipelineRunId,
        stage: 2,
        output: {
          wxmpTaskId,
          bucket: integrations.minio.bucket,
          objectKey,
          fileName,
          sizeBytes: stats.size,
          sha256,
          contentType,
        },
      });
    }

    if (integrations.videocaptioner) {
      try {
        await Stage3Queue.enqueue(
          {
            bookmarkId,
            provider: "videocaptioner-rpc",
            pipelineRunId,
          },
          {
            priority: job.priority,
            groupId: userId,
            idempotencyKey: `stage3:${bookmarkId}:${job.id}`,
          },
        );
        logger.info(
          `[Enrichment][${job.id}] Enqueued Stage 3 VideoCaptioner RPC job for bookmark ${bookmarkId}`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error(
          `[Enrichment][${job.id}] Failed to enqueue Stage 3 job for bookmark ${bookmarkId}: ${message}`,
        );
        await updateJob(jobRowId, {
          stage: "stage3_enqueue_failed",
          error: `阶段三入队失败: ${message}`,
        });
        if (pipelineRunId) {
          await failPipelineStage({
            runId: pipelineRunId,
            stage: 2,
            error,
          }).catch(() => undefined);
        }
        throw new Error(`阶段三入队失败: ${message}`);
      }
    } else if (pipelineRunId) {
      await skipRemainingPipelineStages({
        runId: pipelineRunId,
        fromStage: 3,
        reason: "VideoCaptioner RPC 未配置，已跳过阶段 3/4",
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pipelineRunId) {
      await failPipelineStage({
        runId: pipelineRunId,
        stage: 2,
        error,
      }).catch(() => undefined);
    }
    await updateJob(jobRowId, {
      status: "failed",
      error: message,
      stage: "failed",
    }).catch(() => undefined);
    addLogFields<"enrichmentWorker.run">({
      "enrichment.status": "failed",
    });
    throw error;
  }
}
