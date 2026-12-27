"use client";

import { useState } from "react";
import { Laptop, Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { APP_DOWNLOAD_LINKS, APP_RELEASES_PAGE } from "@/lib/appRelease";
import { useTranslation } from "@/lib/i18n/client";

export default function AppDownloadButton() {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const handleMenuOpenChange = (open: boolean) => {
    setMenuOpen(open);
    if (open) {
      setQrOpen(false);
    }
  };

  return (
    <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
      <HoverCard
        open={qrOpen && !menuOpen}
        openDelay={150}
        closeDelay={100}
        onOpenChange={(open) => {
          if (!menuOpen) {
            setQrOpen(open);
          }
        }}
      >
        <HoverCardTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={t("app_download.title")}
            >
              <Smartphone className="size-5" />
            </Button>
          </DropdownMenuTrigger>
        </HoverCardTrigger>
        <HoverCardContent
          side="bottom"
          align="start"
          sideOffset={8}
          className="w-56 p-3"
        >
          <div className="flex flex-col items-center gap-2 text-center">
            <div className="rounded-lg bg-white p-2 shadow-sm ring-1 ring-black/10">
              <QRCodeSVG
                value={APP_DOWNLOAD_LINKS.android}
                size={144}
                level="M"
                marginSize={2}
                fgColor="#111827"
                bgColor="#ffffff"
                title={t("app_download.qr_title")}
                role="img"
                aria-label={t("app_download.qr_title")}
              />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium">
                {t("app_download.qr_title")}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("app_download.qr_description")}
              </p>
            </div>
          </div>
        </HoverCardContent>
      </HoverCard>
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
