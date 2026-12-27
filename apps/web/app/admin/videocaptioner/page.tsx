import type { Metadata } from "next";
import VideoCaptionerService from "@/components/admin/VideoCaptionerService";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await getServerTranslation();
  return {
    title: `${t("admin.video_captioner_service.title")} | KaraKeepX`,
  };
}

export default function VideoCaptionerServicePage() {
  return <VideoCaptionerService />;
}
