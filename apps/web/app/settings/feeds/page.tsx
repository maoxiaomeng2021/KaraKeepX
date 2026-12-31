import type { Metadata } from "next";
import FeedSettings from "@/components/settings/FeedSettings";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.feeds.rss_subscriptions")} | KaraKeepX`,
  };
}

export default function FeedSettingsPage() {
  return <FeedSettings />;
}
