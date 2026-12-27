const APP_RELEASE_REPO = "maoxiaomeng2021/mxm-karakeep";
const APP_RELEASES_URL = `https://github.com/${APP_RELEASE_REPO}/releases`;

export const APP_RELEASES_PAGE = APP_RELEASES_URL;

export const APP_DOWNLOAD_LINKS = {
  android: `${APP_RELEASES_URL}/latest/download/karakeep.apk`,
  macos: `${APP_RELEASES_URL}/latest/download/karakeep-macos.dmg`,
} as const;
