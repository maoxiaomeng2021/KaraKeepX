"use client";

import type { ReactNode } from "react";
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

function AppDownloadOption({
  href,
  icon,
  label,
  qrTitle,
  qrDescription,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  qrTitle: string;
  qrDescription: string;
}) {
  return (
    <HoverCard openDelay={150} closeDelay={100}>
      <HoverCardTrigger asChild>
        <DropdownMenuItem asChild>
          <a href={href} target="_blank" rel="noreferrer">
            {icon}
            {label}
          </a>
        </DropdownMenuItem>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={8}
        className="pointer-events-auto z-[60] w-64 p-3"
      >
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="rounded-lg bg-white p-2 shadow-sm ring-1 ring-black/10">
            <QRCodeSVG
              value={href}
              size={144}
              level="M"
              marginSize={2}
              fgColor="#111827"
              bgColor="#ffffff"
              title={qrTitle}
              role="img"
              aria-label={qrTitle}
            />
          </div>
          <div className="space-y-0.5">
            <p className="text-sm font-medium">{qrTitle}</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {qrDescription}
            </p>
          </div>
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}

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
        >
          <Smartphone className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuLabel>{t("app_download.title")}</DropdownMenuLabel>
        <AppDownloadOption
          href={APP_DOWNLOAD_LINKS.android}
          icon={<Smartphone className="size-4" />}
          label={t("app_download.android")}
          qrTitle={t("app_download.android_qr_title")}
          qrDescription={t("app_download.android_qr_description")}
        />
        <AppDownloadOption
          href={APP_DOWNLOAD_LINKS.macos}
          icon={<Laptop className="size-4" />}
          label={t("app_download.macos")}
          qrTitle={t("app_download.macos_qr_title")}
          qrDescription={t("app_download.macos_qr_description")}
        />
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
