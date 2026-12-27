<div align="center">
    <a href="https://github.com/maoxiaomeng2021/KaraKeepX/releases">
        <img alt="KaraKeepX Release" src="https://img.shields.io/github/v/release/maoxiaomeng2021/KaraKeepX" />
    </a>
    <a href="https://github.com/karakeep-app/karakeep">
        <img alt="Based on Karakeep" src="https://img.shields.io/badge/based%20on-Karakeep-111111" />
    </a>
</div>

# <picture><source media="(prefers-color-scheme: dark)" srcset="./screenshots/logo-karakeepx-white.png" /><img alt="KaraKeepX" height="50px" src="./screenshots/logo-karakeepx.png" /></picture>

**KaraKeepX** is a customized fork of [Karakeep](https://github.com/karakeep-app/karakeep) for self-hosted bookmarking and content hoarding. It keeps Karakeep's web app, search, lists, highlights, AI tagging, and archival features, and adds a **custom parsing pipeline** that substantially improves link resolution and downstream media/content extraction.

> KaraKeepX 是基于 Karakeep 的增强分支。它在保留原有书签、搜索、标签、摘要、归档等能力的基础上，增加了自定义链接解析流水线，强化对微信视频号、公众号、Bilibili、小红书等链接的解析、媒体暂存、视频转写和 AI 内容提取能力。

## KaraKeepX enhancements

- **Custom parsing pipeline**: every saved link flows through URL normalization, provider detection, provider-specific metadata extraction, optional media staging, and LLM enrichment.
- **Enhanced link parsing**: dedicated providers for WeChat Channels (视频号), WeChat Official Accounts (公众号), Bilibili, Xiaohongshu, plus stronger HTML/OpenGraph metadata extraction, reader image URL normalization, and richer author/cover/content fields.
- **Media and transcription pipeline**: stage media through MinIO when configured, call VideoCaptioner RPC for ASR/subtitles/transcripts, bind the resulting assets back to the bookmark, and clean up staging objects after a successful run.
- **Content enrichment**: reuse RPC outputs when available, fall back through transcript → summary → original metadata, and let Karakeep's own inference generate the final title, summary, and content description.
- **Pipeline observability**: stage-level tracking with trace IDs, retry and restart recovery, paginated pipeline/task views, and online health checks for external parsing services.
- **First-class self-hosting**: Android APK and macOS client builds are published from this repository's [Releases](https://github.com/maoxiaomeng2021/KaraKeepX/releases).

## App downloads

- **Android APK**: [karakeep.apk](https://github.com/maoxiaomeng2021/KaraKeepX/releases/latest/download/karakeep.apk) — Karakeep mobile app 1.17.0, built for this fork. The APK uses Expo's development signing key; uninstall the official Google Play app before installing.
- **macOS**: [karakeep-macos.dmg](https://github.com/maoxiaomeng2021/KaraKeepX/releases/latest/download/karakeep-macos.dmg) — a lightweight native WKWebView client (Universal, macOS 13+). Configure the server URL on first launch. The app is ad-hoc signed; right-click → Open on first launch.
- **All releases**: [KaraKeepX Releases](https://github.com/maoxiaomeng2021/KaraKeepX/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/static/img/screenshots/homepage-dark.png" />
  <img alt="KaraKeepX dashboard with saved links, tags, and lists" src="./screenshots/homepage.png" />
</picture>

## Karakeep core features

Inherited from Karakeep and available in KaraKeepX:

- Bookmark links, take simple notes and store images and pdfs.
- Automatic fetching for link titles, descriptions and images.
- Sort your bookmarks into lists.
- Collaborate with others on the same list.
- Full text & semantic search of all the content stored.
- LLM-based automatic tagging and summarization. With supports for local models using ollama!
- LLM Agents (e.g. OpenClaw, Hermes) friendly with powerful [CLI](https://docs.karakeep.com/integrations/command-line), and [official skills](https://docs.karakeep.com/integrations/agentic-skills).
- Rule-based engine for customized management.
- OCR for extracting text from images.
- [Chrome plugin](https://chromewebstore.google.com/detail/karakeep/kgcjekpmcjjogibpjebkhaanilehneje), [Firefox addon](https://addons.mozilla.org/en-US/firefox/addon/karakeep/), and [Safari extension](https://apps.apple.com/gb/app/karakeep-app/id6479258022?platform=mac) for quick bookmarking.
- An [iOS app](https://apps.apple.com/us/app/karakeep-app/id6479258022), and an [Android app](https://play.google.com/store/apps/details?id=app.hoarder.hoardermobile&pcampaignid=web_share).
- Mobile offline reading.
- Auto hoarding from RSS feeds.
- REST API and multiple clients.
- Multi-language support.
- Mark and store highlights from your hoarded content.
- Full page archival (using [monolith](https://github.com/Y2Z/monolith)) to protect against link rot.
- Auto video archiving using [yt-dlp](https://github.com/yt-dlp/yt-dlp).
- Bulk actions support.
- SSO support.
- Dark mode support.
- Self-hosting first.
- Bookmark importers from Chrome, Pocket, Linkwarden, Omnivore, Tab Session Manager.
- Automatic sync with browser bookmarks via [floccus](https://floccus.org/).

## Upstream Karakeep documentation

KaraKeepX keeps Karakeep's configuration and deployment model. These upstream docs apply unless a KaraKeepX-specific note says otherwise.

- [Installation](https://docs.karakeep.com/Installation/docker)
- [Configuration](https://docs.karakeep.com/configuration)
- [Screenshots](https://docs.karakeep.com/screenshots)
- [Security Considerations](https://docs.karakeep.com/security-considerations)
- [Development](https://docs.karakeep.com/Development/setup)

## Upstream Karakeep demo

You can access the upstream Karakeep demo at [https://try.karakeep.com](https://try.karakeep.com). Login with the following creds:

email:
```
demo@karakeep.app
```
password:
```
demodemo
```

The demo is seeded with some content, but it's in read-only mode to prevent abuse.

## About the name

The name Karakeep is inspired by the Arabic word "كراكيب" (karakeeb), a colloquial term commonly used to refer to miscellaneous clutter, odds and ends, or items that may seem disorganized but often hold personal value or hidden usefulness. It evokes the image of a messy drawer or forgotten box, full of stuff you can't quite throw away—because somehow, it matters (or more likely, because you're a hoarder!).

## Stack

- [NextJS](https://nextjs.org/) for the web app. Using app router.
- [Drizzle](https://orm.drizzle.team/) for the database and its migrations.
- [Better Auth](https://www.better-auth.com) for authentication.
- [tRPC](https://trpc.io) for client->server communication.
- [Puppeteer](https://pptr.dev/) for crawling the bookmarks.
- [OpenAI](https://openai.com/) because AI is so hot right now.
- [Meilisearch](https://meilisearch.com) for the full content search.

## Why did I build it?

I browse reddit, twitter and hackernews a lot from my phone. I frequently find interesting stuff (articles, tools, etc) that I'd like to bookmark and read later when I'm in front of a laptop. Typical read-it-later apps usecase. Initially, I was using [Pocket](https://getpocket.com) for that. Then I got into self-hosting and I wanted to self-host this usecase. I used [memos](https://github.com/usememos/memos) for those quick notes and I loved it but it was lacking some features that I found important for that usecase such as link previews and automatic tagging (more on that in the next section).

I'm a systems engineer in my day job (and have been for the past 7 years). I didn't want to get too detached from the web development world. I decided to build this app as a way to keep my hand dirty with web development, and at the same time, build something that I care about and use every day.

## Alternatives

- [memos](https://github.com/usememos/memos): I love memos. I have it running on my home server and it's one of my most used self-hosted apps. It doesn't, however, archive or preview the links shared in it. It's just that I dump a lot of links there and I'd have loved if I'd be able to figure which link is that by just looking at my timeline. Also, given the variety of things I dump there, I'd have loved if it does some sort of automatic tagging for what I save there. This is exactly the usecase that I'm trying to tackle with Karakeep.
- [mymind](https://mymind.com/): Mymind is the closest alternative to this project and from where I drew a lot of inspirations. It's a commercial product though.
- [raindrop](https://raindrop.io): A polished open source bookmark manager that supports links, images and files. It's not self-hostable though.
- Bookmark managers (mostly focused on bookmarking links):
    - [Pocket](https://getpocket.com) (Dead): Pocket is what hooked me into the whole idea of read-it-later apps. I used it [a lot](https://blog.mbassem.com/2019/01/27/favorite-articles-2018/). However, I recently got into home-labbing and became obsessed with the idea of running my services in my home server. Karakeep is meant to be a self-hosting first app. Mozilla recently announced that it's shutting down pocket.
    - [Linkwarden](https://linkwarden.app/): An open-source self-hostable bookmark manager that I ran for a bit in my homelab. It's focused mostly on links and supports collaborative collections.
    - [Wallabag](https://wallabag.it): Wallabag is a well-established open source read-it-later app written in php.
    - [Shiori](https://github.com/go-shiori/shiori): Shiori is meant to be an open source pocket clone written in Go.

## Translations

Translations live in [`apps/web/lib/i18n/locales`](apps/web/lib/i18n/locales), one `translation.json` per language, with English (`en`) as the source. To fix or improve a translation, open a pull request that edits the relevant file.

## Upstream Karakeep Cloud ☁️

If you're not comfortable with self-hosting, you can use the upstream managed Karakeep cloud at [cloud.karakeep.com](https://cloud.karakeep.com). Cloud subscriptions support the development of Karakeep.

## One-click Deployment 🚀

Want to self-host without setting up a server by hand? Hostinger has a one-click Karakeep template that deploys the full stack on your own VPS. Use the code `KARAKEEP10` for 10% off annual plans. Check out the [Hostinger guide](https://docs.karakeep.com/Installation/hostinger) for a walkthrough. Hostinger shares some of its revenue with the maintainer.

[![Deploy on Hostinger](https://assets.hostinger.com/vps/deploy.svg)](https://www.hostg.xyz/aff_c?offer_id=815&aff_id=243872&url_id=6969)

## Support

KaraKeepX-specific builds are published in this repository's Releases. For upstream Karakeep, drop a ⭐️ on the [Karakeep repo](https://github.com/karakeep-app/karakeep)!

<a href="https://www.buymeacoffee.com/mbassem" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" style="height: 60px !important;width: 217px !important;" ></a>

## Upstream community channels

- Join Karakeep on [Discord](https://discord.gg/NrgeYywsFh).
- Follow Karakeep on Twitter: [@karakeep_app](https://x.com/karakeep_app).

## License

KaraKeepX is a fork of [Karakeep](https://github.com/karakeep-app/karakeep) and is licensed under [AGPL-3.0](https://github.com/karakeep-app/karakeep/blob/main/LICENSE). Karakeep is owned by [Localhost Labs Ltd](https://localhostlabs.co.uk).
