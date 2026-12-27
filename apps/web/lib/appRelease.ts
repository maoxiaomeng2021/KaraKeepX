export const APP_RELEASE_REPO = "maoxiaomeng2021/KaraKeepX";
export const APP_REPO_URL = `https://github.com/${APP_RELEASE_REPO}`;
export const APP_BRANCH = "feat/stage3-videocaptioner";
export const APP_BRANCH_URL = `${APP_REPO_URL}/tree/${APP_BRANCH}`;
export const APP_RELEASES_PAGE = `${APP_REPO_URL}/releases`;
export const APP_HELP_URL = `${APP_REPO_URL}/blob/main/docs/help/intro.md`;
export const APP_IMPORT_HELP_URL = `${APP_REPO_URL}/blob/main/docs/help/import.md`;
export const APP_SEARCH_HELP_URL = `${APP_REPO_URL}/blob/main/docs/help/search-query-language.md`;

export const APP_DOWNLOAD_LINKS = {
  android: `${APP_RELEASES_PAGE}/latest/download/karakeep.apk`,
  macos: `${APP_RELEASES_PAGE}/latest/download/karakeep-macos.dmg`,
} as const;
