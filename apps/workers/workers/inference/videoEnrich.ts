import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@karakeep/db";
import {
  bookmarkLinks,
  bookmarkPipelineRuns,
  bookmarkStage3Jobs,
  bookmarks,
} from "@karakeep/db/schema";
import {
  deleteMinioObject,
  getStoredIntegrationsConfig,
  triggerSearchReindex,
  ZOpenAIRequest,
} from "@karakeep/shared-server";
import { InferenceClient } from "@karakeep/shared-server/inference";
import logger from "@karakeep/shared/logger";
import { DequeuedJob } from "@karakeep/shared/queueing";

import {
  WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID,
  XIAOHONGSHU_PROVIDER_ID,
} from "../crawler/parseProviders/constants";
import { completePipelineStage, startPipelineStage } from "../../pipeline";

const TRANSCRIPT_CHUNK_SIZE = 12_000;
const MINIO_DELETE_ATTEMPTS = 3;

const zVideoEnrichmentResultSchema = z.object({
  title: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  description: z.string().trim().min(1),
});

export type VideoEnrichmentResult = z.infer<
  typeof zVideoEnrichmentResultSchema
>;

export type VideoEnrichInputSource = "asr" | "rpc-summary" | "link-metadata";

export interface VideoEnrichSourceSelection {
  source: VideoEnrichInputSource;
  text: string;
}

function meaningfulTranscript(raw: string | null | undefined): string {
  return (raw ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line &&
        !/^(?:字幕\s*(?:by|由|制作|翻译)|翻译\s*[:：]|校对\s*[:：]|时间轴\s*[:：]|subtitles?\s+by)/i.test(
          line,
        ),
    )
    .join("\n");
}

export function selectVideoEnrichSource(input: {
  transcript?: string | null;
  rpcSummary?: string | null;
  rpcDescription?: string | null;
  bookmarkTitle?: string | null;
  linkTitle?: string | null;
  linkDescription?: string | null;
}): VideoEnrichSourceSelection {
  const transcript = meaningfulTranscript(input.transcript);
  if (transcript) {
    return { source: "asr", text: transcript };
  }

  const rpcFallback = [input.rpcSummary, input.rpcDescription]
    .map((value) => value?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  if (rpcFallback) {
    return { source: "rpc-summary", text: rpcFallback };
  }

  const metadataFallback = [
    input.bookmarkTitle,
    input.linkTitle,
    input.linkDescription,
  ]
    .map((value) => value?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  return { source: "link-metadata", text: metadataFallback };
}

function parseJsonResult(raw: string): VideoEnrichmentResult {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first < 0 || last <= first) {
      throw new Error(
        `video-enrich 返回的不是合法 JSON: ${cleaned.slice(0, 300)}`,
      );
    }
    parsed = JSON.parse(cleaned.slice(first, last + 1));
  }
  const result = zVideoEnrichmentResultSchema.parse(parsed);
  return {
    title: result.title.slice(0, 120),
    summary: result.summary,
    description: result.description,
  };
}

export function chunkTranscript(
  transcript: string,
  maxChars = TRANSCRIPT_CHUNK_SIZE,
): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of transcript.split(/\n+/)) {
    const piece = paragraph.trim();
    if (!piece) continue;
    const pieces: string[] = [];
    for (let offset = 0; offset < piece.length; offset += maxChars) {
      pieces.push(piece.slice(offset, offset + maxChars));
    }
    for (const segment of pieces) {
      if ((current + "\n" + segment).length > maxChars && current) {
        chunks.push(current);
        current = segment;
      } else {
        current = current ? `${current}\n${segment}` : segment;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function cleanupStage2MinioObject(stage3Job: {
  sourceBucket: string | null;
  sourceObjectKey: string | null;
}): Promise<"deleted" | "skipped"> {
  const objectKey = stage3Job.sourceObjectKey?.trim();
  if (!objectKey) {
    return "skipped";
  }
  const integrations = await getStoredIntegrationsConfig(db);
  if (!integrations.minio) {
    throw new Error("MinIO 尚未配置，无法删除阶段二临时对象");
  }
  const bucket = stage3Job.sourceBucket?.trim() || integrations.minio.bucket;
  let lastError: unknown;

  for (let attempt = 1; attempt <= MINIO_DELETE_ATTEMPTS; attempt += 1) {
    try {
      await deleteMinioObject(integrations.minio, objectKey, bucket);
      logger.info(
        `[video-enrich] Deleted temporary MinIO object ${bucket}/${objectKey}`,
      );
      return "deleted";
    } catch (error) {
      lastError = error;
      logger.warn(
        `[video-enrich] Failed to delete temporary MinIO object ${bucket}/${objectKey} (attempt ${attempt}/${MINIO_DELETE_ATTEMPTS}): ${error instanceof Error ? error.message : String(error)}`,
      );
      if (attempt < MINIO_DELETE_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
      }
    }
  }

  throw new Error(
    `删除阶段二 MinIO 临时对象失败 (${bucket}/${objectKey}): ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function buildSourceText(
  transcript: string,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  subject = "视频内容",
): Promise<string> {
  const chunks = chunkTranscript(transcript);
  if (chunks.length <= 1) {
    return transcript;
  }

  const summaries: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    logger.info(
      `[video-enrich] Summarising transcript chunk ${index + 1}/${chunks.length}`,
    );
    const result = await inferenceClient.inferFromText(
      `你是中文${subject}编辑。只根据下面这段内容，用中文客观概括事实、观点、案例和结论，保留专有名词，不要编造。只输出概括文本，250 字以内。\n\n${chunks[index]}`,
      {
        schema: null,
        abortSignal,
      },
    );
    if (!result.response.trim()) {
      throw new Error("video-enrich 分段概括返回空内容");
    }
    summaries.push(result.response.trim());
  }
  return summaries
    .map((summary, index) => `【片段 ${index + 1}】\n${summary}`)
    .join("\n\n");
}

export async function runVideoEnrich(
  bookmarkId: string,
  job: DequeuedJob<ZOpenAIRequest>,
  inferenceClient: InferenceClient,
  stage3JobId?: string,
): Promise<void> {
  const pipelineRunId = job.data.pipelineRunId;
  await startPipelineStage({
    runId: pipelineRunId,
    stage: 4,
    attempt: job.runNumber + 1,
    progress: 10,
  });
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: { id: true, userId: true, title: true },
    with: {
      link: {
        columns: {
          url: true,
          title: true,
          description: true,
          author: true,
          publisher: true,
        },
      },
    },
  });
  if (!bookmark) {
    throw new Error(`video-enrich 书签不存在: ${bookmarkId}`);
  }

  const stage3Job = stage3JobId
    ? await db.query.bookmarkStage3Jobs.findFirst({
        where: eq(bookmarkStage3Jobs.id, stage3JobId),
      })
    : await db.query.bookmarkStage3Jobs.findFirst({
        where: eq(bookmarkStage3Jobs.bookmarkId, bookmarkId),
      });
  if (!stage3Job) {
    throw new Error(`video-enrich 未找到阶段三内容任务: ${bookmarkId}`);
  }
  const pipelineRun = pipelineRunId
    ? await db.query.bookmarkPipelineRuns.findFirst({
        where: eq(bookmarkPipelineRuns.id, pipelineRunId),
        columns: { provider: true },
      })
    : null;
  const originProvider = pipelineRun?.provider ?? stage3Job.provider;
  const isArticle = originProvider === WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID;
  const isNote = originProvider === XIAOHONGSHU_PROVIDER_ID;
  const subject = isArticle ? "文章" : isNote ? "笔记" : "视频";
  const selection = selectVideoEnrichSource({
    transcript: stage3Job.transcript,
    rpcSummary: stage3Job.rpcSummary,
    rpcDescription: stage3Job.rpcDescription,
    bookmarkTitle: bookmark.title,
    linkTitle: bookmark.link?.title,
    linkDescription: bookmark.link?.description,
  });
  if (!selection.text) {
    throw new Error(`video-enrich 阶段三任务缺少可用内容来源: ${stage3Job.id}`);
  }

  const sourceText =
    selection.source === "asr"
      ? await buildSourceText(
          selection.text,
          inferenceClient,
          job.abortSignal,
          `${subject}正文`,
        )
      : selection.text;
  const sourceLabel = isArticle
    ? "公众号文章正文（分段概括）"
    : isNote
      ? "小红书笔记正文（分段概括）"
      : selection.source === "asr"
        ? "ASR 口播稿或分段概括"
        : selection.source === "rpc-summary"
          ? "阶段三 RPC 摘要/内容介绍（ASR 为空时的兜底）"
          : "原始链接标题/简介（ASR 与 RPC 摘要均为空时的最终兜底）";
  const prompt = `你是中文${subject}内容编辑。请根据原始链接信息和可用内容来源，输出一个严格 JSON 对象，且只包含以下三个字段：
- title：不超过 30 个汉字的准确标题；${isArticle || isNote ? "根据正文提炼，不要编造。" : "如果 ASR 把专有名词识别错了，可结合原始标题/简介纠正，但不要编造。"}
- summary：80～180 字的摘要，提炼核心观点、结论和适用场景。
- description：200～500 字的${subject}内容介绍，说明主题、主要观点、案例/论据，以及适合谁看。

不要输出 Markdown 代码块，不要添加 JSON 之外的解释。

原始标题：${bookmark.title ?? bookmark.link?.title ?? "(无)"}
原始简介：${bookmark.link?.description ?? "(无)"}
作者：${bookmark.link?.author ?? "(未知)"}
平台：${bookmark.link?.publisher ?? "(未知)"}
URL：${bookmark.link?.url ?? "(未知)"}
${sourceLabel}：
${sourceText}`;
  const result = await inferenceClient.inferFromText(prompt, {
    schema: zVideoEnrichmentResultSchema,
    abortSignal: job.abortSignal,
  });
  const enrichment = parseJsonResult(result.response);
  const persistedContentInputSource =
    isArticle || isNote ? null : selection.source;
  const outputContentInputSource = isArticle
    ? "article"
    : isNote
      ? "note"
      : selection.source;

  await db.transaction((tx) => {
    tx.update(bookmarks)
      .set({
        title: enrichment.title,
        summary: enrichment.summary,
        summarizationStatus: "success",
        modifiedAt: new Date(),
      })
      .where(eq(bookmarks.id, bookmarkId))
      .run();
    tx.update(bookmarkLinks)
      .set({ description: enrichment.description })
      .where(eq(bookmarkLinks.id, bookmarkId))
      .run();
    tx.update(bookmarkStage3Jobs)
      .set({
        status: "completed",
        progress: 100,
        stage: "done",
        contentInputSource: persistedContentInputSource,
        error: null,
        modifiedAt: new Date(),
      })
      .where(eq(bookmarkStage3Jobs.id, stage3Job.id))
      .run();
  });

  const minioCleanup = await cleanupStage2MinioObject(stage3Job);

  await completePipelineStage({
    runId: pipelineRunId,
    stage: 4,
    status: "completed",
    output: {
      contentInputSource: outputContentInputSource,
      originProvider,
      title: enrichment.title,
      summary: enrichment.summary,
      description: enrichment.description,
      minioCleanup,
    },
  });

  await triggerSearchReindex(bookmarkId, {
    priority: job.priority,
    groupId: bookmark.userId,
  });

  logger.info(
    `[video-enrich] Updated bookmark ${bookmarkId}: source=${selection.source}, title="${enrichment.title}", tokens=${result.totalTokens ?? "unknown"}`,
  );
}

export async function markVideoEnrichmentFailed(
  stage3JobId: string,
  error: unknown,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await db
    .update(bookmarkStage3Jobs)
    .set({
      status: "failed",
      stage: "llm_failed",
      error: message,
      modifiedAt: new Date(),
    })
    .where(eq(bookmarkStage3Jobs.id, stage3JobId));
}
