# OwnTube

Self-hosted, privacy-first YouTube frontend. No Google APIs, no tracking, no telemetry. Video metadata and streams come from OwnTube's own **YouTube gateway** (`apps/gateway`, the only process that talks to YouTube), and a small content-based recommender runs on top of your own watch history (stored locally in SQLite).

It's a solo side-project. Code is meant to stay maintainable by one person, so the stack is intentionally small and boring: Next.js 15 + TypeScript + tRPC + Drizzle + SQLite for the app, Node + Hono + youtubei.js for the gateway.

![OwnTube — the customizable modular home, with color-coded blocks and per-block tag filters](docs/screenshots/home.png)

## This fork

[sawlemon/owntube](https://github.com/sawlemon/owntube), branch `homelab`: upstream [mdbraber/owntube](https://github.com/mdbraber/owntube) plus the changes below, run on a self-hosted homelab. The `images` workflow builds the web and gateway images on every push to `homelab` and publishes them to GHCR (`ghcr.io/sawlemon/owntube-web`, `ghcr.io/sawlemon/owntube-gateway`), tagged with the commit SHA.

**Home and Recommended**
- **Continue watching** home block: videos left part-way (5–90% watched, the TV row's rule), newest first; opening one resumes where it stopped. Add it from *Edit → Add block*.
- **Rewatches (opt-in)**: *Algorithm → Include videos I've already watched* mixes videos finished before back into Recommended. With **Favourites on Home** (on by default) they are only videos already come back to (two or more sittings), each when it is due by its own rhythm (its median gap, else about two days for songs and five for the rest), with no per-channel cap, and every other watched video stays out. Turned off, the earlier mix returns: one slot in four from the channels watched most.
- **Home mode** (beside the search bar on Home and Recommended, at the top of the page on phones, and on the Algorithm page): *Auto* follows the rewatch rate of the last dozen sittings over three days, pulled towards the overall rate (21% on the owner's YouTube history) and kept between 5% and 60%, so a hyperfixation run fills Home with favourites and clicking new things brings discovery back; *Comfort* is three in four favourites, the best ones first on every visit; *Explore* is only unwatched videos. Each play records the mode and share it began in. Favourites offered again are not faded like other watched cards.
- **Play log**: every sitting with a video is kept in `play_sessions` (time and time zone, watched/played/background/paused seconds, coverage and played ranges, completion, seeks, pauses, buffering, speed, volume, captions, fullscreen, PiP and mini player, quality, where it was started from, device, OS and viewport). The Takeout import adds each listed watch, rewatches included, and importing again adds nothing. *Algorithm → Play log* downloads it all as CSV or JSON, with which play of its video each sitting was.
- New Recommended picks on every visit to Home, on pull-to-refresh, and on returning to Home (the router cache used to hand back the same shelf for three minutes).
- Recommended reloads keep strong picks, bring unseen ones first, and fetch new candidates once most have been seen; topic fill no longer stalls on blocked videos.
- A dislike removes only that video, not its topic.

**Watch page and player**
- Channel and actions on one line, as on YouTube: 40px pills with 24px icons, the like count beside the like icon, Watched / Save / Queue icon-only below 2xl.
- Controls and cursor fade while the mouse rests over the video (they stay up over the controls); a plain arrow cursor over the video.
- The settings popover closes on a click outside it.
- YouTube keyboard keys (T theater, C captions, Shift+. / Shift+, speed, 0–9, Home/End, frame step) and Option+arrow chapter jumps, with chapters from YouTube's own list.
- Playback: 1080p stays eligible in DASH, the most efficient codec at the chosen resolution (Best mode included), native audio at every speed, no silent video after switching tabs, and mute intent preserved on tab return.
- Like/dislike on the action row; comments collapsed on phones.
- **Up next** autoplays the first visible related video after the current one ends; it does not replace the watch queue.
- Clicking a video starts it at your saved volume when the browser allows it. If the policy refuses sound, the video waits paused at that volume; press Play and it starts with sound, no separate unmute needed. Shorts still start muted so the feed can scroll. Video menus open above nearby cards without being clipped.
- **SponsorBlock** has per-category actions and coloured timeline markers; a skip is retried if the player does not land at the target time.
- Cold watch pages no longer wait for optional metadata before loading the video. Transient YouTube player bot checks are retried with a fresh session.

**Shell**
- Laid out as YouTube's at each width: the topbar spans the window; the full guide sits inline from 1313px (the menu folds it to a 72px rail of the bottom-bar destinations), the rail and an overlay drawer from 792px, the drawer alone below that; the watch page has neither and opens the drawer. The bottom tab bar is for phones only (below 640px), so iPad portrait gets the tablet layout.
- The guide remembers being folded (the `ot-sidebar` cookie, read on the server so the first render already has it).
- Phones: search is an icon that opens a full-width field; the watch player stays pinned at the top while the page scrolls.
- Search results are rows, the thumbnail beside the title, from 640px; watch page spacing and title size as on YouTube.

**Algorithm and import**
- **Your watching** charts the full play log by date range, with tabs for viewing patterns, depth and timing. An optional AI-written summary and per-tab notes use aggregate statistics and top titles.
- Keyword editor topic suggestions from watch history (YouTube tags, optionally distilled by an LLM through an OpenAI-compatible endpoint: `OWNTUBE_LLM_BASE_URL`, `OWNTUBE_LLM_MODEL`, `OWNTUBE_LLM_API_KEY`; only aggregated counts are sent), with channel credits and learned filler words dropped.
- **Google Takeout onboarding** follows Quick setup, with a step-by-step export guide also available at `/import` from Settings. Drop in the export ZIP or loose files; the browser extracts only watch-history and subscription records for import. The importer keeps video titles and channel names, records repeat watches and avoids duplicates on re-import. Progress reports count only records the server saved.
- Large mutations are sent without `keepalive` (which caps request bodies at 64 KB).

## Features

- **Customizable modular home** — reorderable blocks (subscriptions, recommended, explore, history, queue, saved, playlists) with per-block layout, size, tag filters, and color-coded headers
- Search, watch, history, like / dislike / save
- Personal recommendation feed (TF-IDF + MMR diversification, no collaborative filtering) with a local **Algorithm** dashboard, keyword refinement, and an option to keep already-subscribed channels out of recommendations
- Live page (YouTube's live streams), channel pages, subscriptions with merged feed and tri-state tag filters
- **Subscriptions tabs** — *Everything* (merged uploads), *By tag* (a lazily loaded row per channel tag) and *Channels*, with one tag filter and a "hide watched" toggle shared across tabs
- **Podcast feeds** — playlists, queue, saved, subscriptions, every subscribed channel and every channel tag are published as audio and video podcast RSS (with chapters) to a small public [feeds server](feeds/README.md), at an unguessable per-user secret address; *Copy RSS URL* on those pages and in their ⋯ menus
- **WebSub push** — new uploads from subscribed channels arrive via YouTube's hub within about a minute instead of on the next poll, and changed feeds are announced to podcast apps through OwnTube's own WebSub hub
- **API tokens** — revocable, scoped `ot_…` tokens for services that act on your behalf (e.g. syncing playback with a podcast app), created and revoked under Settings
- **One playback path** — the gateway serves signed DASH and HLS manifests for every video (VOD, live and DVR), up to 4K and with every dubbed audio track; it picks the transport itself (byte ranges, or SABR when YouTube refuses those) so the players don't have to
- **Captions everywhere** — a per-account default subtitle language, captions in Picture-in-Picture and native fullscreen, and caption tracks in the HLS stream for native players
- Auth.js (credentials + bcrypt), multi-user accounts
- Theme switcher, JSON export/import
- PiP and keyboard shortcuts in the player (Vidstack)
- **Android TV / Fire TV app** ([`apps/tv`](apps/tv/README.md)) — lean-back client with device pairing, profiles, the web home's rows and a D-pad player; *Play on TV* on the watch page sends a video to a paired TV
- Local playlists, dashboard stats, YouTube Takeout history import
- PWA (manifest + service worker)
- Docker Compose with healthcheck and restart policy

## Screenshots

|                                                                    |                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| **Recommended** — personalized "For You" feed                      | **Subscriptions** — merged uploads with tri-state tag filters      |
| [![Recommended feed](docs/screenshots/recommended.png)](docs/screenshots/recommended.png) | [![Subscriptions](docs/screenshots/subscriptions.png)](docs/screenshots/subscriptions.png) |
| **Algorithm** — local recommender insights & settings              | **Watch** — Vidstack player                                        |
| [![Algorithm dashboard](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png) | [![Watch page](docs/screenshots/watch.png)](docs/screenshots/watch.png) |
| **Explore** — regional trending                                    |                                                                    |
| [![Explore / trending](docs/screenshots/trending.png)](docs/screenshots/trending.png) |                                                                    |

## Requirements

- Node.js 24+
- [corepack](https://nodejs.org/api/corepack.html) (ships with Node) for pnpm
- An IPv4 address YouTube doesn't block (the gateway reaches YouTube itself; whole IPv6 /64s get flagged faster)

This is a pnpm workspace: the web app lives in `apps/web/`, the YouTube gateway in `apps/gateway/`
(with `packages/youtube`, `packages/playback` and `packages/contracts`), the Android TV / Fire TV client in
`apps/tv/`, and a thin native iOS shell in [`apps/ios/`](apps/ios/README.md) — a WKWebView wrapper
that restores Picture-in-Picture and background audio, which iOS denies to the installed PWA.
Self-hosting needs `apps/web/` and `apps/gateway/`; the Docker images never contain TV or iOS code. The
root scripts below delegate to the web app via `pnpm --filter web`.

## Quick start

```bash
cp apps/web/.env.example apps/web/.env
corepack enable && corepack prepare pnpm@9.15.9 --activate
pnpm install
pnpm run db:migrate
pnpm dev:gateway   # in a second terminal: the gateway on :8080 (reads apps/web/.env too)
pnpm dev
```

Open <http://localhost:3000>. Register an account on `/register` and you're in.

## Docker

```bash
printf 'AUTH_SECRET=%s\nGATEWAY_SIGNING_KEY=%s\n' "$(openssl rand -base64 48)" "$(openssl rand -base64 48)" > .env
docker compose up -d --build
```

Compose runs the web app and the gateway. The SQLite database is persisted in the named volume `owntube-data`, the gateway's caches in `owntube-gateway`. Behind a reverse proxy, route `/media/*` to the gateway (port 8080); without one the web app forwards it.

[docs/SELF-HOSTING.md](docs/SELF-HOSTING.md) covers settings, reverse proxies, backups, Unraid (`docker-compose.unraid.yml`) and upgrading from the older Invidious setup.

## Routes

| Route                   | What                                              |
| ----------------------- | ------------------------------------------------- |
| `/`                     | Customizable modular home (signed-out → `/recommended`) |
| `/recommended`          | Personalized recommendation feed (falls back to Live) |
| `/live`                 | YouTube's live streams (`/trending` redirects here) |
| `/subscriptions`        | Subscribed channels + merged latest uploads       |
| `/channel/:channelId`   | Channel profile and videos                        |
| `/search`               | Video search                                      |
| `/watch?v=:videoId`     | Player + related videos                           |
| `/history`              | Watch history (signed-in)                         |
| `/playlists`            | Local playlists                                   |
| `/queue`, `/saved`      | Watch queue and saved videos                      |
| `/dashboard`            | Algorithm — recommender insights, keywords, settings |
| `/settings`             | Theme, API tokens, JSON export/import             |
| `/login`, `/register`   | Credentials auth                                  |

## Scripts

| Script              | Description                                         |
| ------------------- | --------------------------------------------------- |
| `pnpm dev`          | Next.js dev server (Turbopack)                      |
| `pnpm build`        | Production build                                    |
| `pnpm start`        | Production server                                   |
| `pnpm lint`         | Biome check                                         |
| `pnpm format`       | Biome format (write)                                |
| `pnpm typecheck`    | `tsc --noEmit`                                      |
| `pnpm db:migrate`   | Apply SQLite migrations                             |
| `pnpm db:generate`  | Regenerate migrations from the Drizzle schema       |
| `pnpm db:studio`    | Drizzle Studio                                      |
| `pnpm test`         | Vitest unit tests                                   |
| `pnpm test:watch`   | Vitest in watch mode                                |
| `pnpm test:e2e`     | Playwright (`e2e/`); first run: `pnpm exec playwright install` |

## Environment

All variables are documented in [apps/web/.env.example](apps/web/.env.example). The most important ones:

- `DATABASE_PATH` — SQLite file (default `./data/owntube.db`)
- `GATEWAY_URL` — the gateway's internal address (default `http://localhost:8080`)
- `GATEWAY_SIGNING_KEY` — shared by the web app and the gateway (API key and playback URL signatures)
- `GATEWAY_EGRESS_FAMILY` — on the gateway: `ipv4` (recommended), `ipv6` or `auto`
- `AUTH_SECRET` — Auth.js JWT secret (a production server refuses to start without a real one)
- `LOG_LEVEL` — `debug` / `info` / `warn` / `error`

## Project layout

```
apps/
  web/                 Next.js app (users, feeds, recommendations, the player)
    src/server/catalog/    YouTube's catalogue, read from the gateway
    src/server/recommendation/  Reco engine: signals, TF-IDF, scoring, MMR
    src/server/db/         Drizzle schema + SQL migrations
  gateway/             Hono service: catalogue API (/api/*) and media (/media/*)
  tv/, ios/            Android TV / tvOS and iOS clients
packages/
  youtube/             InnerTube clients, sessions, SABR, catalogue parsing
  playback/            Track model, DASH/HLS writers, MP4/WebM indexes
  contracts/           The shared domain model, gateway client, URL signing
feeds/                 Public podcast feeds server + WebSub hub (see feeds/README.md)
docs/                  Plans and design notes (MONOREPO-PLAN.md: how this came to be)
```

## Tech stack

- **Framework**: Next.js 15 (App Router only)
- **Language**: TypeScript (strict)
- **UI**: Tailwind v4 + shadcn/ui (Radix), Vidstack player
- **State**: Zustand
- **API**: tRPC v11 + TanStack Query
- **DB**: SQLite via `better-sqlite3` + Drizzle ORM
- **Auth**: Auth.js v5 (Credentials + bcrypt)
- **Validation**: Zod
- **Tests**: Vitest + Playwright
- **Lint/format**: Biome
- **Package manager**: pnpm

## Contributing

PRs and issues are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening one. For security-sensitive reports, see [SECURITY.md](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).

OwnTube started as a fork of [JasonBeucher/owntube](https://github.com/JasonBeucher/owntube) (MIT, © 2026 spookiss); that copyright notice is kept in [LICENSE](LICENSE) alongside the one for the work since.
