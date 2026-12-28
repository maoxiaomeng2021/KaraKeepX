import { Platform, Pressable } from "react-native";
import * as Haptics from "expo-haptics";
import { Text } from "@/components/ui/Text";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMenuIconColors } from "@/lib/useMenuIconColors";
import { MenuView } from "@react-native-menu/menu";
import { ChevronDown } from "lucide-react-native";

import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import {
  ATTACHMENT_PREVIEW_LABEL_KEYS,
  getAttachmentPreviewAssets,
  getAttachmentPreviewKind,
} from "@karakeep/shared/utils/attachmentPreviews";
import {
  attachmentPreviewViewId,
  getAvailableLinkViewTypes,
  parseAttachmentPreviewViewId,
} from "@/lib/linkViews";
import type { BookmarkLinkViewType } from "@/lib/linkViews";

export type BookmarkLinkType = BookmarkLinkViewType;

const FIXED_VIEW_ACTIONS = [
  { id: "overview", iosImage: "text.below.photo" },
  { id: "reader", iosImage: "doc.text" },
  { id: "browser", iosImage: "safari" },
  { id: "screenshot", iosImage: "camera" },
  { id: "archive", iosImage: "tray.full" },
  { id: "pdf", iosImage: "doc" },
  { id: "video", iosImage: "play.rectangle" },
] as const;

interface BookmarkLinkTypeSelectorProps {
  type: BookmarkLinkType;
  onChange: (type: BookmarkLinkType) => void;
  bookmark: ZBookmark;
}

export default function BookmarkLinkTypeSelector({
  type,
  onChange,
  bookmark,
}: BookmarkLinkTypeSelectorProps) {
  const availableTypes = getAvailableLinkViewTypes(bookmark);
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { menuIconColor } = useMenuIconColors();
  const { colors } = useColorScheme();

  const attachmentLabel = (assetId: string, compact = false) => {
    const asset = bookmark.assets.find((candidate) => candidate.id === assetId);
    if (!asset) {
      return t("bookmarks.view_attachment");
    }
    const kind = getAttachmentPreviewKind(asset);
    const kindLabel = kind
      ? tShared(ATTACHMENT_PREVIEW_LABEL_KEYS[kind])
      : t("bookmarks.view_attachment");
    return !compact && asset.fileName
      ? `${kindLabel} · ${asset.fileName}`
      : kindLabel;
  };

  const labelFor = (view: BookmarkLinkType, compact = false): string => {
    const attachmentId = parseAttachmentPreviewViewId(view);
    if (attachmentId) {
      return attachmentLabel(attachmentId, compact);
    }
    switch (view) {
      case "overview":
        return t("bookmarks.view_overview");
      case "browser":
        return t("bookmarks.view_browser");
      case "reader":
        return t("bookmarks.view_reader_short");
      case "screenshot":
        return t("bookmarks.view_screenshot");
      case "archive":
        return t("bookmarks.view_archived_page");
      case "pdf":
        return t("bookmarks.view_pdf");
      case "video":
        return t("bookmarks.view_video");
      default:
        return t("bookmarks.view_attachment");
    }
  };

  const availableViewActions = [
    ...FIXED_VIEW_ACTIONS.filter((action) =>
      availableTypes.includes(action.id),
    ).map((action) => ({
      id: action.id,
      title: labelFor(action.id),
      state: type === action.id ? ("on" as const) : undefined,
      image: Platform.select({ ios: action.iosImage }),
      imageColor: Platform.select({ ios: menuIconColor }),
    })),
    ...getAttachmentPreviewAssets(bookmark.assets)
      .map(({ asset, kind }) => ({
        id: attachmentPreviewViewId(asset.id),
        title: attachmentLabel(asset.id),
        state:
          type === attachmentPreviewViewId(asset.id)
            ? ("on" as const)
            : undefined,
        image: Platform.select({
          ios: kind === "audio" ? "waveform" : "doc.text",
        }),
        imageColor: Platform.select({ ios: menuIconColor }),
      }))
      .filter((action) => availableTypes.includes(action.id)),
  ];

  return (
    <MenuView
      onPressAction={({ nativeEvent }) => {
        Haptics.selectionAsync();
        onChange(nativeEvent.event as BookmarkLinkType);
      }}
      actions={availableViewActions}
      shouldOpenOnLongPress={false}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("bookmarks.view_selector_label", {
          view: labelFor(type, true),
        })}
        className="flex-row items-center gap-0.5"
        hitSlop={8}
        onPress={() => void Haptics.selectionAsync()}
      >
        <Text variant="subhead" className="font-medium" numberOfLines={1}>
          {labelFor(type, true)}
        </Text>
        <ChevronDown size={16} color={colors.grey} strokeWidth={2.4} />
      </Pressable>
    </MenuView>
  );
}
