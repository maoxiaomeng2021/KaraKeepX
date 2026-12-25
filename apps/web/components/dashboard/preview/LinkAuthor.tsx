"use client";

import { useState } from "react";
import Image from "next/image";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

/**
 * Byline shared by link overviews. Provider-backed links also carry an author
 * image URL, which is shown next to the existing author text when it loads.
 */
export default function LinkAuthor({
  name,
  imageUrl,
  className,
}: {
  name: string;
  imageUrl?: string | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 align-middle",
        className,
      )}
    >
      {imageUrl && !imageFailed ? (
        <Image
          src={imageUrl}
          alt=""
          width={16}
          height={16}
          unoptimized
          className="size-4 shrink-0 rounded-full object-cover ring-1 ring-border"
          onError={() => setImageFailed(true)}
        />
      ) : null}
      <span className="truncate">
        {t("preview.by_author", { author: name })}
      </span>
    </span>
  );
}
