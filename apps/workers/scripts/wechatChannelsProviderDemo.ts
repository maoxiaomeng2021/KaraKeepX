import { buildMockWechatChannelsBookmark } from "../workers/crawler/parseProviders/wechatChannels/fixtures/mockBookmark";

const bookmark = buildMockWechatChannelsBookmark();
console.log(JSON.stringify(bookmark, null, 2));
