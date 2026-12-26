import { describe, expect, it } from "vitest";

import { chunkTranscript, selectVideoEnrichSource } from "./videoEnrich";

describe("selectVideoEnrichSource", () => {
  it("prefers the ASR transcript", () => {
    const result = selectVideoEnrichSource({
      transcript: "ASR transcript",
      rpcSummary: "RPC summary",
      rpcDescription: "RPC description",
      linkDescription: "Link description",
    });
    expect(result).toEqual({ source: "asr", text: "ASR transcript" });
  });

  it("ignores subtitle-credit-only ASR and falls back to RPC content", () => {
    const result = selectVideoEnrichSource({
      transcript: "字幕by索兰娅",
      rpcSummary: "RPC summary",
      rpcDescription: "RPC description",
      linkDescription: "Link description",
    });
    expect(result).toEqual({
      source: "rpc-summary",
      text: "RPC summary\n\nRPC description",
    });
  });

  it("falls back to RPC summary and description when ASR is empty", () => {
    const result = selectVideoEnrichSource({
      transcript: "   ",
      rpcSummary: "RPC summary",
      rpcDescription: "RPC description",
      linkDescription: "Link description",
    });
    expect(result).toEqual({
      source: "rpc-summary",
      text: "RPC summary\n\nRPC description",
    });
  });

  it("falls back to bookmark metadata only when both ASR and RPC content are empty", () => {
    const result = selectVideoEnrichSource({
      transcript: "",
      rpcSummary: null,
      rpcDescription: " ",
      bookmarkTitle: "Bookmark title",
      linkTitle: "Link title",
      linkDescription: "Link description",
    });
    expect(result).toEqual({
      source: "link-metadata",
      text: "Bookmark title\n\nLink title\n\nLink description",
    });
  });
});

describe("chunkTranscript", () => {
  it("hard-splits oversized paragraphs so article content stays within model limits", () => {
    const chunks = chunkTranscript("a".repeat(25), 10);
    expect(chunks).toEqual(["aaaaaaaaaa", "aaaaaaaaaa", "aaaaa"]);
  });

  it("packs multiple short paragraphs and splits long ones at paragraph boundaries", () => {
    const chunks = chunkTranscript("short paragraph\n\nanother", 20);
    expect(chunks).toEqual(["short paragraph", "another"]);
  });
});
