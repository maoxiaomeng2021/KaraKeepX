import { AppIcon } from "@/components/ui/AppIcon";
import type { BookmarkActionController } from "@/components/bookmarks/card/use-bookmark-actions";
import { useToast } from "@/components/ui/Toast";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { MenuView } from "@react-native-menu/menu";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Check, Copy, Ellipsis, ShareIcon, Star } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, View } from "react-native";

const FAVOURITE_COLOR = "#ebb434";
const HIT_SLOP = 10;
const COPIED_FEEDBACK_MS = 2000;

export default function ActionBar({
  actions,
  bookmarkId,
  compact = false,
  itemName,
}: {
  actions: BookmarkActionController;
  bookmarkId: string;
  compact?: boolean;
  /** Tells VoiceOver which bookmark each repeated control belongs to. */
  itemName?: string;
}) {
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { toast } = useToast();
  const named = (label: string) =>
    itemName
      ? t("bookmark_actions.named_label", { label, name: itemName })
      : label;
  const { colors } = useColorScheme();
  const size = compact ? 18 : 20;

  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (copiedTimer.current) {
        clearTimeout(copiedTimer.current);
      }
    };
  }, []);

  const copyBookmarkId = async () => {
    void Haptics.selectionAsync();
    try {
      await Clipboard.setStringAsync(bookmarkId);
      setCopied(true);
      if (copiedTimer.current) {
        clearTimeout(copiedTimer.current);
      }
      copiedTimer.current = setTimeout(
        () => setCopied(false),
        COPIED_FEEDBACK_MS,
      );
      toast({
        message: tShared("toasts.bookmarks.bookmark_id_copied"),
        variant: "success",
        showProgress: false,
      });
    } catch {
      toast({
        message: tShared("toasts.bookmarks.bookmark_id_copy_failed"),
        variant: "destructive",
        showProgress: false,
      });
    }
  };

  return (
    <View className={compact ? "flex-row gap-4" : "flex-row gap-5"}>
      {actions.isBusy && <ActivityIndicator size="small" />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={named(tShared("actions.copy_bookmark_id"))}
        hitSlop={HIT_SLOP}
        onPress={() => void copyBookmarkId()}
      >
        {copied ? (
          <AppIcon icon={Check} color={colors.icon} size={size} />
        ) : (
          <AppIcon icon={Copy} color={colors.icon} size={size} />
        )}
      </Pressable>
      {actions.isOwner && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            actions.isFavourited
              ? t("bookmark_actions.remove_from_favourites_label")
              : t("bookmark_actions.add_to_favourites_label")
          }
          hitSlop={HIT_SLOP}
          onPress={() => {
            void Haptics.selectionAsync();
            actions.toggleFavourite();
          }}
        >
          {actions.isFavourited ? (
            <AppIcon icon={Star} filled color={FAVOURITE_COLOR} size={size} />
          ) : (
            <AppIcon icon={Star} color={colors.icon} size={size} />
          )}
        </Pressable>
      )}

      {/* The compact row reaches Share through the menu to stay scannable. */}
      {!compact && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={named(t("bookmark_actions.share"))}
          hitSlop={HIT_SLOP}
          onPress={() => {
            void Haptics.selectionAsync();
            actions.share();
          }}
        >
          <AppIcon icon={ShareIcon} color={colors.icon} size={size} />
        </Pressable>
      )}

      {/* On iOS, pressing and holding the card opens the same menu. */}
      {Platform.OS !== "ios" && actions.menuActions.length > 0 && (
        <MenuView
          onPressAction={({ nativeEvent }) => {
            void Haptics.selectionAsync();
            actions.handleAction(nativeEvent.event);
          }}
          actions={actions.contextMenuActions}
          shouldOpenOnLongPress={false}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={named(t("bookmark_actions.more_actions_label"))}
            hitSlop={HIT_SLOP}
            onPress={() => void Haptics.selectionAsync()}
          >
            <AppIcon icon={Ellipsis} color={colors.icon} size={size} />
          </Pressable>
        </MenuView>
      )}
    </View>
  );
}
