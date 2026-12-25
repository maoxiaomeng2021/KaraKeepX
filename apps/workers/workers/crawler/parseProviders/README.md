# Parse providers

Parse providers let a specific URL family bypass the generic browser crawl and
return a normalized Karakeep result directly.

## Adding a provider

1. Implement `ParseProvider` from `./types.ts`.
2. Register it in `./index.ts` with its provider id.
3. Add a rule in `./rules.ts` (or configure `PARSE_PROVIDER_RULES`) whose
   `provider` field matches the id.

The crawler checks the rule list before its content-type probe. Higher-priority
rules run first; disabled rules and rules pointing at unregistered providers are
skipped. A matched provider receives the normal `CrawlContext` (including the
run proxy and abort signal) and returns `ParseProviderResult`.

`persistParseProviderResult` in `crawlerWorker.ts` maps the normalized metadata
onto `bookmarkLinks`, `bookmarks`, and the asset store. Providers should not
import the database or write assets themselves. Small, provider-owned binary
results (currently a banner image or a mock video) can be returned via
`assets`; full video enrichment belongs to an asynchronous stage.

The result is deliberately provider-agnostic so Bilibili, Douyin, or other
providers can reuse the same routing and persistence layer.

## WeChat Channels provider

`wechatChannels` is the first built-in provider. Its default rule matches
`weixin.qq.com/sph/<id>` and the redirected preview page
`channels.weixin.qq.com/finder-preview/pages/sph?id=<id>`. The handler calls the
anonymous `finder-preview/api/feed/get_feed_info` endpoint with `shortUri` and
an empty `generalToken`; it does not need a WeChat or wxmp cookie.

For the stage-1 effect fixture, run:

```bash
pnpm --filter @karakeep/workers exec tsx scripts/wechatChannelsProviderDemo.ts
```

The fixture uses a redacted anonymous response plus a tiny playable mock MP4 and
mock cover, then builds a full `ZBookmark` validated against Karakeep's public
bookmark schema.
