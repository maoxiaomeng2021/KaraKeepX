import { useCallback, useState } from "react";
import { ActivityIndicator, Linking, Platform, View } from "react-native";
import Constants from "expo-constants";
import { useQuery } from "@tanstack/react-query";
import {
  SettingsGroup,
  SettingsScreen,
  SettingsSeparator,
  SettingsValueRow,
} from "@/components/settings/settings-list";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import {
  APP_UPDATE_RELEASES_PAGE,
  fetchLatestAppUpdate,
} from "@/lib/appUpdate";
import type { AppUpdateInfo } from "@/lib/appUpdate";
import { formatBuiltAt, parseAppBuildInfo } from "@/lib/buildInfo";
import {
  canInstallUpdateInApp,
  downloadAndInstallUpdate,
} from "@/lib/appUpdateInstaller";
import { useTranslation } from "@/lib/i18n/hooks";

function formatSize(bytes: number | null): string | null {
  if (!bytes || bytes <= 0) {
    return null;
  }
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes.toFixed(megabytes >= 100 ? 0 : 1)} MB`;
}

export default function AppUpdateScreen() {
  const { t } = useTranslation();
  const buildInfo = parseAppBuildInfo(Constants.expoConfig);
  const currentVersion = buildInfo.version;
  const builtAtLabel = formatBuiltAt(buildInfo.builtAt);
  const [isInstalling, setIsInstalling] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [installError, setInstallError] = useState(false);
  const [installerOpened, setInstallerOpened] = useState(false);

  const {
    data: result,
    error: checkError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["app-update", currentVersion, buildInfo.builtAt],
    queryFn: () => fetchLatestAppUpdate(currentVersion, buildInfo.builtAt),
    retry: false,
    staleTime: 0,
  });

  const update: AppUpdateInfo | null =
    result?.status === "update_available" ? result.update : null;
  const isSameVersion = update
    ? update.latestVersion === update.currentVersion
    : false;
  const downloadSize = update ? formatSize(update.downloadSize) : null;
  const canInstall = canInstallUpdateInApp();

  const handleInstall = useCallback(async () => {
    if (!update || isInstalling) {
      return;
    }
    setIsInstalling(true);
    setInstallError(false);
    setInstallerOpened(false);
    setProgress(Platform.OS === "android" ? 0 : null);
    try {
      const outcome = await downloadAndInstallUpdate(update, (fraction) =>
        setProgress(Math.round(fraction * 100)),
      );
      setInstallerOpened(outcome === "installer_opened");
    } catch {
      setInstallError(true);
    } finally {
      setIsInstalling(false);
      setProgress(null);
    }
  }, [isInstalling, update]);

  const openReleasePage = useCallback(() => {
    void Linking.openURL(APP_UPDATE_RELEASES_PAGE);
  }, []);

  const installLabel = isInstalling
    ? progress !== null && progress > 0
      ? t("app_update.downloading", { percent: progress })
      : t("app_update.downloading_starting")
    : canInstall
      ? t("app_update.update_now")
      : t("app_update.open_release_page");

  return (
    <SettingsScreen>
      <SettingsGroup>
        <SettingsValueRow
          label={t("app_update.current_version")}
          value={
            buildInfo.versionCode
              ? `v${currentVersion} (${buildInfo.versionCode})`
              : `v${currentVersion}`
          }
        />
        <SettingsSeparator />
        <SettingsValueRow
          label={t("app_update.build_version")}
          value={buildInfo.commitShortSha ?? t("settings.unknown_version")}
        />
        {builtAtLabel ? (
          <>
            <SettingsSeparator />
            <SettingsValueRow
              label={t("app_update.built_at")}
              value={builtAtLabel}
            />
          </>
        ) : null}
        {buildInfo.releaseTag ? (
          <>
            <SettingsSeparator />
            <SettingsValueRow
              label={t("app_update.release_tag")}
              value={buildInfo.releaseTag}
            />
          </>
        ) : null}
        {buildInfo.buildNumber ? (
          <>
            <SettingsSeparator />
            <SettingsValueRow
              label={t("app_update.build_number")}
              value={`#${buildInfo.buildNumber}`}
            />
          </>
        ) : null}
        {result?.status === "up_to_date" && result.latestVersion ? (
          <>
            <SettingsSeparator />
            <SettingsValueRow
              label={t("app_update.latest_version")}
              value={`v${result.latestVersion}`}
            />
          </>
        ) : null}
        {update ? (
          <>
            <SettingsSeparator />
            <SettingsValueRow
              label={t("app_update.latest_version")}
              value={`v${update.latestVersion}`}
            />
          </>
        ) : null}
      </SettingsGroup>

      <SettingsGroup>
        <View className="gap-3 p-4">
          {isFetching && !result ? (
            <View className="items-center gap-2 py-4">
              <ActivityIndicator />
              <Text color="tertiary">{t("app_update.checking")}</Text>
            </View>
          ) : null}

          {checkError ? (
            <>
              <Text className="text-destructive">
                {t("app_update.check_failed")}
              </Text>
              <Button
                variant="secondary"
                onPress={() => void refetch()}
                disabled={isFetching}
              >
                {isFetching ? <ActivityIndicator size="small" /> : null}
                <Text>
                  {isFetching
                    ? t("app_update.checking")
                    : t("app_update.check_again")}
                </Text>
              </Button>
            </>
          ) : null}

          {result?.status === "up_to_date" ? (
            <>
              <Text variant="heading">{t("app_update.up_to_date_title")}</Text>
              <Text color="tertiary">
                {t("app_update.up_to_date_description", {
                  version: result.latestVersion ?? currentVersion,
                })}
              </Text>
              <Button
                variant="secondary"
                onPress={() => void refetch()}
                disabled={isFetching}
              >
                {isFetching ? <ActivityIndicator size="small" /> : null}
                <Text>
                  {isFetching
                    ? t("app_update.checking")
                    : t("app_update.check_again")}
                </Text>
              </Button>
            </>
          ) : null}

          {update ? (
            <>
              <Text variant="heading">
                {isSameVersion
                  ? t("app_update.new_build_available_title")
                  : t("app_update.update_available_title", {
                      version: update.latestVersion,
                    })}
              </Text>
              <Text color="tertiary">
                {isSameVersion
                  ? t("app_update.new_build_available_description", {
                      current: currentVersion,
                      version: update.latestVersion,
                    })
                  : t("app_update.update_available_description", {
                      current: currentVersion,
                      version: update.latestVersion,
                    })}
                {downloadSize ? ` · ${downloadSize}` : ""}
              </Text>
              {update.releaseNotes ? (
                <View className="gap-1 rounded-lg bg-muted/40 p-3">
                  <Text variant="footnote" color="tertiary">
                    {t("app_update.release_notes")}
                  </Text>
                  <Text variant="footnote">{update.releaseNotes}</Text>
                </View>
              ) : null}
              {!canInstall ? (
                <Text color="tertiary">{t("app_update.ios_hint")}</Text>
              ) : null}
              {installError ? (
                <Text className="text-destructive">
                  {t("app_update.install_failed")}
                </Text>
              ) : null}
              {installerOpened ? (
                <Text color="tertiary">{t("app_update.installer_opened")}</Text>
              ) : null}
              <Button
                variant="primary"
                onPress={() => void handleInstall()}
                disabled={isInstalling || isFetching}
              >
                {isInstalling ? (
                  <ActivityIndicator size="small" color="white" />
                ) : null}
                <Text>{installLabel}</Text>
              </Button>
              <Button
                variant="plain"
                onPress={() => void refetch()}
                disabled={isInstalling || isFetching}
              >
                <Text>{t("app_update.check_again")}</Text>
              </Button>
            </>
          ) : null}

          {isFetching && result ? (
            <Text color="tertiary">{t("app_update.checking")}</Text>
          ) : null}
        </View>
      </SettingsGroup>

      <SettingsGroup footer={t("app_update.footer")}>
        <Button variant="plain" onPress={openReleasePage}>
          <Text>{t("app_update.open_release_page")}</Text>
        </Button>
      </SettingsGroup>
    </SettingsScreen>
  );
}
