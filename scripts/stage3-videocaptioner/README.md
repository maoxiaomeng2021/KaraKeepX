# Stage 3: VideoCaptioner + LLM processor

This script is the reference Stage 3 worker for Karakeep video bookmarks. It runs on the Mac that has
VideoCaptioner installed and consumes a source video either from a MinIO object or a local file.

## Inputs

Required:

- `--bookmark-id <karakeep bookmark id>`
- one source:
  - `--source-bucket <bucket> --source-key <key>` (Stage 2 staging object), or
  - `--source-file <path>` (local video), or
  - `--source-url <url>` (presigned/downloadable URL)

Optional:

- `--config <path>` — defaults to `~/.config/karakeep-stage3/config.json`
- `--videocaptioner-rpc-url <url>` — use a running VideoCaptioner RPC server instead of the local CLI
- `--polish-subtitles` — additionally run VideoCaptioner's LLM subtitle correction
- `--work-dir <path>` — place temporary work under this directory
- `--keep-work-dir` — keep the generated temporary files

The config file is JSON and should be `chmod 600`; see `config.example.json`. Secrets are never accepted
through git-tracked files.

## Outputs

The processor produces and uploads these artifacts to MinIO under `stage3/<bookmarkId>/`:

| Kind | Karakeep attachment | MIME |
| --- | --- | --- |
| `sourceVideo` | `video` (or existing Stage 2 MinIO reference) | `video/mp4`, `video/webm`, `video/x-matroska` |
| `audio` | `userUploaded` | `audio/wav`（RPC 复用）或 `audio/mpeg`（CLI/回退） |
| `subtitles` | `userUploaded` | `application/x-subrip` |
| `transcript` | `userUploaded` | `text/plain` |
| `metadata` | `userUploaded` | `application/json` |

When `videocaptionerRpcUrl` (or `--videocaptioner-rpc-url`) is configured, the script uploads the source to
`POST /api/tasks/upload` with deterministic `traceId = karakeep:stage3:<bookmarkId>`, polls
`GET /api/tasks/:taskId`, downloads the raw SRT through
`GET /api/tasks/:taskId/file/raw_subtitle_path`, and downloads the RPC-produced audio through
`GET /api/tasks/:taskId/file/audio_path`. Re-runs for the same bookmark can be queried with
`GET /api/tasks?traceId=karakeep:stage3:<bookmarkId>`.

The script reuses the RPC task's `summary` and `description` fields and only asks the LLM for the final
title. If the RPC task does not provide audio or summary fields, it falls back to local ffmpeg audio
extraction and a full transcript-based LLM summary. The local VideoCaptioner CLI remains the default when no
RPC URL is configured.

It also updates the bookmark through Karakeep's existing API:

- `title` from LLM-generated title (also stored in `metadata.json`)
- `summary` from LLM-generated summary
- `description` from LLM-generated video introduction
- Karakeep assets are uploaded through `POST /api/v1/assets` and bound through
  `POST /api/v1/bookmarks/:bookmarkId/assets`

The JSON manifest written to `metadata` has this contract:

```json
{
  "schemaVersion": 1,
  "bookmarkId": "...",
  "sourceUrl": "https://weixin.qq.com/sph/...",
  "processedAt": "2026-12-26T00:00:00.000Z",
  "videocaptioner": {
    "mode": "rpc",
    "asrEngine": "B 接口",
    "language": "zh",
    "subtitleCount": 243,
    "polished": false,
    "rpcTaskId": 5,
    "rpcTraceId": "karakeep:stage3:<bookmarkId>",
    "rpcAudioReused": true,
    "rpcSummaryPath": "/app/AppData/uploads/.../video.summary.md"
  },
  "llm": {
    "model": "ollama:deepseek-v4.1-flash",
    "status": "success",
    "rpcSummaryReused": true,
    "error": null
  },
  "metadata": {
    "title": "...",
    "summary": "...",
    "description": "..."
  },
  "transcriptLength": 9420,
  "artifacts": [
    {
      "kind": "audio",
      "fileName": "stage3-audio.wav",
      "bucket": "karakeep-staging",
      "objectKey": "stage3/<bookmarkId>/audio.wav",
      "contentType": "audio/wav",
      "sizeBytes": 12345,
      "sha256": "..."
    }
  ]
}
```

## Run

```bash
./node_modules/.bin/tsx scripts/stage3-videocaptioner/process.ts \
  --config ~/.config/karakeep-stage3/config.json \
  --bookmark-id <bookmarkId> \
  --source-bucket karakeep-staging \
  --source-key wechat-channels/<bookmarkId>/video.mp4
```
