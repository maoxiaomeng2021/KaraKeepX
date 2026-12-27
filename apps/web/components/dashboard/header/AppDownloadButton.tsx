"use client";

import { Laptop, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { APP_DOWNLOAD_LINKS, APP_RELEASES_PAGE } from "@/lib/appRelease";
import { useTranslation } from "@/lib/i18n/client";

export default function AppDownloadButton() {
  const { t } = useTranslation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label={t("app_download.title")}
          title={t("app_download.title")}
        >
          <Smartphone className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuLabel>{t("app_download.title")}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <a href={APP_DOWNLOAD_LINKS.android} target="_blank" rel="noreferrer">
            <Smartphone className="size-4" />
            {t("app_download.android")}
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={APP_DOWNLOAD_LINKS.macos} target="_blank" rel="noreferrer">
            <Laptop className="size-4" />
            {t("app_download.macos")}
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={APP_RELEASES_PAGE} target="_blank" rel="noreferrer">
            {t("app_download.all_releases")}
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
