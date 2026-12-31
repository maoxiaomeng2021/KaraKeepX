"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { ButtonWithTooltip } from "@/components/ui/button";
import { Check, Copy } from "lucide-react";

import { CARD_ICON_BUTTON_CLASS, CARD_META_CLASS } from "./icons";

async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  // navigator.clipboard is unavailable on plain http origins; fall back to the
  // legacy selection-based copy command so LAN deployments still work.
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) {
    throw new Error("Copy command was rejected");
  }
}

function useCopyBookmarkId(bookmarkId: string) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimer.current !== null) {
        window.clearTimeout(resetTimer.current);
      }
    };
  }, []);

  const copy = useCallback(async () => {
    try {
      await writeClipboard(bookmarkId);
      setCopied(true);
      toast.success(t("toasts.bookmarks.bookmark_id_copied"));
      if (resetTimer.current !== null) {
        window.clearTimeout(resetTimer.current);
      }
      resetTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("toasts.bookmarks.bookmark_id_copy_failed"));
    }
  }, [bookmarkId, t]);

  return { copied, copy };
}

/**
 * Shows only the trailing 8 characters of a bookmark id. The copy button
 * always writes the full id so it can be pasted into logs or support threads.
 */
export default function BookmarkIdBadge({
  bookmarkId,
  className,
}: {
  bookmarkId: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { copied, copy } = useCopyBookmarkId(bookmarkId);
  const shortId = bookmarkId.length > 8 ? bookmarkId.slice(-8) : bookmarkId;

  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-0.5 whitespace-nowrap",
        CARD_META_CLASS,
        className,
      )}
      data-bookmark-id={bookmarkId}
    >
      <span className="truncate font-mono" title={bookmarkId}>
        {shortId}
      </span>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void copy();
        }}
        aria-label={t("actions.copy_bookmark_id")}
        title={t("actions.copy_bookmark_id")}
        className="-my-1 inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 max-sm:size-8"
      >
        {copied ? (
          <Check aria-hidden className="size-3" />
        ) : (
          <Copy aria-hidden className="size-3" />
        )}
      </button>
    </span>
  );
}

/**
 * The same copy action as an icon button, for the card's action bar.
 */
export function BookmarkIdCopyButton({
  bookmarkId,
  className,
}: {
  bookmarkId: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { copied, copy } = useCopyBookmarkId(bookmarkId);
  const label = t("actions.copy_bookmark_id");

  return (
    <ButtonWithTooltip
      tooltip={label}
      delayDuration={300}
      aria-label={label}
      tabIndex={-1}
      variant="ghost"
      size="none"
      className={cn(CARD_ICON_BUTTON_CLASS, "shrink-0", className)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void copy();
      }}
    >
      {copied ? (
        <Check aria-hidden className="size-4" />
      ) : (
        <Copy aria-hidden className="size-4" />
      )}
    </ButtonWithTooltip>
  );
}
