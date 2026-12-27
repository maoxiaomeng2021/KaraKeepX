import { Linking, Platform } from "react-native";
import ReactNativeBlobUtil from "react-native-blob-util";

import { ANDROID_APK_MIME } from "./appUpdate";
import type { AppUpdateInfo } from "./appUpdate";

export type InstallUpdateOutcome = "installer_opened" | "release_page_opened";

export function canInstallUpdateInApp(): boolean {
  return Platform.OS === "android";
}

export async function downloadAndInstallUpdate(
  update: AppUpdateInfo,
  onProgress?: (fraction: number) => void,
): Promise<InstallUpdateOutcome> {
  if (Platform.OS !== "android") {
    await Linking.openURL(update.releaseUrl);
    return "release_page_opened";
  }

  const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/karakeep-${update.latestVersion}.apk`;
  try {
    if (await ReactNativeBlobUtil.fs.exists(path)) {
      await ReactNativeBlobUtil.fs.unlink(path);
    }
  } catch {
    // A stale cache file is harmless; the download below overwrites it.
  }

  const task = ReactNativeBlobUtil.config({ path }).fetch(
    "GET",
    update.downloadUrl,
  );
  task.progress({ interval: 500 }, (received, total) => {
    if (total > 0) {
      onProgress?.(Math.max(0, Math.min(1, received / total)));
    }
  });

  const response = await task;
  const status = response.info().status;
  if (status < 200 || status >= 300) {
    await ReactNativeBlobUtil.fs.unlink(response.path()).catch(() => undefined);
    throw new Error(`Update download failed: HTTP ${status}`);
  }

  onProgress?.(1);
  await ReactNativeBlobUtil.android.actionViewIntent(
    response.path(),
    ANDROID_APK_MIME,
  );
  return "installer_opened";
}
