import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { and, eq, like } from "drizzle-orm";

import { db } from "@karakeep/db";
import {
  AssetTypes,
  assets,
  bookmarkEnrichments,
  bookmarkStage3Jobs,
  bookmarks,
} from "@karakeep/db/schema";
import {
  addLogFields,
  ASSET_TYPES,
  createPresignedMinioGetUrl,
  createVideoCaptionerUploadTask,
  createVideoCaptionerUrlTask,
  fetchVideoCaptionerFile,
  getStoredIntegrationsConfig,
  getVideoCaptionerTask,
  newAssetId,
  OpenAIQueue,
  QuotaService,
  readAsset,
  saveAssetFromFile,
  silentDeleteAsset,
  Stage3Queue,
  zStage3RequestSchema,
} from "@karakeep/shared-server";
import type {
  VideoCaptionerFileField,
  VideoCaptionerTask,
  ZStage3Request,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { DequeuedJob, getQueueClient } from "@karakeep/shared/queueing";

import { workerStatsCounter } from "../metrics";
import {
  completePipelineStage,
  failPipelineStage,
  startPipelineStage,
  updatePipelineStageProgress,
} from "../pipeline";
import { withWorkerEventLog, withWorkerTracing } from "../workerTracing";

const STAGE3_TRACE_PREFIX = "karakeep:stage3:";
const STAGE3_MIN_TIMEOUT_SEC = 30 * 60;
const RPC_POLL_INTERVAL_MS = 2_000;
const RPC_PRESIGN_TTL_SEC = 3_600;

type Stage3JobStatus =
  | "queued"
  | "submitting"
  | "processing"
  | "downloading"
  | "enriching"
  | "completed"
  | "failed";

interface PersistedArtifact {
  kind: "sourceVideo" | "audio" | "subtitles" | "transcript";
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  assetId: string;
}

function stage3TimeoutSec(): number {
  return Math.max(
    serverConfig.crawler.downloadVideoTimeout,
    STAGE3_MIN_TIMEOUT_SEC,
  );
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("stage3 job aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function safeVideoExtension(value: string | null | undefined): string {
  const ext = path.extname(value ?? "").toLowerCase();
  return [".mp4", ".webm", ".mkv"].includes(ext) ? ext : ".mp4";
}

function safeAudioExtension(value: string | null | undefined): string {
  const ext = path.extname(value ?? "").toLowerCase();
  return [".wav", ".mp3", ".m4a", ".aac", ".flac"].includes(ext) ? ext : ".wav";
}

function contentTypeForVideo(ext: string): string {
  switch (ext) {
    case ".webm":
      return ASSET_TYPES.VIDEO_WEBM;
    case ".mkv":
      return ASSET_TYPES.VIDEO_MKV;
    default:
      return ASSET_TYPES.VIDEO_MP4;
  }
}

function contentTypeForAudio(ext: string): string {
  switch (ext) {
    case ".mp3":
      return ASSET_TYPES.AUDIO_MP3;
    case ".m4a":
    case ".aac":
      return ASSET_TYPES.AUDIO_MP4;
    default:
      return ASSET_TYPES.AUDIO_WAV;
  }
}

function parseSrtText(srt: string): string[] {
  return srt
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      const timeIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeIndex < 0) {
        return lines.join(" ").trim();
      }
      return lines
        .slice(timeIndex + 1)
        .join(" ")
        .trim();
    })
    .filter((segment) => segment.length > 0);
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

async function updateStage3Job(
  jobRowId: string,
  data: {
    provider?: string;
    status?: Stage3JobStatus;
    progress?: number;
    stage?: string | null;
    traceId?: string | null;
    rpcTaskId?: string | null;
    sourceBucket?: string | null;
    sourceObjectKey?: string | null;
    transcript?: string | null;
    rpcSummary?: string | null;
    rpcDescription?: string | null;
    contentInputSource?: "asr" | "rpc-summary" | "link-metadata" | null;
    error?: string | null;
  },
) {
  await db
    .update(bookmarkStage3Jobs)
    .set({ ...data, modifiedAt: new Date() })
    .where(eq(bookmarkStage3Jobs.id, jobRowId));
}

async function prepareStage3JobRow(input: {
  bookmarkId: string;
  provider: string;
  bucket: string | null;
  objectKey: string | null;
  traceId: string;
}): Promise<{
  jobRowId: string;
  rpcTaskId: number | null;
  traceId: string;
}> {
  const existing = await db.query.bookmarkStage3Jobs.findFirst({
    where: eq(bookmarkStage3Jobs.bookmarkId, input.bookmarkId),
  });

  if (!existing) {
    const jobRowId = randomUUID();
    await db.insert(bookmarkStage3Jobs).values({
      id: jobRowId,
      bookmarkId: input.bookmarkId,
      provider: input.provider,
      status: "submitting",
      progress: 5,
      stage: "create_rpc_task",
      traceId: input.traceId,
      sourceBucket: input.bucket,
      sourceObjectKey: input.objectKey,
    });
    return { jobRowId, rpcTaskId: null, traceId: input.traceId };
  }

  const sameSource =
    existing.sourceBucket === input.bucket &&
    existing.sourceObjectKey === input.objectKey;
  const canResume =
    sameSource &&
    Boolean(existing.rpcTaskId) &&
    existing.status !== "completed";
  if (canResume) {
    await updateStage3Job(existing.id, {
      provider: input.provider,
      status: "processing",
      progress: Math.max(existing.progress, 5),
      stage: "resume_rpc_task",
      traceId: existing.traceId ?? input.traceId,
      error: null,
    });
    return {
      jobRowId: existing.id,
      rpcTaskId: Number(existing.rpcTaskId),
      traceId: existing.traceId ?? input.traceId,
    };
  }

  await updateStage3Job(existing.id, {
    provider: input.provider,
    status: "submitting",
    progress: 5,
    stage: "create_rpc_task",
    traceId: input.traceId,
    rpcTaskId: null,
    sourceBucket: input.bucket,
    sourceObjectKey: input.objectKey,
    transcript: null,
    error: null,
  });
  return { jobRowId: existing.id, rpcTaskId: null, traceId: input.traceId };
}

async function streamRpcFile(
  baseUrl: string,
  rpcTaskId: number,
  field: VideoCaptionerFileField,
  destination: string,
  allowEmpty = false,
): Promise<number> {
  const response = await fetchVideoCaptionerFile(baseUrl, rpcTaskId, field);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength === 0 && !allowEmpty) {
    throw new Error(`VideoCaptioner 返回的 ${field} 为空`);
  }
  await fs.promises.writeFile(destination, bytes);
  return bytes.byteLength;
}

async function downloadMinioToFile(
  url: string,
  destination: string,
): Promise<number> {
  const response = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!response.ok) {
    throw new Error(`预签名 MinIO 下载失败（HTTP ${response.status}）`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error("预签名 MinIO 下载得到空文件");
  }
  await fs.promises.writeFile(destination, bytes);
  return bytes.byteLength;
}

async function persistArtifact(input: {
  userId: string;
  bookmarkId: string;
  filePath: string;
  fileName: string;
  contentType: string;
  assetType: AssetTypes;
}): Promise<{ assetId: string; sizeBytes: number; sha256: string }> {
  const stats = await fs.promises.stat(input.filePath);
  if (!stats.isFile() || stats.size <= 0) {
    throw new Error(`阶段三产物为空: ${input.fileName}`);
  }
  const quotaApproved = await QuotaService.checkStorageQuota(
    db,
    input.userId,
    stats.size,
  );
  const assetId = newAssetId();
  const sha256 = await sha256File(input.filePath);
  await saveAssetFromFile({
    userId: input.userId,
    assetId,
    assetPath: input.filePath,
    metadata: {
      contentType: input.contentType,
      fileName: input.fileName,
    },
    quotaApproved,
  });
  try {
    await db.insert(assets).values({
      id: assetId,
      bookmarkId: input.bookmarkId,
      userId: input.userId,
      assetType: input.assetType,
      contentType: input.contentType,
      size: stats.size,
      fileName: input.fileName,
    });
  } catch (error) {
    await silentDeleteAsset(input.userId, assetId);
    throw error;
  }
  return { assetId, sizeBytes: stats.size, sha256 };
}

export class Stage3Worker {
  static async build() {
    logger.info("Starting stage3 worker ...");
    return (await getQueueClient())!.createRunner<ZStage3Request>(
      Stage3Queue,
      {
        run: withWorkerTracing(
          "stage3Worker.run",
          withWorkerEventLog("stage3Worker.run", runStage3),
        ),
        onComplete: async () => {
          workerStatsCounter.labels("stage3", "completed").inc();
        },
        onError: async (job) => {
          workerStatsCounter.labels("stage3", "failed").inc();
          if (job.numRetriesLeft === 0) {
            workerStatsCounter.labels("stage3", "failed_permanent").inc();
          }
          logger.error(`[Stage3][${job.id}] stage3 job failed: ${job.error}`);
        },
      },
      {
        pollIntervalMs: 1_000,
        timeoutSecs: stage3TimeoutSec(),
        concurrency: 1,
        validator: zStage3RequestSchema,
      },
    );
  }
}

async function runStage3(job: DequeuedJob<ZStage3Request>) {
  const { bookmarkId, provider, pipelineRunId, reusedVideoAssetId } = job.data;
  addLogFields<"stage3Worker.run">({
    "bookmark.id": bookmarkId,
    "stage3.provider": provider,
  });

  let jobRowId: string | null = null;
  let tempDir: string | null = null;

  try {
    await startPipelineStage({
      runId: pipelineRunId,
      stage: 3,
      attempt: job.runNumber + 1,
      progress: 5,
    });
    const enrichment = await db.query.bookmarkEnrichments.findFirst({
      where: eq(bookmarkEnrichments.bookmarkId, bookmarkId),
    });
    if (
      !enrichment ||
      enrichment.status !== "completed" ||
      !enrichment.bucket ||
      !enrichment.objectKey
    ) {
      throw new Error("阶段二尚未完成或缺少 MinIO 对象信息");
    }

    const bookmark = await db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      columns: { id: true, userId: true, title: true },
      with: {
        link: {
          columns: { url: true, title: true, description: true },
        },
      },
    });
    if (!bookmark) {
      throw new Error(`书签不存在: ${bookmarkId}`);
    }

    let reusedVideo: {
      data: Buffer;
      contentType: string;
      fileName: string;
    } | null = null;
    if (reusedVideoAssetId) {
      const assetRow = await db.query.assets.findFirst({
        where: and(
          eq(assets.id, reusedVideoAssetId),
          eq(assets.bookmarkId, bookmarkId),
          eq(assets.userId, bookmark.userId),
        ),
      });
      if (!assetRow || assetRow.assetType !== AssetTypes.LINK_VIDEO) {
        throw new Error(`复用的阶段二视频附件不存在: ${reusedVideoAssetId}`);
      }
      const stored = await readAsset({
        userId: bookmark.userId,
        assetId: reusedVideoAssetId,
      });
      if (stored.asset.byteLength === 0) {
        throw new Error(`复用的阶段二视频附件为空: ${reusedVideoAssetId}`);
      }
      reusedVideo = {
        data: stored.asset,
        contentType:
          assetRow.contentType ?? stored.metadata.contentType ?? "video/mp4",
        fileName:
          assetRow.fileName ?? stored.metadata.fileName ?? "stage3-source.mp4",
      };
      logger.info(
        `[Stage3][${job.id}] Reusing cached local video asset ${reusedVideoAssetId} for bookmark ${bookmarkId}`,
      );
    }

    const integrations = await getStoredIntegrationsConfig(db);
    if (!integrations.minio) {
      throw new Error("MinIO 尚未在管理员页面配置");
    }
    if (!integrations.videocaptioner) {
      throw new Error("VideoCaptioner RPC 尚未在管理员页面配置");
    }

    const traceId = `${STAGE3_TRACE_PREFIX}${bookmarkId}`;
    const prepared = await prepareStage3JobRow({
      bookmarkId,
      provider,
      bucket: reusedVideo ? null : enrichment.bucket,
      objectKey: reusedVideo ? null : enrichment.objectKey,
      traceId,
    });
    jobRowId = prepared.jobRowId;
    let rpcTaskId = prepared.rpcTaskId;
    let presignedUrl: string | null = null;

    if (rpcTaskId) {
      try {
        const existingTask = await getVideoCaptionerTask(
          integrations.videocaptioner.baseUrl,
          rpcTaskId,
        );
        logger.info(
          `[Stage3][${job.id}] Resuming RPC task ${rpcTaskId} for bookmark ${bookmarkId} (state=${existingTask.state})`,
        );
      } catch {
        rpcTaskId = null;
        await updateStage3Job(jobRowId, {
          rpcTaskId: null,
          progress: 5,
          stage: "create_rpc_task",
        });
      }
    }

    if (!rpcTaskId) {
      let created: { taskId: number; task: VideoCaptionerTask };
      if (reusedVideo) {
        created = await createVideoCaptionerUploadTask({
          baseUrl: integrations.videocaptioner.baseUrl,
          file: reusedVideo.data,
          fileName: reusedVideo.fileName,
          contentType: reusedVideo.contentType,
          traceId: prepared.traceId,
          language: "zh",
        });
      } else {
        presignedUrl = await createPresignedMinioGetUrl(
          integrations.minio,
          enrichment.objectKey,
          RPC_PRESIGN_TTL_SEC,
        );
        created = await createVideoCaptionerUrlTask({
          baseUrl: integrations.videocaptioner.baseUrl,
          url: presignedUrl,
          traceId: prepared.traceId,
          language: "zh",
        });
      }
      rpcTaskId = created.taskId;
      await updateStage3Job(jobRowId, {
        status: "processing",
        progress: 10,
        stage: created.task.state,
        rpcTaskId: String(rpcTaskId),
        error: null,
      });
      addLogFields<"stage3Worker.run">({
        "stage3.rpc_task_id": String(rpcTaskId),
      });
    }

    const deadline = Date.now() + stage3TimeoutSec() * 1000;
    let task: VideoCaptionerTask | null = null;
    while (Date.now() < deadline) {
      job.abortSignal.throwIfAborted();
      task = await getVideoCaptionerTask(
        integrations.videocaptioner.baseUrl,
        rpcTaskId!,
      );
      const rpcPercent = Math.max(
        0,
        Math.min(100, Math.round((task.current_progress ?? 0) / 100)),
      );
      const stageProgress = Math.max(
        10,
        Math.min(70, 10 + Math.round(rpcPercent * 0.6)),
      );
      await updateStage3Job(jobRowId, {
        status: "processing",
        progress: stageProgress,
        stage: task.state,
        error: task.error ?? null,
      });
      await updatePipelineStageProgress({
        runId: pipelineRunId,
        stage: 3,
        progress: stageProgress,
      });
      if (["completed", "failed", "cancelled"].includes(task.state)) {
        break;
      }
      await sleep(RPC_POLL_INTERVAL_MS, job.abortSignal);
    }

    if (!task) {
      throw new Error("等待 VideoCaptioner RPC 任务超时");
    }
    const rpcFailed = task.state !== "completed";
    const rpcError = rpcFailed
      ? (task.error ?? task.current_message ?? `RPC 任务状态: ${task.state}`)
      : null;
    if (rpcFailed) {
      logger.warn(
        `[Stage3][${job.id}] RPC task ${rpcTaskId} ended as ${task.state}; continuing with available media artifacts and metadata fallback: ${rpcError}`,
      );
    }

    await updateStage3Job(jobRowId, {
      status: "downloading",
      progress: 75,
      stage: rpcFailed ? "rpc_failed_fallback" : "download_artifacts",
      rpcSummary: task.summary?.trim() || null,
      rpcDescription: task.description?.trim() || null,
      error: rpcError,
    });
    await updatePipelineStageProgress({
      runId: pipelineRunId,
      stage: 3,
      progress: 75,
    });

    tempDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), "karakeep-stage3-"),
    );

    const rawSrtPath = path.join(tempDir, "subtitles.raw.srt");
    let asrEmpty = rpcFailed || !task.raw_subtitle_path;
    let asrError = rpcFailed
      ? rpcError
      : asrEmpty
        ? "RPC 任务未产出 raw_subtitle_path"
        : null;
    if (!rpcFailed && task.raw_subtitle_path) {
      try {
        const subtitleBytes = await streamRpcFile(
          integrations.videocaptioner.baseUrl,
          rpcTaskId!,
          "raw_subtitle_path",
          rawSrtPath,
          true,
        );
        asrEmpty = subtitleBytes === 0;
        if (asrEmpty) {
          asrError = task.summary_error ?? "VideoCaptioner 返回的 ASR 字幕为空";
        }
      } catch (error) {
        asrEmpty = true;
        asrError = error instanceof Error ? error.message : String(error);
        logger.warn(
          `[Stage3][${job.id}] 下载 RPC 字幕失败，将按空 ASR 继续: ${asrError}`,
        );
      }
    }
    const srtText = asrEmpty
      ? ""
      : await fs.promises.readFile(rawSrtPath, "utf8");
    const segments = parseSrtText(srtText);
    const transcript = segments.join("\n").trim();
    if (asrEmpty) {
      logger.warn(
        `[Stage3][${job.id}] RPC task ${rpcTaskId} completed with empty ASR; continuing with media assets and metadata fallback`,
      );
    } else if (!transcript) {
      asrEmpty = true;
      asrError = "字幕转写稿为空";
    }
    const transcriptPath = path.join(tempDir, "transcript.txt");
    if (!asrEmpty) {
      await fs.promises.writeFile(transcriptPath, `${transcript}\n`, "utf8");
    }

    const videoExt = safeVideoExtension(
      reusedVideo?.fileName ??
        enrichment.fileName ??
        task.video_path ??
        enrichment.objectKey,
    );
    const sourcePath = path.join(tempDir, `stage3-source${videoExt}`);
    let sourceSize: number | null = null;
    if (task.video_path) {
      try {
        sourceSize = await streamRpcFile(
          integrations.videocaptioner.baseUrl,
          rpcTaskId!,
          "video_path",
          sourcePath,
        );
      } catch (error) {
        logger.warn(
          `[Stage3][${job.id}] 从 RPC 下载源视频失败，将改用本地缓存视频或 MinIO 链接: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (sourceSize === null && reusedVideo) {
      await fs.promises.writeFile(sourcePath, reusedVideo.data);
      sourceSize = reusedVideo.data.byteLength;
      logger.info(
        `[Stage3][${job.id}] Reused cached video bytes for bookmark ${bookmarkId}`,
      );
    }
    if (sourceSize === null) {
      presignedUrl ??= await createPresignedMinioGetUrl(
        integrations.minio,
        enrichment.objectKey,
        RPC_PRESIGN_TTL_SEC,
      );
      sourceSize = await downloadMinioToFile(presignedUrl, sourcePath);
    }

    let audioPath: string | null = null;
    let audioExt = ".wav";
    if (task.audio_path) {
      audioExt = safeAudioExtension(task.audio_path);
      const candidate = path.join(tempDir, `stage3-audio${audioExt}`);
      try {
        await streamRpcFile(
          integrations.videocaptioner.baseUrl,
          rpcTaskId!,
          "audio_path",
          candidate,
        );
        audioPath = candidate;
      } catch (error) {
        logger.warn(
          `[Stage3][${job.id}] RPC 音频下载失败，跳过音频资产: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } else {
      logger.warn(
        `[Stage3][${job.id}] RPC 任务未产出 audio_path，跳过音频资产`,
      );
    }

    const oldStage3Assets = await db
      .select({ id: assets.id })
      .from(assets)
      .where(
        and(
          eq(assets.bookmarkId, bookmarkId),
          like(assets.fileName, "stage3-%"),
        ),
      );

    const persisted: PersistedArtifact[] = [];
    const videoContentType = contentTypeForVideo(videoExt);
    const sourceArtifact = await persistArtifact({
      userId: bookmark.userId,
      bookmarkId,
      filePath: sourcePath,
      fileName: `stage3-source${videoExt}`,
      contentType: videoContentType,
      assetType: AssetTypes.LINK_VIDEO,
    });
    persisted.push({
      kind: "sourceVideo",
      fileName: `stage3-source${videoExt}`,
      contentType: videoContentType,
      ...sourceArtifact,
    });

    if (audioPath) {
      const audioContentType = contentTypeForAudio(audioExt);
      const audioArtifact = await persistArtifact({
        userId: bookmark.userId,
        bookmarkId,
        filePath: audioPath,
        fileName: `stage3-audio${audioExt}`,
        contentType: audioContentType,
        assetType: AssetTypes.USER_UPLOADED,
      });
      persisted.push({
        kind: "audio",
        fileName: `stage3-audio${audioExt}`,
        contentType: audioContentType,
        ...audioArtifact,
      });
    }

    if (!asrEmpty) {
      const subtitlesArtifact = await persistArtifact({
        userId: bookmark.userId,
        bookmarkId,
        filePath: rawSrtPath,
        fileName: "stage3-subtitles.srt",
        contentType: ASSET_TYPES.APPLICATION_SUBRIP,
        assetType: AssetTypes.USER_UPLOADED,
      });
      persisted.push({
        kind: "subtitles",
        fileName: "stage3-subtitles.srt",
        contentType: ASSET_TYPES.APPLICATION_SUBRIP,
        ...subtitlesArtifact,
      });

      const transcriptArtifact = await persistArtifact({
        userId: bookmark.userId,
        bookmarkId,
        filePath: transcriptPath,
        fileName: "stage3-transcript.txt",
        contentType: ASSET_TYPES.TEXT_PLAIN,
        assetType: AssetTypes.USER_UPLOADED,
      });
      persisted.push({
        kind: "transcript",
        fileName: "stage3-transcript.txt",
        contentType: ASSET_TYPES.TEXT_PLAIN,
        ...transcriptArtifact,
      });
    }

    const metadataPath = path.join(tempDir, "stage3-metadata.json");
    const metadata = {
      schemaVersion: 1,
      bookmarkId,
      sourceUrl: bookmark.link?.url ?? null,
      processedAt: new Date().toISOString(),
      stage2: {
        provider: enrichment.provider,
        bookmarkId,
        wxmpTaskId: enrichment.wxmpTaskId ?? null,
        traceId: prepared.traceId,
        bucket: enrichment.bucket,
        objectKey: enrichment.objectKey,
        fileName: enrichment.fileName ?? null,
        sizeBytes: enrichment.sizeBytes ?? null,
        sha256: enrichment.sha256 ?? null,
        reusedVideoAssetId: reusedVideoAssetId ?? null,
      },
      videocaptioner: {
        mode: reusedVideo ? "rpc-upload" : "rpc-url",
        rpcTaskId,
        rpcTraceId: task.trace_id ?? prepared.traceId,
        rpcState: task.state,
        rpcFailed,
        rpcError,
        asrEngine:
          typeof task.pipeline?.transcribe_model === "string"
            ? task.pipeline.transcribe_model
            : null,
        language: "zh",
        subtitleCount: segments.length,
        asrEmpty,
        asrError,
        audioAvailable: Boolean(audioPath),
        rpcSummaryAvailable: Boolean(task.summary?.trim()),
        rpcDescriptionAvailable: Boolean(task.description?.trim()),
      },
      contentEnrichment: {
        owner: "karakeep",
        mode: "video-enrich",
      },
      artifacts: persisted,
    };
    await fs.promises.writeFile(
      metadataPath,
      JSON.stringify(metadata, null, 2),
      "utf8",
    );
    const metadataArtifact = await persistArtifact({
      userId: bookmark.userId,
      bookmarkId,
      filePath: metadataPath,
      fileName: "stage3-metadata.json",
      contentType: ASSET_TYPES.APPLICATION_JSON,
      assetType: AssetTypes.USER_UPLOADED,
    });

    for (const oldAsset of oldStage3Assets) {
      await db.delete(assets).where(eq(assets.id, oldAsset.id));
      await silentDeleteAsset(bookmark.userId, oldAsset.id);
    }

    await updateStage3Job(jobRowId, {
      status: "enriching",
      progress: 85,
      stage: "llm_enrich",
      transcript: transcript || null,
      error: null,
    });

    const pipelineStageStatus =
      rpcFailed || asrEmpty ? "degraded" : "completed";
    await completePipelineStage({
      runId: pipelineRunId,
      stage: 3,
      status: pipelineStageStatus,
      output: {
        rpcTaskId,
        traceId: task.trace_id ?? prepared.traceId,
        rpcState: task.state,
        rpcFailed,
        rpcError,
        asrEmpty,
        asrError,
        subtitleCount: segments.length,
        assets: [
          ...persisted.map((artifact) => ({
            kind: artifact.kind,
            fileName: artifact.fileName,
            assetId: artifact.assetId,
            sizeBytes: artifact.sizeBytes,
          })),
          {
            kind: "metadata",
            fileName: "stage3-metadata.json",
            assetId: metadataArtifact.assetId,
            sizeBytes: metadataArtifact.sizeBytes,
          },
        ],
      },
      error: pipelineStageStatus === "degraded" ? (rpcError ?? asrError) : null,
    });

    await OpenAIQueue.enqueue(
      {
        bookmarkId,
        type: "video-enrich",
        stage3JobId: jobRowId,
        pipelineRunId,
      },
      {
        priority: job.priority,
        groupId: bookmark.userId,
        idempotencyKey: `video-enrich:${bookmarkId}:${jobRowId}`,
      },
    );

    logger.info(
      `[Stage3][${job.id}] Stage3 media artifacts saved for bookmark ${bookmarkId}; enqueued video-enrich (metadataAsset=${metadataArtifact.assetId}, sourceBytes=${sourceSize})`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failPipelineStage({
      runId: pipelineRunId,
      stage: 3,
      error,
    }).catch(() => undefined);
    if (jobRowId) {
      const isFinalAttempt =
        job.runNumber >= Stage3Queue.opts.defaultJobArgs.numRetries;
      await updateStage3Job(jobRowId, {
        status: isFinalAttempt ? "failed" : "processing",
        stage: isFinalAttempt ? "failed" : "retrying",
        error: message,
      }).catch(() => undefined);
    }
    throw error;
  } finally {
    if (tempDir) {
      await fs.promises
        .rm(tempDir, { recursive: true, force: true })
        .catch(() => undefined);
    }
  }
}
