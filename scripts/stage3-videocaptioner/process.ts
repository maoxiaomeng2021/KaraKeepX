import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const execFileAsync = promisify(execFile);

interface MinioConfig {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutSec?: number;
}

interface Stage3Config {
  karakeepUrl: string;
  karakeepApiKey: string;
  minio: MinioConfig;
  llm: LlmConfig;
  videocaptionerPath?: string;
  videocaptionerRpcUrl?: string;
  ffmpegPath?: string;
  asrEngine?: string;
  language?: string;
  timeoutSec?: number;
}

interface Stage3Summary {
  title: string;
  summary: string;
  description: string;
}

interface ArtifactRecord {
  kind: "sourceVideo" | "audio" | "subtitles" | "transcript" | "metadata";
  fileName: string;
  bucket: string;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

interface KarakeepAsset {
  id: string;
  assetType: string;
  fileName?: string | null;
  size?: number | null;
}

interface KarakeepBookmark {
  id: string;
  title?: string | null;
  summary?: string | null;
  assets?: KarakeepAsset[];
  content: {
    type: string;
    url?: string;
    title?: string | null;
    description?: string | null;
    author?: string | null;
    publisher?: string | null;
  };
}

interface ParsedArgs {
  values: Record<string, string>;
  flags: Set<string>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  const booleanFlags = new Set(["polish-subtitles", "keep-work-dir"]);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const key = arg.slice(2);
    if (booleanFlags.has(key)) {
      flags.add(key);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    values[key] = value;
    i += 1;
  }
  return { values, flags };
}

function expandHome(input: string): string {
  return input.startsWith("~/")
    ? path.join(os.homedir(), input.slice(2))
    : input;
}

function loadConfig(configPath: string): Stage3Config {
  const config = JSON.parse(
    fs.readFileSync(configPath, "utf8"),
  ) as Stage3Config;
  const required: Array<[string, unknown]> = [
    ["karakeepUrl", config.karakeepUrl],
    ["karakeepApiKey", config.karakeepApiKey],
    ["minio.endpoint", config.minio?.endpoint],
    ["minio.bucket", config.minio?.bucket],
    ["minio.accessKey", config.minio?.accessKey],
    ["minio.secretKey", config.minio?.secretKey],
    ["llm.baseUrl", config.llm?.baseUrl],
    ["llm.apiKey", config.llm?.apiKey],
    ["llm.model", config.llm?.model],
  ];
  for (const [name, value] of required) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`Missing config value: ${name}`);
    }
  }
  return config;
}

function createS3Config(config: MinioConfig): S3Client {
  return new S3Client({
    region: "us-east-1",
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
  });
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest("hex");
}

async function fileInfo(filePath: string) {
  const stat = await fs.promises.stat(filePath);
  return { sizeBytes: stat.size, sha256: await sha256File(filePath) };
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function karakeepRequest<T>(
  config: Stage3Config,
  method: string,
  route: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.karakeepApiKey}`,
  };
  let requestBody: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    requestBody = JSON.stringify(body);
  }
  const response = await fetch(
    `${normalizeBaseUrl(config.karakeepUrl)}${route}`,
    {
      method,
      headers,
      body: requestBody,
      signal: AbortSignal.timeout((config.timeoutSec ?? 1800) * 1000),
    },
  );
  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(
      `Karakeep ${method} ${route} failed (${response.status}): ${errorBody.slice(0, 500)}`,
    );
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

async function uploadKarakeepAsset(
  config: Stage3Config,
  filePath: string,
  fileName: string,
  contentType: string,
): Promise<string> {
  const bytes = await fs.promises.readFile(filePath);
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(bytes)], { type: contentType }),
    fileName,
  );

  const response = await fetch(
    `${normalizeBaseUrl(config.karakeepUrl)}/api/v1/assets`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${config.karakeepApiKey}` },
      body: form,
      signal: AbortSignal.timeout((config.timeoutSec ?? 1800) * 1000),
    },
  );
  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(
      `Karakeep asset upload failed for ${fileName} (${response.status}): ${errorBody.slice(0, 500)}`,
    );
  }
  const uploaded = (await response.json()) as { assetId?: string };
  if (!uploaded.assetId) {
    throw new Error(
      `Karakeep asset upload returned no assetId for ${fileName}`,
    );
  }
  return uploaded.assetId;
}

async function attachKarakeepAsset(
  config: Stage3Config,
  bookmarkId: string,
  assetId: string,
  assetType: "video" | "userUploaded",
): Promise<void> {
  await karakeepRequest(
    config,
    "POST",
    `/api/v1/bookmarks/${encodeURIComponent(bookmarkId)}/assets`,
    { id: assetId, assetType },
  );
}

async function detachKarakeepAsset(
  config: Stage3Config,
  bookmarkId: string,
  assetId: string,
): Promise<void> {
  await karakeepRequest(
    config,
    "DELETE",
    `/api/v1/bookmarks/${encodeURIComponent(bookmarkId)}/assets/${encodeURIComponent(assetId)}`,
  );
}

async function downloadMinioObject(
  config: Stage3Config,
  bucket: string,
  key: string,
  destination: string,
): Promise<void> {
  const s3 = createS3Config(config.minio);
  try {
    const response = await s3.send(
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { abortSignal: AbortSignal.timeout((config.timeoutSec ?? 1800) * 1000) },
    );
    if (!response.Body) {
      throw new Error(`MinIO object has no body: ${bucket}/${key}`);
    }
    await pipeline(
      response.Body as Readable,
      fs.createWriteStream(destination),
    );
  } finally {
    s3.destroy();
  }
}

async function putMinioObject(
  config: Stage3Config,
  filePath: string,
  objectKey: string,
  contentType: string,
  sha256: string,
): Promise<void> {
  const stat = await fs.promises.stat(filePath);
  const s3 = createS3Config(config.minio);
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.minio.bucket,
        Key: objectKey,
        Body: fs.createReadStream(filePath),
        ContentLength: stat.size,
        ContentType: contentType,
        Metadata: { sha256 },
      }),
      { abortSignal: AbortSignal.timeout((config.timeoutSec ?? 1800) * 1000) },
    );
  } finally {
    s3.destroy();
  }
}

async function runCommand(
  command: string,
  args: string[],
  options: { timeoutMs: number; env?: NodeJS.ProcessEnv } = {
    timeoutMs: 30 * 60 * 1000,
  },
): Promise<void> {
  try {
    await execFileAsync(command, args, {
      timeout: options.timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      env: options.env ?? process.env,
    });
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      signal?: string;
    };
    throw new Error(
      `${path.basename(command)} failed${err.code ? ` (${err.code})` : ""}: ${(err.stderr ?? err.message).slice(0, 1500)}`,
    );
  }
}

interface RpcTaskRecord {
  task_id: number;
  state: string;
  current_progress?: number;
  current_message?: string;
  error?: string | null;
  summary?: string | null;
  description?: string | null;
  summary_path?: string | null;
  audio_path?: string | null;
  trace_id?: string | null;
  pipeline?: {
    transcribe_model?: string;
  } | null;
}

interface RpcTranscriptionResult {
  taskId: number;
  traceId: string;
  asrEngine: string;
  rpcAudioPath: string | null;
  rpcSummary: string | null;
  rpcDescription: string | null;
  rpcSummaryPath: string | null;
}

async function transcribeWithRpc(
  config: Stage3Config,
  rpcUrl: string,
  sourcePath: string,
  rawSrtPath: string,
  language: string,
  traceId: string,
): Promise<RpcTranscriptionResult> {
  const baseUrl = normalizeBaseUrl(rpcUrl);
  const sourceBytes = await fs.promises.readFile(sourcePath);
  const form = new FormData();
  form.append(
    "files",
    new Blob([new Uint8Array(sourceBytes)], { type: "video/mp4" }),
    path.basename(sourcePath),
  );
  form.append("language", language);
  form.append("traceId", traceId);

  const uploadResponse = await fetch(`${baseUrl}/api/tasks/upload`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout((config.timeoutSec ?? 1800) * 1000),
  });
  const uploadBody = (await uploadResponse.json().catch(() => ({}))) as {
    success?: boolean;
    error?: string;
    tasks?: RpcTaskRecord[];
  };
  if (!uploadResponse.ok || !uploadBody.success || !uploadBody.tasks?.length) {
    throw new Error(
      `VideoCaptioner RPC upload failed (${uploadResponse.status}): ${uploadBody.error ?? "no task returned"}`,
    );
  }

  const taskId = uploadBody.tasks[0]!.task_id;
  const deadline = Date.now() + (config.timeoutSec ?? 1800) * 1000;
  let task: RpcTaskRecord | null = null;
  while (Date.now() < deadline) {
    const detailResponse = await fetch(`${baseUrl}/api/tasks/${taskId}`, {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
    });
    const detailBody = (await detailResponse.json().catch(() => ({}))) as {
      success?: boolean;
      task?: RpcTaskRecord;
      error?: string;
    };
    if (!detailResponse.ok || !detailBody.task) {
      throw new Error(
        `VideoCaptioner RPC task ${taskId} query failed (${detailResponse.status}): ${detailBody.error ?? "no task"}`,
      );
    }
    task = detailBody.task;
    const percent = Math.round((task.current_progress ?? 0) / 100);
    console.error(
      `[stage3] rpc task ${taskId}: ${task.state} (${percent}%) ${task.current_message ?? ""}`,
    );
    if (["completed", "failed", "cancelled"].includes(task.state)) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }

  if (!task) {
    throw new Error("VideoCaptioner RPC task timed out");
  }
  if (task.state !== "completed") {
    throw new Error(
      `VideoCaptioner RPC task ${taskId} ended as ${task.state}: ${task.error ?? task.current_message ?? ""}`,
    );
  }

  let rpcAudioPath: string | null = null;
  if (task.audio_path) {
    const audioExt = path.extname(task.audio_path).toLowerCase();
    const safeAudioExt = [".wav", ".mp3", ".m4a", ".aac", ".flac"].includes(
      audioExt,
    )
      ? audioExt
      : ".wav";
    const localAudioPath = path.join(
      path.dirname(rawSrtPath),
      `audio${safeAudioExt}`,
    );
    try {
      const audioResponse = await fetch(
        `${baseUrl}/api/tasks/${taskId}/file/audio_path`,
        {
          method: "GET",
          signal: AbortSignal.timeout(120_000),
        },
      );
      if (!audioResponse.ok) {
        console.error(
          `[stage3] RPC audio download failed (${audioResponse.status}); falling back to ffmpeg`,
        );
      } else {
        const audioBytes = Buffer.from(await audioResponse.arrayBuffer());
        if (audioBytes.byteLength === 0) {
          console.error(
            "[stage3] RPC returned empty audio; falling back to ffmpeg",
          );
        } else {
          await fs.promises.writeFile(localAudioPath, audioBytes);
          rpcAudioPath = localAudioPath;
          console.error(
            `[stage3] downloaded RPC audio (${audioBytes.byteLength} bytes)`,
          );
        }
      }
    } catch (error) {
      console.error(
        `[stage3] RPC audio download failed; falling back to ffmpeg: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    console.error(
      "[stage3] RPC task did not expose audio_path; falling back to local ffmpeg",
    );
  }

  const subtitleResponse = await fetch(
    `${baseUrl}/api/tasks/${taskId}/file/raw_subtitle_path`,
    {
      method: "GET",
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!subtitleResponse.ok) {
    throw new Error(
      `VideoCaptioner RPC subtitle download failed (${subtitleResponse.status})`,
    );
  }
  const subtitleBytes = Buffer.from(await subtitleResponse.arrayBuffer());
  if (subtitleBytes.byteLength === 0) {
    throw new Error("VideoCaptioner RPC returned an empty subtitle file");
  }
  await fs.promises.writeFile(rawSrtPath, subtitleBytes);

  return {
    taskId,
    traceId: task.trace_id ?? traceId,
    asrEngine: task.pipeline?.transcribe_model ?? "B 接口",
    rpcAudioPath,
    rpcSummary: task.summary ?? null,
    rpcDescription: task.description ?? null,
    rpcSummaryPath: task.summary_path ?? null,
  };
}

function parseSrt(srt: string): Array<{ text: string }> {
  return srt
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      const timeIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeIndex < 0) {
        return { text: lines.join(" ").trim() };
      }
      return {
        text: lines
          .slice(timeIndex + 1)
          .join(" ")
          .trim(),
      };
    })
    .filter((segment) => segment.text.length > 0);
}

function chunkTranscript(transcript: string, maxChars = 12000): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of transcript.split(/\n+/)) {
    const piece = paragraph.trim();
    if (!piece) continue;
    if ((current + "\n" + piece).length > maxChars && current) {
      chunks.push(current);
      current = piece;
    } else {
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function chatCompletion(
  config: Stage3Config,
  messages: Array<{ role: "system" | "user"; content: string }>,
  options: { jsonMode?: boolean; maxTokens?: number } = {},
): Promise<string> {
  const baseUrl = normalizeBaseUrl(config.llm.baseUrl);
  const endpoint = baseUrl.endsWith("/v1")
    ? `${baseUrl}/chat/completions`
    : `${baseUrl}/v1/chat/completions`;
  const body: Record<string, unknown> = {
    model: config.llm.model,
    messages,
    temperature: 0.2,
    max_tokens: options.maxTokens ?? 1200,
  };
  if (options.jsonMode) {
    body.response_format = { type: "json_object" };
  }

  const request = async (requestBody: Record<string, unknown>) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.llm.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout((config.llm.timeoutSec ?? 180) * 1000),
    });
    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      throw new Error(
        `LLM request failed (${response.status}): ${errorBody.slice(0, 500)}`,
      );
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("LLM returned empty content");
    }
    return content;
  };

  try {
    return await request(body);
  } catch (error) {
    if (options.jsonMode) {
      const fallbackBody = { ...body };
      delete fallbackBody.response_format;
      return await request(fallbackBody);
    }
    throw error;
  }
}

function parseJsonSummary(raw: string): Stage3Summary {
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
        `LLM summary is not valid JSON: ${cleaned.slice(0, 300)}`,
      );
    }
    parsed = JSON.parse(cleaned.slice(first, last + 1));
  }
  const value = parsed as Partial<Stage3Summary>;
  for (const field of ["title", "summary", "description"] as const) {
    if (typeof value[field] !== "string" || !value[field].trim()) {
      throw new Error(`LLM summary missing field: ${field}`);
    }
  }
  return {
    title: value.title!.trim(),
    summary: value.summary!.trim(),
    description: value.description!.trim(),
  };
}

async function summarizeTranscript(
  config: Stage3Config,
  bookmark: KarakeepBookmark,
  transcript: string,
): Promise<Stage3Summary> {
  const chunks = chunkTranscript(transcript);
  let sourceText = transcript;
  if (chunks.length > 1) {
    const chunkSummaries: string[] = [];
    for (let i = 0; i < chunks.length; i += 1) {
      console.error(
        `[stage3] summarising transcript chunk ${i + 1}/${chunks.length}`,
      );
      const result = await chatCompletion(
        config,
        [
          {
            role: "system",
            content:
              "你是中文视频内容编辑。只根据提供的口播稿片段，用中文客观概括事实、观点、案例和结论；保留专有名词；不要编造。只输出概括文本。",
          },
          {
            role: "user",
            content: `请用 250 字以内概括这段口播稿：\n\n${chunks[i]}`,
          },
        ],
        { maxTokens: 500 },
      );
      chunkSummaries.push(result.trim());
    }
    sourceText = chunkSummaries
      .map((summary, index) => `【片段 ${index + 1}】\n${summary}`)
      .join("\n\n");
  }

  const prompt = `你是中文视频内容编辑。请根据原始链接信息和 ASR 口播稿，输出一个严格 JSON 对象，且只包含以下三个字段：
- title：不超过 30 个汉字的准确标题；如果 ASR 把专有名词识别错了，可结合原始标题/简介纠正，但不要编造。
- summary：80～180 字的摘要，提炼核心观点、结论和适用场景。
- description：200～500 字的视频内容介绍，说明主题、主要观点、案例/论据，以及适合谁看。

不要输出 Markdown 代码块，不要添加 JSON 之外的解释。

原始标题：${bookmark.title ?? bookmark.content.title ?? "(无)"}
原始简介：${bookmark.content.description ?? "(无)"}
作者：${bookmark.content.author ?? "(未知)"}
平台：${bookmark.content.publisher ?? "(未知)"}
口播稿或分段概括：
${sourceText}`;

  const raw = await chatCompletion(
    config,
    [
      {
        role: "system",
        content: "你输出严格 JSON，内容准确、克制、信息密度高。",
      },
      { role: "user", content: prompt },
    ],
    { jsonMode: true, maxTokens: 1600 },
  );
  return parseJsonSummary(raw);
}

function parseJsonTitle(raw: string): string {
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
      throw new Error(`LLM title is not valid JSON: ${cleaned.slice(0, 300)}`);
    }
    parsed = JSON.parse(cleaned.slice(first, last + 1));
  }
  const value = parsed as { title?: unknown };
  if (typeof value.title !== "string" || !value.title.trim()) {
    throw new Error("LLM title is empty");
  }
  return value.title.trim().slice(0, 120);
}

async function generateTitleWithRpcSummary(
  config: Stage3Config,
  bookmark: KarakeepBookmark,
  rpcSummary: string,
  rpcDescription: string,
): Promise<string> {
  const prompt = `你是中文视频内容编辑。请根据原始链接信息和已经生成的视频摘要，给出一个准确、不过度夸张的中文标题。只输出严格 JSON 对象，且仅包含 title 字段。
- title：不超过 30 个汉字；如果 ASR 把专有名词识别错了，可结合原始标题/简介纠正，但不要编造。

不要输出 Markdown 代码块，不要添加 JSON 之外的解释。

原始标题：${bookmark.title ?? bookmark.content.title ?? "(无)"}
原始简介：${bookmark.content.description ?? "(无)"}
作者：${bookmark.content.author ?? "(未知)"}
平台：${bookmark.content.publisher ?? "(未知)"}
RPC 摘要：${rpcSummary}
RPC 内容介绍：${rpcDescription}`;
  const raw = await chatCompletion(
    config,
    [
      {
        role: "system",
        content: "你输出严格 JSON，标题准确、克制、信息密度高。",
      },
      { role: "user", content: prompt },
    ],
    { jsonMode: true, maxTokens: 300 },
  );
  return parseJsonTitle(raw);
}

function contentTypeForExtension(fileName: string, fallback: string): string {
  switch (path.extname(fileName).toLowerCase()) {
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mkv":
      return "video/x-matroska";
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
      return "audio/mp4";
    case ".wav":
      return "audio/wav";
    case ".srt":
      return "application/x-subrip";
    case ".vtt":
      return "text/vtt";
    case ".txt":
      return "text/plain";
    case ".md":
      return "text/markdown";
    case ".json":
      return "application/json";
    default:
      return fallback;
  }
}

async function main() {
  const { values, flags } = parseArgs(process.argv.slice(2));
  const configPath = path.resolve(
    expandHome(
      values.config ??
        path.join(os.homedir(), ".config/karakeep-stage3/config.json"),
    ),
  );
  const config = loadConfig(configPath);
  const bookmarkId = values["bookmark-id"];
  if (!bookmarkId) {
    throw new Error("--bookmark-id is required");
  }

  const hasFile = Boolean(values["source-file"]);
  const hasMinio = Boolean(values["source-bucket"] && values["source-key"]);
  const hasUrl = Boolean(values["source-url"]);
  const sourceModes = [hasFile, hasMinio, hasUrl].filter(Boolean).length;
  if (sourceModes !== 1) {
    throw new Error(
      "Specify exactly one source: --source-file, --source-bucket + --source-key, or --source-url",
    );
  }

  const baseWorkDir = values["work-dir"]
    ? path.resolve(expandHome(values["work-dir"]))
    : os.tmpdir();
  await fs.promises.mkdir(baseWorkDir, { recursive: true });
  const workDir = await fs.promises.mkdtemp(
    path.join(baseWorkDir, "karakeep-stage3-"),
  );
  console.error(`[stage3] work dir: ${workDir}`);

  try {
    console.error("[stage3] fetching bookmark metadata");
    const bookmark = await karakeepRequest<KarakeepBookmark>(
      config,
      "GET",
      `/api/v1/bookmarks/${encodeURIComponent(bookmarkId)}?includeContent=false`,
    );
    if (bookmark.content.type !== "link") {
      throw new Error(`Bookmark ${bookmarkId} is not a link bookmark`);
    }

    const rawSourceName = values["source-file"]
      ? path.basename(values["source-file"]!)
      : values["source-key"]
        ? path.basename(values["source-key"]!)
        : "source.mp4";
    const sourceExt = path.extname(rawSourceName).toLowerCase() || ".mp4";
    const safeExt = /^\.[a-z0-9]+$/.test(sourceExt) ? sourceExt : ".mp4";
    const sourceName =
      rawSourceName && rawSourceName !== "." && rawSourceName !== ".."
        ? rawSourceName
        : `source${safeExt}`;
    const sourcePath = path.join(workDir, sourceName);

    if (hasFile) {
      await fs.promises.copyFile(
        path.resolve(expandHome(values["source-file"]!)),
        sourcePath,
      );
    } else if (hasMinio) {
      console.error(
        `[stage3] downloading ${values["source-bucket"]}/${values["source-key"]} from MinIO`,
      );
      await downloadMinioObject(
        config,
        values["source-bucket"]!,
        values["source-key"]!,
        sourcePath,
      );
    } else {
      console.error("[stage3] downloading source URL");
      const response = await fetch(values["source-url"]!, {
        signal: AbortSignal.timeout((config.timeoutSec ?? 1800) * 1000),
      });
      if (!response.ok || !response.body) {
        throw new Error(`Source URL download failed (${response.status})`);
      }
      await pipeline(
        Readable.fromWeb(response.body as never),
        fs.createWriteStream(sourcePath),
      );
    }

    const sourceInfo = await fileInfo(sourcePath);
    console.error(`[stage3] source ready (${sourceInfo.sizeBytes} bytes)`);

    const rawSrtPath = path.join(workDir, "subtitles.raw.srt");
    const subtitlesPath = path.join(workDir, "subtitles.srt");
    const videocaptioner = config.videocaptionerPath ?? "videocaptioner";
    const language = config.language ?? "zh";
    const rpcUrl =
      values["videocaptioner-rpc-url"] ?? config.videocaptionerRpcUrl;
    const rpcTraceId = `karakeep:stage3:${bookmarkId}`;
    let rpcResult: RpcTranscriptionResult | null = null;
    if (rpcUrl) {
      console.error(
        `[stage3] transcribing via VideoCaptioner RPC (${rpcUrl}), traceId=${rpcTraceId}`,
      );
      rpcResult = await transcribeWithRpc(
        config,
        rpcUrl,
        sourcePath,
        rawSrtPath,
        language,
        rpcTraceId,
      );
    } else {
      const cliAsrEngine = config.asrEngine ?? "bijian";
      console.error(
        `[stage3] transcribing with VideoCaptioner CLI (${cliAsrEngine}, ${language})`,
      );
      await runCommand(
        videocaptioner,
        [
          "transcribe",
          sourcePath,
          "--asr",
          cliAsrEngine,
          "--language",
          language,
          "--format",
          "srt",
          "-o",
          rawSrtPath,
          "-q",
        ],
        { timeoutMs: (config.timeoutSec ?? 1800) * 1000 },
      );
    }

    let audioPath = path.join(workDir, "audio.mp3");
    if (rpcResult?.rpcAudioPath) {
      audioPath = rpcResult.rpcAudioPath;
      console.error(`[stage3] reusing RPC audio (${path.basename(audioPath)})`);
    } else {
      console.error("[stage3] extracting audio with ffmpeg");
      await runCommand(config.ffmpegPath ?? "ffmpeg", [
        "-y",
        "-i",
        sourcePath,
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        audioPath,
      ]);
    }

    if (flags.has("polish-subtitles")) {
      console.error("[stage3] polishing subtitles with VideoCaptioner LLM");
      await runCommand(
        videocaptioner,
        [
          "subtitle",
          rawSrtPath,
          "--no-translate",
          "--format",
          "srt",
          "-o",
          subtitlesPath,
          "-q",
        ],
        {
          timeoutMs: (config.timeoutSec ?? 1800) * 1000,
          env: {
            ...process.env,
            OPENAI_API_KEY: config.llm.apiKey,
            OPENAI_BASE_URL: config.llm.baseUrl,
            OPENAI_MODEL: config.llm.model,
          },
        },
      );
    } else {
      await fs.promises.copyFile(rawSrtPath, subtitlesPath);
    }

    const srtText = await fs.promises.readFile(subtitlesPath, "utf8");
    const segments = parseSrt(srtText);
    if (segments.length === 0) {
      throw new Error("VideoCaptioner produced no subtitle segments");
    }
    const transcript = segments
      .map((segment) => segment.text)
      .join("\n")
      .trim();
    if (!transcript) {
      throw new Error("Transcript is empty");
    }
    const transcriptPath = path.join(workDir, "transcript.txt");
    await fs.promises.writeFile(transcriptPath, transcript + "\n", "utf8");

    let metadata: Stage3Summary;
    let llmError: string | null = null;
    let rpcSummaryReused = false;
    const fallbackTitle =
      bookmark.title ??
      bookmark.content.title ??
      bookmark.content.author ??
      "视频内容";
    const rpcSummary = rpcResult?.rpcSummary?.trim() || null;
    const rpcDescription = rpcResult?.rpcDescription?.trim() || null;

    if (rpcSummary && rpcDescription) {
      rpcSummaryReused = true;
      console.error(
        "[stage3] reusing RPC summary/description; generating title only with LLM",
      );
      try {
        const title = await generateTitleWithRpcSummary(
          config,
          bookmark,
          rpcSummary,
          rpcDescription,
        );
        metadata = {
          title,
          summary: rpcSummary,
          description: rpcDescription,
        };
      } catch (error) {
        llmError = error instanceof Error ? error.message : String(error);
        console.error(`[stage3] LLM title generation failed: ${llmError}`);
        metadata = {
          title: fallbackTitle.slice(0, 120),
          summary: rpcSummary,
          description: rpcDescription,
        };
      }
    } else {
      console.error(
        `[stage3] generating title/summary/description with LLM (${config.llm.model})`,
      );
      try {
        metadata = await summarizeTranscript(config, bookmark, transcript);
        if (rpcSummary) {
          metadata.summary = rpcSummary;
          rpcSummaryReused = true;
        }
        if (rpcDescription) {
          metadata.description = rpcDescription;
          rpcSummaryReused = true;
        }
      } catch (error) {
        llmError = error instanceof Error ? error.message : String(error);
        console.error(`[stage3] LLM summary failed: ${llmError}`);
        metadata = {
          title: fallbackTitle.slice(0, 120),
          summary: rpcSummary ?? transcript.replace(/\s+/g, " ").slice(0, 180),
          description:
            rpcDescription ??
            (bookmark.content.description ?? transcript)
              .replace(/\s+/g, " ")
              .slice(0, 500),
        };
      }
    }

    const stage3KeyPrefix = `stage3/${bookmarkId}`;
    const audioFileName = `stage3-audio${path.extname(audioPath).toLowerCase() || ".mp3"}`;
    const audioContentType = contentTypeForExtension(audioPath, "audio/mpeg");
    const artifacts: ArtifactRecord[] = [];

    if (hasMinio) {
      artifacts.push({
        kind: "sourceVideo",
        fileName: `stage3-source${safeExt}`,
        bucket: values["source-bucket"]!,
        objectKey: values["source-key"]!,
        contentType: contentTypeForExtension(sourcePath, "video/mp4"),
        ...sourceInfo,
      });
    } else {
      const objectKey = `${stage3KeyPrefix}/source${safeExt}`;
      await putMinioObject(
        config,
        sourcePath,
        objectKey,
        contentTypeForExtension(sourcePath, "video/mp4"),
        sourceInfo.sha256,
      );
      artifacts.push({
        kind: "sourceVideo",
        fileName: `stage3-source${safeExt}`,
        bucket: config.minio.bucket,
        objectKey,
        contentType: contentTypeForExtension(sourcePath, "video/mp4"),
        ...sourceInfo,
      });
    }

    for (const [kind, fileName, filePath, contentType] of [
      ["audio", audioFileName, audioPath, audioContentType],
      [
        "subtitles",
        "stage3-subtitles.srt",
        subtitlesPath,
        "application/x-subrip",
      ],
      ["transcript", "stage3-transcript.txt", transcriptPath, "text/plain"],
    ] as const) {
      const info = await fileInfo(filePath);
      const objectKey = `${stage3KeyPrefix}/${fileName.replace(/^stage3-/, "")}`;
      await putMinioObject(
        config,
        filePath,
        objectKey,
        contentType,
        info.sha256,
      );
      artifacts.push({
        kind,
        fileName,
        bucket: config.minio.bucket,
        objectKey,
        contentType,
        ...info,
      });
    }

    const metadataObject = {
      schemaVersion: 1,
      bookmarkId,
      sourceUrl: bookmark.content.url ?? null,
      processedAt: new Date().toISOString(),
      videocaptioner: {
        mode: rpcResult ? "rpc" : "cli",
        asrEngine: rpcResult?.asrEngine ?? config.asrEngine ?? "bijian",
        language,
        subtitleCount: segments.length,
        polished: flags.has("polish-subtitles"),
        ...(rpcResult
          ? {
              rpcTaskId: rpcResult.taskId,
              rpcTraceId: rpcResult.traceId,
              rpcAudioReused: Boolean(rpcResult.rpcAudioPath),
              ...(rpcResult.rpcSummaryPath
                ? { rpcSummaryPath: rpcResult.rpcSummaryPath }
                : {}),
            }
          : {}),
      },
      llm: {
        model: config.llm.model,
        status: llmError ? "fallback" : "success",
        rpcSummaryReused,
        error: llmError,
      },
      metadata,
      transcriptLength: transcript.length,
      artifacts,
    };
    const metadataPath = path.join(workDir, "stage3-metadata.json");
    await fs.promises.writeFile(
      metadataPath,
      JSON.stringify(metadataObject, null, 2),
      "utf8",
    );
    const metadataInfo = await fileInfo(metadataPath);
    const metadataKey = `${stage3KeyPrefix}/metadata.json`;
    await putMinioObject(
      config,
      metadataPath,
      metadataKey,
      "application/json",
      metadataInfo.sha256,
    );
    artifacts.push({
      kind: "metadata",
      fileName: "stage3-metadata.json",
      bucket: config.minio.bucket,
      objectKey: metadataKey,
      contentType: "application/json",
      ...metadataInfo,
    });

    console.error("[stage3] uploading artifacts to Karakeep");
    const uploaded: Array<{
      assetId: string;
      fileName: string;
      assetType: "video" | "userUploaded";
    }> = [];
    const assetPlan: Array<{
      fileName: string;
      filePath: string;
      contentType: string;
      assetType: "video" | "userUploaded";
    }> = [
      {
        fileName: `stage3-source${safeExt}`,
        filePath: sourcePath,
        contentType: contentTypeForExtension(sourcePath, "video/mp4"),
        assetType: "video",
      },
      {
        fileName: audioFileName,
        filePath: audioPath,
        contentType: audioContentType,
        assetType: "userUploaded",
      },
      {
        fileName: "stage3-subtitles.srt",
        filePath: subtitlesPath,
        contentType: "application/x-subrip",
        assetType: "userUploaded",
      },
      {
        fileName: "stage3-transcript.txt",
        filePath: transcriptPath,
        contentType: "text/plain",
        assetType: "userUploaded",
      },
      {
        fileName: "stage3-metadata.json",
        filePath: metadataPath,
        contentType: "application/json",
        assetType: "userUploaded",
      },
    ];

    for (const asset of assetPlan) {
      const assetId = await uploadKarakeepAsset(
        config,
        asset.filePath,
        asset.fileName,
        asset.contentType,
      );
      await attachKarakeepAsset(config, bookmarkId, assetId, asset.assetType);
      uploaded.push({
        assetId,
        fileName: asset.fileName,
        assetType: asset.assetType,
      });
    }

    const oldStage3Assets = (bookmark.assets ?? []).filter((asset) =>
      asset.fileName?.startsWith("stage3-"),
    );
    for (const oldAsset of oldStage3Assets) {
      await detachKarakeepAsset(config, bookmarkId, oldAsset.id);
    }

    console.error("[stage3] updating Karakeep bookmark metadata");
    await karakeepRequest(
      config,
      "PATCH",
      `/api/v1/bookmarks/${encodeURIComponent(bookmarkId)}`,
      {
        title: metadata.title,
        summary: metadata.summary,
        description: metadata.description,
      },
    );

    const result = {
      status: llmError ? "completed_with_llm_fallback" : "completed",
      bookmarkId,
      title: metadata.title,
      summary: metadata.summary,
      description: metadata.description,
      subtitleSegments: segments.length,
      transcriptCharacters: transcript.length,
      llmError,
      rpcTraceId: rpcResult?.traceId ?? null,
      rpcAudioReused: Boolean(rpcResult?.rpcAudioPath),
      rpcSummaryReused,
      minio: {
        bucket: config.minio.bucket,
        prefix: stage3KeyPrefix,
        artifacts,
      },
      karakeepAssets: uploaded,
      workDir: flags.has("keep-work-dir") ? workDir : undefined,
    };
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (!flags.has("keep-work-dir")) {
      await fs.promises
        .rm(workDir, { recursive: true, force: true })
        .catch(() => undefined);
    }
  }
}

main().catch((error) => {
  console.error(
    `[stage3] failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  process.exitCode = 1;
});
