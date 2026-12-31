import { Fragment } from "react";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import {
  Captions,
  ChevronRight,
  FileJson,
  FileText,
  Music,
  Video,
} from "lucide-react-native";

import TagPill from "@/components/bookmarks/TagPill";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { attachmentPreviewViewId } from "@/lib/linkViews";
import { useColorScheme } from "@/lib/useColorScheme";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import {
  ATTACHMENT_PREVIEW_LABEL_KEYS,
  getAttachmentPreviewAssets,
} from "@karakeep/shared/utils/attachmentPreviews";
import type { AttachmentPreviewKind } from "@karakeep/shared/utils/attachmentPreviews";

import type { BookmarkLinkType } from "./BookmarkLinkTypeSelector";

function SectionCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <Text variant="footnote" color="tertiary" className="px-4 uppercase">
        {title}
      </Text>
      <View
        className="overflow-hidden rounded-xl bg-card"
        style={{ borderCurve: "continuous" }}
      >
        {children}
      </View>
    </View>
  );
}

function AttachmentIcon({
  kind,
  color,
}: {
  kind: AttachmentPreviewKind;
  color: string;
}) {
  if (kind === "audio") {
    return <Music size={20} color={color} />;
  }
  if (kind === "json") {
    return <FileJson size={20} color={color} />;
  }
  if (kind === "srt" || kind === "ass") {
    return <Captions size={20} color={color} />;
  }
  return <FileText size={20} color={color} />;
}

/**
 * Adds the PC overview's key metadata and entry points below the title card:
 * video, AI summary, note, tags, previewable attachments, and a details link.
 */
export default function BookmarkOverviewExtras({
  bookmark,
  onChangePreviewType,
}: {
  bookmark: ZBookmark;
  onChangePreviewType: (type: BookmarkLinkType) => void;
}) {
  const router = useRouter();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();

  if (bookmark.content.type !== BookmarkTypes.LINK) {
    return null;
  }

  const link = bookmark.content;
  const videoAsset = bookmark.assets.find(
    (asset) => asset.assetType === "video",
  );
  const hasVideo = Boolean(link.videoAssetId || videoAsset);
  const attachments = getAttachmentPreviewAssets(bookmark.assets);

  return (
    <View className="gap-4">
      {hasVideo ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => onChangePreviewType("video")}
          className="flex-row items-center gap-3 rounded-xl bg-card px-4 py-3 active:opacity-70"
          style={{ borderCurve: "continuous" }}
        >
          <View className="h-10 w-10 items-center justify-center rounded-full bg-primary/10">
            <Video size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <Text>{t("bookmarks.play_video")}</Text>
            {videoAsset?.fileName ? (
              <Text variant="footnote" color="tertiary" numberOfLines={1}>
                {videoAsset.fileName}
              </Text>
            ) : null}
          </View>
          <ChevronRight size={18} color={colors.grey} />
        </Pressable>
      ) : null}

      {bookmark.summary ? (
        <SectionCard title={t("bookmarks.ai_summary")}>
          <Text variant="subhead" selectable className="p-4">
            {bookmark.summary}
          </Text>
        </SectionCard>
      ) : null}

      {bookmark.note ? (
        <SectionCard title={t("bookmarks.notes_section")}>
          <Text variant="subhead" selectable className="p-4">
            {bookmark.note}
          </Text>
        </SectionCard>
      ) : null}

      {bookmark.tags.length > 0 ? (
        <SectionCard title={tShared("common.tags")}>
          <View className="flex-row flex-wrap gap-2 p-4">
            {bookmark.tags.map((tag) => (
              <TagPill key={tag.id} tag={tag} clickable={false} />
            ))}
          </View>
        </SectionCard>
      ) : null}

      {attachments.length > 0 ? (
        <SectionCard title={tShared("common.attachments")}>
          {attachments.map(({ asset, kind }, index) => (
            <Fragment key={asset.id}>
              {index > 0 ? <View className="ml-4 h-px bg-border" /> : null}
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  onChangePreviewType(attachmentPreviewViewId(asset.id))
                }
                className="min-h-12 flex-row items-center gap-3 px-4 py-2.5 active:bg-muted/10"
              >
                <AttachmentIcon kind={kind} color={colors.grey} />
                <View className="flex-1">
                  <Text numberOfLines={1}>
                    {asset.fileName ??
                      tShared(ATTACHMENT_PREVIEW_LABEL_KEYS[kind])}
                  </Text>
                  <Text variant="footnote" color="tertiary">
                    {tShared(ATTACHMENT_PREVIEW_LABEL_KEYS[kind])}
                  </Text>
                </View>
                <ChevronRight size={16} color={colors.grey} />
              </Pressable>
            </Fragment>
          ))}
        </SectionCard>
      ) : null}

      <Button
        variant="plain"
        onPress={() => router.push(`/dashboard/bookmarks/${bookmark.id}/info`)}
      >
        <Text className="text-primary">{t("bookmarks.view_details")}</Text>
      </Button>
    </View>
  );
}
