import type { Metadata } from "next";
import WxmpService from "@/components/admin/WxmpService";
import { useTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();
  return {
    title: `${t("admin.wxmp_service.title")} | KaraKeepX`,
  };
}

export default function WxmpServicePage() {
  return <WxmpService />;
}
