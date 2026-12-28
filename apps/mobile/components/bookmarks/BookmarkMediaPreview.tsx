import { useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import WebView from "react-native-webview";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Download,
  FileCode,
  FileText,
  Music,
} from "lucide-react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import BookmarkTextMarkdown from "@/components/bookmarks/BookmarkTextMarkdown";
import { downloadAttachment } from "@/lib/downloadAttachment";
import { useSignedAssetUrl } from "@/lib/hooks";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { READABLE_CONTENT_MAX_WIDTH } from "@/lib/responsive";
import useAppSettings from "@/lib/settings";
import { buildApiHeaders } from "@/lib/utils";
import { useColorScheme } from "@/lib/useColorScheme";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";
import {
  ATTACHMENT_PREVIEW_LABEL_KEYS,
  getAttachmentPreviewKind,
} from "@karakeep/shared/utils/attachmentPreviews";
import type { AttachmentPreviewKind } from "@karakeep/shared/utils/attachmentPreviews";

type BookmarkAsset = ZBookmark["assets"][number];

const MAX_TEXT_PREVIEW_CHARS = 500_000;

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildVideoHtml(url: string): string {
  const src = escapeHtmlAttribute(url);
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
      body { display: flex; align-items: center; justify-content: center; }
      video { width: 100%; height: 100%; max-height: 100%; background: #000; outline: none; }
    </style>
  </head>
  <body>
    <video controls playsinline webkit-playsinline preload="metadata" src="${src}"></video>
  </body>
</html>`;
}

function buildAudioHtml(url: string, background: string): string {
  const src = escapeHtmlAttribute(url);
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: ${background}; overflow: hidden; }
      body { display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 0 16px; }
      audio { width: 100%; max-width: 560px; }
    </style>
  </head>
  <body>
    <audio controls preload="metadata" src="${src}"></audio>
  </body>
</html>`;
}

function AttachmentKindIcon({
  kind,
  color,
}: {
  kind: AttachmentPreviewKind;
  color: string;
}) {
  if (kind === "audio") {
    return <Music size={18} color={color} />;
  }
  if (kind === "json") {
    return <FileCode size={18} color={color} />;
  }
  return <FileText size={18} color={color} />;
}

function PreviewState({
  loading = false,
  message,
  onRetry,
  retryLabel,
}: {
  loading?: boolean;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  const { colors } = useColorScheme();
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-background px-6 py-8">
      {loading ? (
        <ActivityIndicator />
      ) : (
        <AlertCircle size={32} color={colors.grey} />
      )}
      <Text color="tertiary" className="text-center">
        {message}
      </Text>
      {onRetry ? (
        <Button variant="secondary" onPress={onRetry}>
          <Text>{retryLabel}</Text>
        </Button>
      ) : null}
    </View>
  );
}

function PreviewHeader({
  asset,
  kind,
  isDownloading,
  onDownload,
}: {
  asset: BookmarkAsset;
  kind: AttachmentPreviewKind;
  isDownloading: boolean;
  onDownload: () => void;
}) {
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();
  const name = asset.fileName ?? tShared(ATTACHMENT_PREVIEW_LABEL_KEYS[kind]);

  return (
    <View className="flex-row items-center gap-2 border-b border-border bg-background px-4 py-2.5">
      <AttachmentKindIcon kind={kind} color={colors.grey} />
      <Text className="flex-1" numberOfLines={1}>
        {name}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tShared("preview.asset_previews.download")}
        disabled={isDownloading}
        hitSlop={8}
        onPress={onDownload}
        className="flex-row items-center gap-1 rounded-md px-2 py-1 active:opacity-60"
      >
        {isDownloading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Download size={16} color={colors.primary} />
        )}
        <Text variant="subhead" className="text-primary">
          {tShared("preview.asset_previews.download")}
        </Text>
      </Pressable>
    </View>
  );
}

function useDownloadAsset(asset: BookmarkAsset) {
  const { settings } = useAppSettings();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [isDownloading, setIsDownloading] = useState(false);

  const download = async () => {
    if (isDownloading) {
      return;
    }
    setIsDownloading(true);
    try {
      await downloadAttachment(asset, settings);
    } catch (error) {
      toast({
        message:
          error instanceof Error
            ? error.message
            : t("attachments.download_failed"),
        variant: "destructive",
        showProgress: false,
      });
    } finally {
      setIsDownloading(false);
    }
  };

  return { isDownloading, download };
}

export function BookmarkVideoPreview({ bookmark }: { bookmark: ZBookmark }) {
  const { t } = useTranslation();
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }

  const videoAsset = bookmark.assets.find(
    (asset) => asset.assetType === "video",
  );
  const videoAssetId = bookmark.content.videoAssetId ?? videoAsset?.id ?? null;
  const {
    data: signedUrl,
    error,
    isPending,
    refetch,
  } = useSignedAssetUrl(videoAssetId);

  if (!videoAssetId) {
    return <PreviewState message={t("bookmarks.video_unavailable")} />;
  }
  if (isPending) {
    return <PreviewState loading message={t("bookmarks.video_loading")} />;
  }
  if (error || !signedUrl) {
    return (
      <PreviewState
        message={t("bookmarks.video_load_failed")}
        onRetry={() => void refetch()}
        retryLabel={t("actions.retry")}
      />
    );
  }

  return (
    <View className="flex-1 bg-black">
      <WebView
        originWhitelist={["*"]}
        source={{ html: buildVideoHtml(signedUrl) }}
        style={{ flex: 1, backgroundColor: "#000" }}
        javaScriptEnabled={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        setSupportMultipleWindows={false}
        scrollEnabled={false}
      />
    </View>
  );
}

function BookmarkAudioAttachment({ asset }: { asset: BookmarkAsset }) {
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();
  const {
    data: signedUrl,
    error,
    isPending,
    refetch,
  } = useSignedAssetUrl(asset.id);
  const { isDownloading, download } = useDownloadAsset(asset);

  return (
    <View className="flex-1 bg-background">
      <PreviewHeader
        asset={asset}
        kind="audio"
        isDownloading={isDownloading}
        onDownload={() => void download()}
      />
      {isPending ? (
        <PreviewState
          loading
          message={tShared("preview.asset_previews.loading")}
        />
      ) : error || !signedUrl ? (
        <PreviewState
          message={tShared("preview.asset_previews.load_error")}
          onRetry={() => void refetch()}
          retryLabel={tShared("preview.asset_previews.retry")}
        />
      ) : (
        <View className="flex-1 justify-center p-4">
          <View
            className="overflow-hidden rounded-xl bg-card"
            style={{ borderCurve: "continuous" }}
          >
            <WebView
              originWhitelist={["*"]}
              source={{ html: buildAudioHtml(signedUrl, colors.background) }}
              style={{ height: 96, backgroundColor: colors.background }}
              javaScriptEnabled={false}
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction
              setSupportMultipleWindows={false}
              scrollEnabled={false}
            />
          </View>
        </View>
      )}
    </View>
  );
}

function formatJsonPreview(text: string, truncated: boolean): string {
  if (truncated) {
    return text;
  }
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function BookmarkTextAttachment({
  asset,
  kind,
}: {
  asset: BookmarkAsset;
  kind: Exclude<AttachmentPreviewKind, "audio">;
}) {
  const { settings } = useAppSettings();
  const { t: tShared } = useSharedTranslation();
  const { isDownloading, download } = useDownloadAsset(asset);
  const textQuery = useQuery({
    queryKey: ["attachment-preview", settings.address, asset.id],
    queryFn: async () => {
      const response = await fetch(
        `${settings.address.replace(/\/+$/, "")}${getAssetUrl(asset.id)}`,
        {
          headers: buildApiHeaders(settings.apiKey, settings.customHeaders),
        },
      );
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const text = await response.text();
      return {
        text: text.slice(0, MAX_TEXT_PREVIEW_CHARS),
        truncated: text.length > MAX_TEXT_PREVIEW_CHARS,
      };
    },
    staleTime: 60_000,
    retry: false,
  });

  const text = textQuery.data?.text ?? "";
  const truncated = textQuery.data?.truncated ?? false;
  const displayText =
    kind === "json" ? formatJsonPreview(text, truncated) : text;
  const monospaceStyle =
    kind === "txt"
      ? undefined
      : { fontFamily: Platform.select({ ios: "Menlo", android: "monospace" }) };

  return (
    <View className="flex-1 bg-background">
      <PreviewHeader
        asset={asset}
        kind={kind}
        isDownloading={isDownloading}
        onDownload={() => void download()}
      />
      {textQuery.isPending ? (
        <PreviewState
          loading
          message={tShared("preview.asset_previews.loading")}
        />
      ) : textQuery.isError ? (
        <PreviewState
          message={tShared("preview.asset_previews.load_error")}
          onRetry={() => void textQuery.refetch()}
          retryLabel={tShared("preview.asset_previews.retry")}
        />
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            width: "100%",
            maxWidth: READABLE_CONTENT_MAX_WIDTH,
            alignSelf: "center",
            padding: 16,
          }}
        >
          {truncated ? (
            <Text
              variant="footnote"
              color="tertiary"
              className="mb-3 rounded-lg bg-muted/40 p-3"
            >
              {tShared("preview.asset_previews.truncated")}
            </Text>
          ) : null}
          {kind === "md" ? (
            <BookmarkTextMarkdown text={text} size="subhead" />
          ) : (
            <Text
              variant={kind === "txt" ? "subhead" : "footnote"}
              selectable
              style={monospaceStyle}
            >
              {displayText}
            </Text>
          )}
        </ScrollView>
      )}
    </View>
  );
}

export function BookmarkAttachmentPreview({
  bookmark,
  assetId,
}: {
  bookmark: ZBookmark;
  assetId: string;
}) {
  const { t } = useTranslation();
  const asset = bookmark.assets.find((candidate) => candidate.id === assetId);
  const kind = asset ? getAttachmentPreviewKind(asset) : null;

  if (!asset || !kind) {
    return <PreviewState message={t("bookmarks.attachment_unavailable")} />;
  }
  if (kind === "audio") {
    return <BookmarkAudioAttachment asset={asset} />;
  }
  return <BookmarkTextAttachment asset={asset} kind={kind} />;
}
