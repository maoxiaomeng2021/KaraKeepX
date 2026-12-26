import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Download } from "lucide-react";

import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";

import { Button } from "@/components/ui/button";
import { MarkdownReadonly } from "@/components/ui/markdown/markdown-readonly";
import LoadingSpinner from "@/components/ui/spinner";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

import {
  ATTACHMENT_PREVIEW_LABEL_KEYS,
  getAttachmentPreviewKind,
} from "./attachmentPreviews";
import type { BookmarkAsset } from "./attachmentPreviews";
import { ATTACHMENT_PREVIEW_ICONS } from "./attachmentPreviewIcons";

const MAX_TEXT_PREVIEW_CHARS = 500_000;

async function loadTextPreview(
  assetId: string,
): Promise<{ text: string; truncated: boolean }> {
  const response = await fetch(getAssetUrl(assetId));
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  if (!response.body) {
    const text = await response.text();
    return {
      text: text.slice(0, MAX_TEXT_PREVIEW_CHARS),
      truncated: text.length > MAX_TEXT_PREVIEW_CHARS,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length >= MAX_TEXT_PREVIEW_CHARS) {
      text = text.slice(0, MAX_TEXT_PREVIEW_CHARS);
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  text += decoder.decode();
  return { text, truncated };
}

function formatJsonPreview(text: string, truncated: boolean): string {
  if (truncated) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function PreviewHeader({
  asset,
  kind,
}: {
  asset: BookmarkAsset;
  kind: NonNullable<ReturnType<typeof getAttachmentPreviewKind>>;
}) {
  const { t } = useTranslation();
  const Icon = ATTACHMENT_PREVIEW_ICONS[kind];
  const name = asset.fileName ?? t(ATTACHMENT_PREVIEW_LABEL_KEYS[kind]);

  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <p className="truncate text-sm font-medium" title={name}>
          {name}
        </p>
      </div>
      <Button asChild variant="ghost" size="sm" className="shrink-0">
        <Link
          href={getAssetUrl(asset.id)}
          target="_blank"
          download={name}
          prefetch={false}
        >
          <Download className="size-3.5" />
          {t("preview.asset_previews.download")}
        </Link>
      </Button>
    </div>
  );
}

export default function AttachmentPreviewSection({
  asset,
}: {
  asset: BookmarkAsset;
}) {
  const { t } = useTranslation();
  const kind = getAttachmentPreviewKind(asset);
  const textQuery = useQuery({
    queryKey: ["attachment-preview", asset.id],
    queryFn: () => loadTextPreview(asset.id),
    enabled: kind !== null && kind !== "audio",
    staleTime: 60_000,
  });

  if (!kind) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
        {t("preview.asset_previews.not_supported")}
      </div>
    );
  }

  if (kind === "audio") {
    return (
      <div className="flex h-full w-full items-center justify-center overflow-y-auto p-4 sm:p-6">
        <div className="w-full max-w-2xl overflow-hidden rounded-xl border bg-card shadow-sm">
          <PreviewHeader asset={asset} kind={kind} />
          <div className="space-y-3 p-4 sm:p-6">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption -- audio previews have no caption track */}
            <audio
              className="w-full"
              controls
              preload="metadata"
              src={getAssetUrl(asset.id)}
            >
              {t("preview.asset_previews.not_supported")}
            </audio>
          </div>
        </div>
      </div>
    );
  }

  const text = textQuery.data?.text ?? "";
  const truncated = textQuery.data?.truncated ?? false;
  const displayText =
    kind === "json" ? formatJsonPreview(text, truncated) : text;

  return (
    <div className="flex h-full min-h-0 w-full p-3 sm:p-6">
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
        <PreviewHeader asset={asset} kind={kind} />
        {textQuery.isLoading ? (
          <div className="flex flex-1 items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
            <LoadingSpinner className="size-4" />
            {t("preview.asset_previews.loading")}
          </div>
        ) : textQuery.isError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm text-destructive">
              {t("preview.asset_previews.load_error")}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void textQuery.refetch()}
            >
              {t("preview.asset_previews.retry")}
            </Button>
          </div>
        ) : (
          <>
            {truncated ? (
              <p className="shrink-0 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                {t("preview.asset_previews.truncated")}
              </p>
            ) : null}
            {kind === "md" ? (
              <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
                <MarkdownReadonly className="max-w-none text-sm leading-7">
                  {text}
                </MarkdownReadonly>
              </div>
            ) : (
              <pre
                className={cn(
                  "min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-foreground selection:bg-primary/20 selection:text-foreground",
                  kind === "txt"
                    ? "font-sans text-sm leading-7"
                    : "font-mono text-xs leading-relaxed",
                )}
              >
                {displayText}
              </pre>
            )}
          </>
        )}
      </div>
    </div>
  );
}
