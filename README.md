# WhatsApp Sticker Studio

Turn an animation you own or can download — MP4, WebM, animated GIF or APNG —
into a WhatsApp-ready animated WebP sticker (512×512, ≤ 500 KB, ≤ 10 s), then
hand it to WhatsApp from the browser through the OS share sheet.

> **What "send to WhatsApp" means here:** browsers cannot attach a file to a
> WhatsApp chat programmatically or install stickers into WhatsApp's sticker
> tray. The Export page gives you two honest paths: the native share sheet
> (`navigator.share({ files })`, where you pick WhatsApp and the contact), or
> download the `.webp` and attach it in WhatsApp yourself. A true sticker-pack
> install requires a native wrapper later.

## Status

| Phase | Scope | State |
| --- | --- | --- |
| 0 | Conversion pipeline (FFmpeg/libwebp), WebP validation, local storage stand-in | Done — 25/25 live checks |
| 1 | Postgres schema + Drizzle, R2 adapter, BullMQ queue, worker consumer, upload/job/sticker/local-storage API routes | Done — DB integration + API smoke verified locally; R2 and Redis/BullMQ paths unit-tested only (no credentials/server on the dev machine) |
| 2 | Cleanup (expired temp assets, abandoned jobs, orphan sweep), Redis rate limiting, feature-flagged `POST /api/extract` + isolated worker extraction adapter | Done - cleanup + DB tests pass against local PostgreSQL, cleanup CLI verified live, extraction/SSRF/limiter unit-tested + live API validation smoke. Live ssstwitter.com extraction verified against a real X link (Dec 2026); the adapter remains fragile. Live Redis/BullMQ calls still unverified locally |
| 3 | Homepage, Editor, Export (share sheet + download fallback + delete), PWA shell | Done — production build + live UI smoke (25/25 routes/assets/API checks); share sheet / delete button paths are browser-only and need a device pass |
| 4 | Deployment hardening (Vercel + worker container + R2 + managed PG (+ optional Redis), presigned direct upload for >4.5 MB) | Not started |

**Redis-free mode:** set `QUEUE_DRIVER=postgres` (see
[Local development](#local-development)). The worker then polls the
`conversions` table and rate limits are stored in the shared Postgres
`rate_limits` table, so `EXTRACTION_ENABLED=true` paste-link → extract →
convert → preview/export/delete runs with only PostgreSQL + the worker process
— locally or deployed (rate limits hold across serverless web instances). The
original Redis/BullMQ code path remains available as `QUEUE_DRIVER=redis`.

## Repository layout

```
apps/
  web/       Next.js 16 App Router (UI + JSON API routes)
  worker/    BullMQ worker process + FFmpeg conversion pipeline
  mobile/    Expo / React Native app (Android + iOS) with a local WhatsApp sticker-pack module
packages/
  shared/    Isomorphic types, Zod schemas, key rules, LocalObjectStorage
  backend/   Server-only: env config, Drizzle schema/migrations/repos, R2 adapter, BullMQ queue, delete tokens
```

Dependency direction: `shared ← backend ← {web, worker}`. The worker app owns
the FFmpeg pipeline (`apps/worker/src/pipeline.ts`); `packages/backend` never
imports it, so there is no cycle.

### Why the split

- **API routes never run FFmpeg.** `POST /api/convert` sniffs bytes, writes the
  source to private storage, inserts a `pending` row, enqueues a BullMQ job and
  returns `202`. Encoding happens only in the long-running worker container.
- **Private storage everywhere.** `conversions.original_media_url` and
  `output_media_url` store object keys, not public URLs. API responses swap
  them for short-lived signed URLs (R2 presign in production, HMAC-signed
  `/api/local-storage/...` URLs in local dev).
- **No accounts.** The conversion UUID is the read capability. Deleting also
  requires a delete token (`HMAC(secret, stickerId)`) that is returned **only**
  once from `POST /api/convert` and never from read endpoints.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/convert` | Multipart upload (`file`, optional `trimToSeconds` ≤ 10). `202 { conversion, deleteToken }` |
| `POST` | `/api/extract` | JSON `{ url }`. Feature-flagged off by default → `503 EXTRACTION_DISABLED`. Validates the link (static + DNS SSRF checks), rate-limits, enqueues extraction. `202 { conversion, deleteToken }` |
| `GET` | `/api/jobs/:id` | Poll a conversion → `{ conversion, sticker \| null }` with fresh signed URLs |
| `GET` | `/api/stickers/:id` | Sticker DTO `{ id, conversionId, url, size, width, height, durationSeconds, createdAt, expiresAt: null }` |
| `GET` | `/api/stickers/:id?download=1` | Same-origin WebP download (`Content-Disposition: attachment`) |
| `DELETE` | `/api/stickers/:id` | Requires `x-sticker-delete-token`; removes object + sticker + conversion row |
| `GET` | `/api/local-storage/...` | Dev-only signed file server for `LocalObjectStorage` (404 when `STORAGE_DRIVER=r2`) |
| `GET` | `/api/capabilities` | Public `{ extractionEnabled }` flag read directly from `EXTRACTION_ENABLED` (works even when the rest of the config is incomplete; no Redis/DB access) |

Error bodies match `{ "error": { "code": "...", "message": "...", "details"?: {...} } }`
with codes from `API_ERROR_CODES` in `packages/shared/src/media/schemas.ts`.
There is no mock extraction: with `EXTRACTION_ENABLED=false` (the default)
`POST /api/extract` always answers `503 EXTRACTION_DISABLED`.

## Web app (Phase 3)

Next.js App Router pages, styled with Tailwind v4 + shadcn/ui-style primitives
(`apps/web/src/components/ui`) in the "Soft Specimen" theme: warm ivory canvas
with soft pastel washes, a faint technical grid, ink borders with safety-orange
highlights, condensed uppercase display type (self-hosted Anton + Manrope via
`next/font/local`), mono spec labels, and ink pill buttons with an orange arrow
chip. Tokens and shared utilities (`title-poster`, `label-mono`, `bg-grid`,
`bg-checker`) live in `apps/web/src/app/globals.css`. Every page is laid out
mobile-first (320 px and up) with 44 px+ touch targets and safe-area padding.

| Route | What it does |
| --- | --- |
| `/` | Homepage: hero, composer (upload with drag & drop + max-length pills, or paste link when `/api/capabilities` says extraction is on), how-it-works, limits/privacy/honesty cards, "stickers you made here" list from localStorage |
| `/editor/[id]` | Polls `GET /api/jobs/:id` every 1.5 s: staged progress + rotating status copy, step pills, source details; then either a live animated-WebP preview with size/length stats or a friendly failure card mapped from the API error code. Retries transient poll errors instead of dropping the view |
| `/export/[id]` | Preloads metadata **and** the WebP bytes (same-origin `?download=1`), wraps them in a `File` kept in a ref so the share click stays inside the user gesture. Primary **Share to WhatsApp…** calls `navigator.share({ files })` only when `navigator.canShare({ files })` passes. Otherwise (or via the manual block) it offers **Download .webp**, **Open WhatsApp** (`wa.me` with a prepared message) and 3-tap attach instructions. Also handles delete (using the localStorage delete token) with an inline confirm |
| `/offline` | Static offline fallback served by the service worker for failed navigations |
| `/api/capabilities` | Public `{ extractionEnabled }` flag used to enable/disable the paste-link tab without initialising Redis or the DB |

Sharing rules baked into the UI copy: the share sheet is opened by the device,
the user picks WhatsApp and the contact, and the user presses send. The app
never claims it can send messages, attach files into chats, or install
stickers into WhatsApp's tray — the manual path says so explicitly.

Client-side state (`apps/web/src/lib/client/`):

- `api.ts` — typed fetch/XHR helpers (`uploadAnimation` uses XHR for real
  upload progress); maps API error envelopes to `ApiClientError`.
- `sticker-store.ts` — remembers `{ id, deleteToken, createdAt, label, size,
  durationSeconds }` in `localStorage` (`wa-sticker:owned:v1`) and exposes
  `useSyncExternalStore` adapters for the recent-stickers list and job labels.
  The delete token never comes from read endpoints; losing localStorage only
  loses the ability to delete from that browser.
- `format.ts` — byte/duration formatting and friendly copy per error code.

PWA shell: `app/manifest.ts` (standalone, theme colours, 192/512/maskable
icons), `public/sw.js` (precaches `/offline` + icons; cache-first for
`/_next/static/` and `/icons/`; network-first for navigations with the offline
fallback; **never** caches `/api/*`, signed media URLs or downloads) and
`components/pwa-register.tsx` (production only). It exists for an installable
icon + offline shell only and adds no WhatsApp capability.

### Rate limiting

`RedisRateLimiter` (`packages/backend/src/rate-limit`) runs one atomic Lua
fixed-window counter per client IP and bucket. `enforceRateLimit`
(`apps/web/src/lib/server/rate-limit.ts`) applies it to:

| Bucket | Endpoints | Default | When Redis is down |
| --- | --- | --- | --- |
| `convert` | `POST /api/convert` | 10 / 10 min | fails closed: `503 INTERNAL_ERROR` |
| `extract` | `POST /api/extract` (after static URL checks) | 5 / 10 min | fails closed: `503 INTERNAL_ERROR` |
| `read` | `GET /api/jobs/:id`, `GET /api/stickers/:id` | 240 / min | fails open (logged, at most once a minute) |

Over-limit responses are `429 RATE_LIMITED` with `Retry-After` and
`X-RateLimit-Limit/Remaining/Reset` headers. Client identity prefers Vercel's
platform-set forwarding headers, then `x-real-ip`, then the first
`x-forwarded-for` entry. All limits and windows are configurable via
`RATE_LIMIT_*` env vars.

### Cleanup and retention

`runCleanup` (`packages/backend/src/cleanup`) runs inside the worker container
every `CLEANUP_INTERVAL_MINUTES` (and immediately at start), or once via
`pnpm --filter @whatsapp-sticker/backend cleanup:once`:

1. **Database-driven expiry (batched by `CLEANUP_BATCH_SIZE`)**: rows whose
   `expires_at` passed, rows already `expired`, and in-flight rows
   (`pending`/`queued`/`processing`) with `updated_at` older than
   `ABANDONED_JOB_HOURS` are cleaned. Objects under `conversions/<id>/` are
   deleted, `assets_cleaned_at` is set, and abandoned in-flight rows become
   `expired` with their BullMQ jobs removed best-effort. Completed rows keep
   `completed` (only the temporary source/intermediate objects go); failed
   rows keep `failed` and lose their temp objects.
2. **Orphan sweep** under `conversions/` only: objects whose conversion row is
   missing, already cleaned, expired or past `expires_at` are deleted, and
   nothing is deleted if ownership cannot be verified against the database.

`stickers/` objects and sticker rows are never touched: finished stickers
persist until `DELETE /api/stickers/:id`. When a completion is discarded
because the row vanished mid-encode, the worker also removes the sticker
object it just uploaded.

### Link extraction (`/api/extract`)

- **Feature flag / kill switch:** `EXTRACTION_ENABLED` (default `false`). The
  web route checks it before anything else (503); the extraction worker
  re-checks it per job, marks the conversion `failed` with
  `EXTRACTION_DISABLED` and refuses network/storage access even for jobs that
  were queued before the flag was flipped.
- **Flow:** `POST /api/extract` → static URL checks (`INVALID_URL` /
  `UNSAFE_URL`) → rate limit → DNS resolution SSRF check → `pending` row →
  job on the `sticker-extractions` queue → 202. The worker (never the API
  route) runs the downloader adapter, stores the media under
  `conversions/<id>/source/source.<ext>`, records it and enqueues the normal
  conversion job; `GET /api/jobs/:id` shows the same status lifecycle.
- **SSRF protection:** only `http(s)`, no credentials, internal hostname
  suffixes and private/reserved IP literals blocked (IPv4 + IPv6, including
  IPv4-mapped/NAT64/6to4/Teredo rules). Every request and redirect hop is
  DNS-resolved, all answers must be public, and the connection is pinned to
  the validated address via a custom `lookup` (no DNS rebinding between check
  and connect). Redirects are manual, re-validated and capped at 5 hops;
  bodies are byte-capped (25 MiB for media, 512 KiB for downloader HTML),
  compression is disabled, and every request has a timeout.
- **Providers (`packages/backend/src/extraction/providers.ts`):**
  1. `DirectMediaProvider` — accepts links that directly serve an animated
     GIF/APNG/WebM/MP4 (classified by bytes).
  2. `SsstwitterProvider` — third-party adapter modelled on ssstwitter.com's
     server-rendered HTMX form: GET the page, read the per-page `tt`/`ts`
     tokens from `include-vals`, POST `tt, ts, source=form, id=<url>, locale=en`,
     parse media links from the result HTML and download the first usable file.
     Handles X/Twitter hosts (`x.com`, `twitter.com`, `t.co` and subdomains).
     The live result page (Dec 2026) puts the real download in an anchor's
     `href` on `ssscdn.io/ssstwitter/<tweetId>/<mediaId>?st=…&e=…` (no file
     extension, `data-directurl` empty, bytes served as
     `application/octet-stream` MP4); the parser accepts those CDN links and
     ignores marketing/navigation pages such as `/download-twitter-mp3`.
  This adapter is unofficial and fragile by nature (markup/tokens can change;
  retryable vs non-retryable failures are classified), runs only in the worker
  container, and still fails cleanly (`EXTRACTION_FAILED`/`UNSUPPORTED_FORMAT`)
  whenever the site changes again. The current markup is covered by fixture
  tests and was verified live against one real X link (an MP4 re-encoded GIF).

## Mobile app (Expo — Android & iOS)

`apps/mobile` is the Sticker Studio app for phones. It talks to the same API
(production URL baked in via `EXPO_PUBLIC_API_URL`) and adds the one thing a
browser can't do: handing WhatsApp a real sticker pack.

- **Flow:** pick a clip from the gallery / files (or share one into the app, or
  paste a link) → upload → live job screen → animated WebP preview → hand-off
  screen → library of stickers made on this phone.
- **"Add to tray" packs:** WhatsApp requires packs of 3–30 stickers that are
  all animated or all static, so each pack bundles the user's sticker with two
  animated starter stickers (`assets/stickers/starter-*.webp`) and a 96×96 tray
  icon. The pack name is derived from the clip label (`Sticker Studio - <label>`).
- **Android** registers a `ContentProvider` (`<package>.stickercontentprovider`,
  read permission `com.whatsapp.sticker.READ`) that serves pack metadata and
  sticker bytes from app storage, then launches
  `com.whatsapp.intent.action.ENABLE_STICKER_PACK` (consumer WhatsApp first,
  then WhatsApp Business). Pack-added state is read from WhatsApp's whitelist
  provider.
- **iOS** puts the pack JSON (base64 WebP stickers + tray PNG) on the
  pasteboard as `net.whatsapp.third-party.sticker-pack` and opens
  `whatsapp://stickerPack`. iOS has no whitelist query, so the app never claims
  it verified the tray there.
- **Honest limits:** nothing is sent or installed silently. WhatsApp always
  shows its own Add confirmation, and sharing a `.webp` uses the system share
  sheet so the user picks the chat and presses send. The app has no accounts;
  history and delete tokens live only on the device (SQLite-backed
  `localStorage` via `expo-sqlite/localStorage/install`). Sticker files are
  cached under the app's document directory for offline previews, sharing and
  packs.

### Project layout

```
apps/mobile/
  app.config.ts              Expo config (plugins, API URL, package IDs)
  eas.json                   EAS build profiles (preview = internal APK)
  src/app/                   expo-router routes: index, editor/[id], sticker/[id], tray/[id], library
  src/components/            Soft Specimen UI ported to React Native
  src/lib/                   API client, upload (native File.upload), history, pack rules, tray flow
  modules/whatsapp-stickers/ Local Expo module: Kotlin (Android) + Swift (iOS)
  assets/                    fonts, app icons, starter stickers, tray icon
```

### Running and checking

```bash
pnpm install
pnpm --filter @whatsapp-sticker/mobile typecheck
pnpm --filter @whatsapp-sticker/mobile lint
pnpm --filter @whatsapp-sticker/mobile test
```

### Trying it in Expo Go

For a quick look on a real phone without installing the APK, run `npx expo start`
in `apps/mobile` and scan the QR code with Expo Go (Android) or the Camera app
(iOS). The composer, upload + conversion, animated preview, share/save,
download, delete and library all work in Expo Go because they use Expo SDK
modules that Expo Go ships with.

Two things do **not** work in Expo Go, because they rely on custom native code
that only exists in the installed app: "Add to tray" sticker packs (the tray
screen says so instead of failing silently) and receiving clips/links shared
from other apps into Sticker Studio. Those need the APK / iOS build below.

The native module, share-intent receiver and sticker packs need a custom build —
Expo Go won't have them. Builds are done in the cloud with EAS:

```bash
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile preview
```

`preview` produces an installable APK for internal distribution. Run
`eas build -p ios --profile preview` on a Mac/CI with Apple credentials for iOS.
Expo web (`expo export --platform web`) exists only as a browser preview for
layout checks; tray packs are disabled there and the UI says so.

## Data model (PostgreSQL)

`conversions` keeps the contract columns `id, source_url, source_platform,
status, original_media_url, output_media_url, original_size, output_size,
duration, created_at, expires_at`, plus operational columns `source_format,
error_code, error_message, updated_at, completed_at, assets_cleaned_at,
trim_to_seconds` (the last one lets the Postgres queue driver rebuild the
conversion job from the row alone).

- `expires_at` = when temporary assets (source, intermediates) expire — default
  `created_at + 24h`, configurable via `TEMPORARY_ASSET_HOURS`. After that the
  source URL is withheld from API responses and the cleanup job may delete it.
- `status` ∈ `pending | queued | processing | completed | failed | expired`.

`rate_limits` holds the Redis-free rate-limiter counters (`key, count,
reset_at`), one row per bucket + client identifier.

`stickers` holds finished stickers (`id, conversion_id, object_key, size_bytes,
width, height, duration_seconds, frame_count, has_alpha, created_at`). A row
exists only while the object exists; stickers have no expiry and persist until
`DELETE /api/stickers/:id`.

Migrations live in `packages/backend/drizzle` (generated by `drizzle-kit`).

## Conversion pipeline (Phase 0)

Per job, `convertToSticker` (`apps/worker/src/pipeline.ts`):

1. Validates the payload at runtime (`conversionJobSchema`) and that the source
   key belongs to the conversion.
2. Loads the source object (≤ 25 MiB), classifies it from leading bytes
   (`detectSourceFormat`) and checks it matches the declared format.
3. Writes a scratch copy and probes it with FFprobe (`-count_packets`,
   `-protocol_whitelist file`); rejects static sources, non-video files,
   sources > 180 s and codecs outside the accepted list per container.
4. Encodes with FFmpeg: `fps` cap if needed → `scale` (fill 512) → `crop`
   512×512 → `format=yuva420p|yuv420p` → `libwebp_anim -lossless 0 -quality Q
   -compression_level C -loop 0`. WebM alpha requires forcing the external
   decoders (`-c:v libvpx-vp9` / `-c:v libvpx`) before `-i`; native decoders
   drop alpha. Only the selected video stream is mapped (`-an -sn -dn`).
5. Verifies each candidate with a strict in-repo RIFF/WEBP parser (the bundled
   FFmpeg cannot decode animated WebP): 512×512, ≤ 500 KB, VP8X animation flag,
   `ANIM`, ≥ 2 `ANMF` frames, duration ≤ 10 s (+50 ms ms-rounding tolerance),
   and alpha (`VP8X` alpha flag **and** an `ALPH` sub-chunk) when the source
   carries an unambiguous alpha signal.
6. Uploads the first valid candidate under `stickers/<stickerId>/sticker.webp`
   (default `stickerId = conversionId`, so retries are idempotent) and returns;
   exhausted ladder → `STICKER_TOO_LARGE`, never an oversized file.

### Calibration notes (measured on the dev machine, FFmpeg 6.1.1)

- `-compression_level 6` (libwebp method 6) is pathologically slow with
  `libwebp_anim` (>40 s for 2 s of video vs ~7 s at method 4, ~2–3 s at method
  2). The ladder uses method 2 for quality rungs, 3–4 for squeeze rungs.
- After an oversized attempt the worker measures the candidate's real frame
  rate and predicts sizes for later rungs (`quality^0.5`, `fps^0.75`, ~7% per
  compression level) to skip rungs that cannot fit. The 14 s 720p stress clip
  goes `q75 → q9/c3/fps12` in two attempts (~15 s) and lands at 485,662 bytes.
- Alpha detection: WebM `alpha_mode=1` and alpha pixel formats on video streams
  require alpha in the output. GIF/APNG **always** decode to BGRA/RGBA even when
  fully opaque, and libwebp drops alpha when no pixel is transparent, so alpha
  is encoded for them but not structurally required. Phase 0 asserts that a
  real transparent GIF and transparent APNG/WebM fixtures keep alpha.
- FFmpeg's GIF encoder does not produce canvas transparency directly; the
  validation fixture is built via `palettegen=reserve_transparent=1` +
  `paletteuse=alpha_threshold=128`.

## Local development

Prerequisites: Node ≥ 22, pnpm 10.28.2, PostgreSQL. FFmpeg/FFprobe are bundled
through `ffmpeg-static` / `ffprobe-static`. Redis is optional (see below).

The repository-root `.env` (or `.env.local`, gitignored) configures **every**
process in local development: `apps/web` reads it in `next.config.ts`, and the
worker, `db:migrate`, `cleanup:once`, `seed:local` and `extract:local` load it
through `loadRepoEnv` (`packages/backend/src/env.ts`). Variables already set in
the shell (or in `apps/web/.env*`) always win over the root files.

### Quick start — no Redis, no BullMQ

`QUEUE_DRIVER=postgres` replaces BullMQ with the `conversions` table itself:
API routes only insert/update rows, the worker claims queued rows with
`FOR UPDATE SKIP LOCKED`, and rate limits live in the Postgres `rate_limits`
table (one atomic upsert per request, shared by every web instance and kept
across cold starts). No Redis service is needed, locally or in production.

```bash
pnpm install
pnpm local:db:start             # repo-local PostgreSQL cluster on 127.0.0.1:55432 (data in .data/pg, trust auth, no password needed)
pnpm db:migrate                 # apply packages/backend/drizzle migrations
```

Create a root `.env` (see `.env.example`; `.env` is gitignored):

```dotenv
QUEUE_DRIVER=postgres
DATABASE_URL=postgres://postgres@127.0.0.1:55432/whatsapp_sticker
DATABASE_SSL=false
STORAGE_DRIVER=local
STORAGE_SIGNING_SECRET=<at least 32 random chars>
STICKER_DELETE_SECRET=<at least 32 random chars>
EXTRACTION_ENABLED=true
```

Then run both processes (two terminals, or background them and read
`.data/logs/*.log`):

```bash
pnpm dev                        # Next.js web app on http://localhost:3000
pnpm dev:worker                 # conversion + extraction pollers + cleanup scheduler
```

Open `http://localhost:3000` — the **Paste link** tab is enabled when
`EXTRACTION_ENABLED=true` (check `GET /api/capabilities`). Direct media links
(GIF/APNG/WebM/MP4 URLs) go through the built-in direct provider; X/Twitter
links use the unofficial `ssstwitter.com` adapter, which works for the current
site markup (verified live on a real X link) but is fragile and breaks whenever
ssstwitter changes its page. Restart `pnpm dev` after changing `.env`:
Next reads it at startup. `local:db:start` uses the installed PostgreSQL
binaries (`PG_BIN` overrides the location); `pnpm local:db:stop` stops the
cluster.

### Queue drivers: `postgres` (no Redis) vs `redis` (BullMQ)

Both drivers are complete; pick one with `QUEUE_DRIVER` and set the same value
on the web app and the worker.

```bash
# Redis-free: QUEUE_DRIVER=postgres (no REDIS_URL needed)
# BullMQ:      QUEUE_DRIVER=redis, REDIS_URL=redis://127.0.0.1:6379
pnpm db:migrate
pnpm dev
pnpm dev:worker
```

| `QUEUE_DRIVER` | Job transport | Rate limiting | Needs |
| --- | --- | --- | --- |
| `postgres` | Worker polls the `conversions` table every ~400 ms (`FOR UPDATE SKIP LOCKED`); retries are immediate and attempt counters are in worker memory | Postgres fixed-window counters in `rate_limits` (shared by every web instance; expired rows pruned opportunistically) | PostgreSQL only |
| `redis` (default) | BullMQ queues `sticker-conversions` / `sticker-extractions` on Redis with exponential backoff | Redis fixed-window counters | `REDIS_URL` |

`QUEUE_DRIVER=postgres` differences: no BullMQ backoff between retries (up to 3
immediate deliveries, counters reset if the worker restarts), job payloads are
rebuilt from the row (the requested trim length is persisted in
`conversions.trim_to_seconds`), and cleanup's queue-removal step is a no-op
because expired rows are never claimed. The worker's two pollers issue about
five small indexed queries per second per worker, which is negligible for a
managed Postgres. Rate-limit failures go through the same paths as with Redis:
convert/extract fail closed (503), reads fail open.

`QUEUE_DRIVER=redis` keeps BullMQ's retry/backoff handling and is useful if you
expect heavy queue volume; `QUEUE_DRIVER=postgres` needs no Redis at all.

### Other local commands

No worker or database at all? `pnpm extract:local -- <url> [--out file.webp] [--trim 5] [--json]`
runs the extraction provider chain (direct media links first, then the
third-party X/Twitter downloader) and the normal FFmpeg pipeline in a single
process against a throwaway local bucket, then writes the `.webp` to disk. It
needs only Node and the bundled FFmpeg — no Redis, BullMQ or database — and
honours `EXTRACTION_THIRD_PARTY_BASE_URL` / `EXTRACTION_TIMEOUT_MS` /
`FFMPEG_PATH` / `FFPROBE_PATH`. It always has extraction enabled because you
invoke it explicitly; the web app's kill switch does not apply to it. Example:

```bash
pnpm extract:local -- "https://example.com/animation.gif" --out my-sticker.webp --trim 4
```

`pnpm seed:local` runs one real conversion through the same pipeline +
database + local storage and prints a conversion id, sticker id and delete token
you can use against `/api/jobs/:id` and `/api/stickers/:id`.

Useful ops commands:

```bash
pnpm cleanup:once                                   # one cleanup pass using the configured env
pnpm --filter @whatsapp-sticker/worker start        # runs conversion + extraction workers + cleanup scheduler
pnpm local:db:status                                # repo-local PostgreSQL cluster status
```

Link extraction stays off unless `EXTRACTION_ENABLED=true` is in the root
`.env` (or the shell environment) of both the web app and the worker.

The service worker registers only in production builds (`next build` +
`next start`); use `pnpm build && pnpm --filter @whatsapp-sticker/web start` to
try install/offline behaviour locally.

## Verification

```bash
pnpm phase0          # live conversion checks (25) + all unit tests
pnpm typecheck       # shared, backend, worker, web (next typegen + tsc)
pnpm build           # next build
TEST_DATABASE_URL=postgres://... pnpm --filter @whatsapp-sticker/backend test:db
```

`pnpm test` skips the Postgres tests (`repositories.test.ts`,
`cleanup/cleanup.test.ts`) unless `TEST_DATABASE_URL` points at a disposable
database; `test:db` runs both against a real server sequentially (the two files
migrate the same database, so parallel runs race). There is still no automated
test that requires Redis: the BullMQ producers/consumers, the rate limiter and
the extraction consumers are covered by unit tests with fakes, and the
Redis-backed limiter/queue paths (live 429s, live queue processing) have not
been exercised end-to-end on this machine. The Redis-free
`QUEUE_DRIVER=postgres` flow has been verified live end-to-end (paste a direct
media link → extraction worker → conversion worker → signed WebP → download →
delete, plus an upload with a persisted trim length).

## Deployment shape (target)

- **web** — Vercel (Next.js). Needs `DATABASE_URL`, `REDIS_URL`, `STORAGE_DRIVER=r2`,
  R2 credentials, `STORAGE_SIGNING_SECRET`, `STICKER_DELETE_SECRET`.
  *Known gap:* Vercel functions cap request bodies at ~4.5 MB, so uploads
  larger than that need presigned direct-to-R2 uploads; scheduled for Phase 4.
- **worker** — Railway/Fly container running `pnpm --filter @whatsapp-sticker/worker start`
  with a writable temp dir; same database/Redis/R2 env, `WORKER_CONCURRENCY=1`
  by default (FFmpeg is CPU-bound). It hosts the conversion worker, the
  extraction worker (needs outbound HTTPS egress for link extraction) and the
  cleanup scheduler. The extraction adapter is untrusted-network code, so keep
  this container isolated from any private network/database credentials beyond
  what it needs.
- **Postgres / Redis** — managed providers; run `pnpm db:migrate` on deploy.
- **R2** — private bucket, no public access; only presigned GETs.
