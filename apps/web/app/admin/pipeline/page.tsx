import type { Metadata } from "next";
import PipelineRuns from "@/components/admin/PipelineRuns";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await getServerTranslation();
  return {
    title: `${t("admin.pipeline_service.title")} | KaraKeepX`,
  };
}

export default function PipelinePage() {
  return <PipelineRuns />;
}
