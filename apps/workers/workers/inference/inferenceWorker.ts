import { and, eq } from "drizzle-orm";

import type { ZOpenAIRequest } from "@karakeep/shared-server";
import { db } from "@karakeep/db";
import { bookmarks } from "@karakeep/db/schema";
import {
  addLogFields,
  OpenAIQueue,
  zOpenAIRequestSchema,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { InferenceClientFactory } from "@karakeep/shared-server/inference";
import logger from "@karakeep/shared/logger";
import { DequeuedJob, getQueueClient } from "@karakeep/shared/queueing";

import { workerStatsCounter } from "../../metrics";
import { withWorkerEventLog, withWorkerTracing } from "../../workerTracing";
import { failPipelineStage } from "../../pipeline";
import { runSummarization, SummarizationOutcome } from "./summarize";
import { runTagging } from "./tagging";
import { markVideoEnrichmentFailed, runVideoEnrich } from "./videoEnrich";

async function attemptMarkStatus(
  jobData: object | undefined,
  status: "success" | "failure",
) {
  if (!jobData) {
    return;
  }
  try {
    const request = zOpenAIRequestSchema.parse(jobData);
    const updates: Partial<typeof bookmarks.$inferInsert> = {
      ...(request.type === "summarize" ? { summarizationStatus: status } : {}),
      ...(request.type === "tag" ? { taggingStatus: status } : {}),
    };
    if (Object.keys(updates).length === 0) {
      return;
    }
    await db
      .update(bookmarks)
      .set(updates)
      .where(eq(bookmarks.id, request.bookmarkId));
  } catch (e) {
    logger.error(`Something went wrong when marking the tagging status: ${e}`);
  }
}

function isSummarizeJob(jobData: object | undefined): boolean {
  if (!jobData) {
    return false;
  }
  const parsed = zOpenAIRequestSchema.safeParse(jobData);
  return parsed.success && parsed.data.type === "summarize";
}

/**
 * Clears the `pending` status of a job that was skipped without doing any work,
 * so it does not sit as "summarizing" forever. Mirrors what the crawler does
 * when a job will never produce a result.
 */
async function attemptClearPendingStatus(jobData: object | undefined) {
  if (!jobData) {
    return;
  }
  try {
    const request = zOpenAIRequestSchema.parse(jobData);
    if (request.type !== "summarize") {
      return;
    }
    await db
      .update(bookmarks)
      .set({ summarizationStatus: null })
      .where(
        and(
          eq(bookmarks.id, request.bookmarkId),
          eq(bookmarks.summarizationStatus, "pending"),
        ),
      );
  } catch (e) {
    logger.error(
      `Something went wrong when clearing the summarization status: ${e}`,
    );
  }
}

export class OpenAiWorker {
  static async build() {
    logger.info("Starting inference worker ...");
    const worker = (await getQueueClient())!.createRunner<
      ZOpenAIRequest,
      SummarizationOutcome | undefined
    >(
      OpenAIQueue,
      {
        run: withWorkerTracing(
          "inferenceWorker.run",
          withWorkerEventLog("inferenceWorker.run", runOpenAI),
        ),
        onComplete: async (job, result) => {
          workerStatsCounter.labels("inference", "completed").inc();
          const jobId = job.id;
          logger.info(`[inference][${jobId}] Completed successfully`);
          // A summarization only counts as successful when the job reports it
          // actually wrote one. Anything else — disabled in the config or by
          // the user, no content to summarize, no inference client — leaves no
          // summary behind, so claiming success would be a lie.
          if (isSummarizeJob(job.data) && result !== "summarized") {
            await attemptClearPendingStatus(job.data);
            return;
          }
          await attemptMarkStatus(job.data, "success");
        },
        onError: async (job) => {
          workerStatsCounter.labels("inference", "failed").inc();
          const jobId = job.id;
          logger.error(
            `[inference][${jobId}] inference job failed: ${job.error}\n${job.error.stack}`,
          );
          if (job.numRetriesLeft == 0) {
            workerStatsCounter.labels("inference", "failed_permanent").inc();
            await attemptMarkStatus(job?.data, "failure");
            const parsed = zOpenAIRequestSchema.safeParse(job?.data);
            if (
              parsed.success &&
              parsed.data.type === "video-enrich" &&
              parsed.data.stage3JobId
            ) {
              await markVideoEnrichmentFailed(
                parsed.data.stage3JobId,
                job.error,
              ).catch(() => undefined);
              if (parsed.data.pipelineRunId) {
                await failPipelineStage({
                  runId: parsed.data.pipelineRunId,
                  stage: 4,
                  error: job.error,
                }).catch(() => undefined);
              }
            }
          }
        },
      },
      {
        concurrency: serverConfig.inference.numWorkers,
        pollIntervalMs: 1000,
        timeoutSecs: serverConfig.inference.jobTimeoutSec,
      },
    );

    return worker;
  }
}

async function runOpenAI(
  job: DequeuedJob<ZOpenAIRequest>,
): Promise<SummarizationOutcome | undefined> {
  const jobId = job.id;

  const inferenceClient = InferenceClientFactory.build();
  if (!inferenceClient) {
    logger.debug(
      `[inference][${jobId}] No inference client configured, nothing to do now`,
    );
    const parsed = zOpenAIRequestSchema.safeParse(job.data);
    if (parsed.success && parsed.data.type === "video-enrich") {
      throw new Error("No inference client configured for video-enrich");
    }
    // A summarize job that never reached a model produced no summary, so it
    // must not be recorded as one. Tagging is left as it was.
    return parsed.success && parsed.data.type === "summarize"
      ? "skipped"
      : undefined;
  }

  const request = zOpenAIRequestSchema.safeParse(job.data);
  if (!request.success) {
    throw new Error(
      `[inference][${jobId}] Got malformed job request: ${request.error.toString()}`,
    );
  }

  const { bookmarkId } = request.data;
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: {
      userId: true,
    },
  });

  addLogFields<"inferenceWorker.run">({
    "bookmark.id": bookmarkId,
    "inference.type": request.data.type,
    ...(bookmark ? { "user.id": bookmark.userId } : {}),
  });
  switch (request.data.type) {
    case "summarize":
      return await runSummarization(bookmarkId, job, inferenceClient);
    case "tag":
      await runTagging(bookmarkId, job, inferenceClient);
      return undefined;
    case "video-enrich":
      await runVideoEnrich(
        bookmarkId,
        job,
        inferenceClient,
        request.data.stage3JobId,
      );
      return undefined;
    default:
      throw new Error(`Unknown inference type: ${request.data.type}`);
  }
}
