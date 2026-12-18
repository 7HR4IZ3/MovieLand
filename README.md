# MovieLand

MovieLand is a React + Vite + Tailwind + Capacitor movie discovery shell backed by Convex and TMDB. It includes local fixture data so the UI can be explored before a Convex deployment is connected.

## Local development

```bash
bun install
bun run dev
```

With no `VITE_CONVEX_URL`, the app uses the fixture catalog in `src/lib/fixtures.ts`.

The web app is server-rendered by the Vite SSR server. Catalog pages load their data before HTML is sent, then React hydrates that HTML in the browser. SSR uses the existing public `VITE_CONVEX_URL`; the optional server-only `CONVEX_URL` overrides it. Fixture data is used when neither is configured. The static `bun run build:static` command is reserved for the Capacitor web bundle.

### Browsing without JavaScript

The SSR web app supports discovery, search, title details, catalog pagination, year filters, season selection, and episode links without client JavaScript. Search and filters submit native GET forms. Watch pages include title and episode information in the initial HTML.

The video players and YouTube trailers require JavaScript for playback. My list and download history use browser storage and require JavaScript, as do watchparty chat and playback synchronization. These pages show an explanation and a link back to the catalog when scripts are disabled. The Capacitor static bundle requires JavaScript; serve the website through the SSR server or the configured Vercel function.

Run `bun run test:no-js` to check server-rendered content and native navigation. For a browser check, disable JavaScript before opening the site, then submit a search, open a title, select a season with Apply, and follow an episode link.

## TV browsers and remote controls

The web app can be driven with a TV remote (Hisense VIDAA and other smart-TV browsers). TV mode turns on automatically for TV user agents (VIDAA, Hisense, Tizen, webOS and others). To force it on any browser, open a page with `?tv=1`; the choice is remembered on that device, and `?tv=0` turns it off. Outside TV mode, arrow keys behave as before.

In TV mode:

- Arrow keys move a highlight to the nearest item in that direction and scroll it into view. Rows of cards keep Left/Right within the row; the side navigation is entered with Left from the first item and left with Right.
- OK (Enter) opens the highlighted item. Back (the remote's Back, Escape or Backspace) closes an open menu or episode sheet first, then leaves fullscreen, then goes back a page. On the home page Back is left to the TV.
- The anime player is one stop: Left/Right seek, OK plays or pauses, Down moves into its controls and Back returns to the player. Remote media keys (play/pause, fast-forward, rewind, next/previous) work there too.
- Browsers that keep the arrow keys for an on-screen pointer (Hisense VIDAA's built-in browser, as tested on a 43A3EX) get pointer support instead: the item under the pointer is highlighted, resting the pointer near the top or bottom of the screen scrolls the page, resting it near either end of a row scrolls the row, and rows show their scroll arrows. OK clicks.
- Movie, series and Watchparty playback comes from third-party embedded players. Arrow keys never move into them; OK on the highlighted player hands the remote to it. After that, this page no longer receives keys: the embedded player's own controls and the TV's Back key take over.

The navigation code is `src/lib/tv-navigation.ts`; its header lists the `data-tv-*` attributes that adjust it. For older TV browser engines, the build lowers JavaScript syntax (`build.target` in `vite.config.ts`), `src/lib/legacy-polyfills.ts` fills in the few newer built-ins the bundle calls, and CSS `dvh` sizes have `vh` fallbacks. Add `?tvdebug=1` to any address to show an overlay with the browser's user agent, whether the app loaded, TV mode, the focused item, pointer moves and clicks, the last key codes received and script errors.

## Connect Convex and TMDB

1. Create or select a Convex deployment and run `bunx convex dev` from this directory.
2. Add the TMDB credential to the Convex deployment, never to `.env` or `src/`:

```bash
bunx convex env set TMDB_READ_ACCESS_TOKEN your_tmdb_read_access_token
```

`TMDB_API_KEY` is also supported by the adapter if you prefer the v3 API key flow.

3. Put the public Convex deployment URL in `.env.local`:

```bash
VITE_CONVEX_URL=https://your-deployment.convex.cloud
```

4. Run `bun run dev` again. The UI will use Convex catalog actions and fall back to fixtures if a request fails.

Convex code generation is performed by `bunx convex dev` or `bunx convex codegen` after a deployment is configured. The generated `convex/_generated/` directory is intentionally not hand-authored.

## Capacitor

Build the web bundle and synchronize it into native projects after adding a platform:

```bash
bun run build:static
bunx cap add ios
bunx cap add android
bun run cap:sync
```

The iOS platform is included in this repository. Open `ios/App/App.xcodeproj` in Xcode after syncing, select a simulator or signed device, and run the `App` scheme. A simulator build can also be validated without signing:

```bash
xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build
```

The MovieLand app icon source lives at `resources/icon.png` and is expanded into the iOS asset catalog with `bunx @capacitor/assets generate --ios`.

### Servers

The player has a server picker (the server icon beside the player) with VidLove, VidAPI, CDNM, NontonGo, 111Movies and Videasy. The choice is part of the URL (`?server=`), is remembered on the device as the default for new playback, and is host-controlled inside a Watchparty room. Servers are defined in one table in `src/lib/video.ts`; add a provider there and in the `videoServer` validators in `convex/schema.ts` and `convex/watchParty.ts`.

VidLove is the default (`https://player.vidlove.cc/embed/...`) and is the only server with a documented playback bridge, so Watchparty play/pause is forwarded to the iframe only for VidLove; every server still shares the room state in Convex. VidLove's own download UI is enabled through its embed option and remains subject to the provider's terms and the content rights for your deployment.

### Downloads

The web app uses Convex for supported file sources and device download history, and Vercel for SSR. The browser or iOS app transfers direct files. VidLove's embedded download option remains enabled. A direct-file API from VidLove has not been verified, so MovieLand reports unavailable downloads until a supported file is registered. See [download configuration](docs/DOWNLOADS.md).

### Embedded player ads

Every server controls its own cross-origin iframe. MovieLand cannot inspect or rewrite its DOM. Provider-supported controls remain inside the player.

## Data and attribution

TMDB supplies the catalog metadata and artwork. IMDb IDs are retained when TMDB returns them and are rendered as outbound links. The app does not scrape IMDb or third-party streaming sites. Keep TMDB and IMDb attribution visible in public deployments and review the providers' current usage terms before launch.

### iPhone builds and the deployed UI

The Vercel UI comes from `7HR4IZ3/MovieLand`. Build native apps from this repository, not the older `android-utility-portfolio/apps/movieland` copy. The production UI baseline for this iOS update is commit `6a36e053d8c6e10f9ef556f32646d3164af32ef9`.

For Capacitor, run `bun run build:static` and `bunx cap sync ios` before Xcode builds. The web SSR build uses a different output layout and must not be copied as the native web bundle. Set the public `VITE_CONVEX_URL` in `.env.local` to the same endpoint used by the deployed website.

iOS retains native swipe navigation, the selected solid-echo icon, and best-effort stream capture. On iOS, start playback, choose a detected MP4/HLS source, then use Download. Native background sessions own started transfers, independently of route navigation. Downloads offers Play offline and pause/resume. Cellular data is allowed; force-quitting stops active transfers. Only default HLS tracks are saved. Expiring URLs, custom authentication headers, protected streams without offline licenses can prevent downloads. These need provider-by-provider device checks. The browser's existing Convex direct-file workflow remains in place. No backend or Vercel deployment is needed for this local iOS update.

Build 5 installs a per-watch capture script before mounting the native player. Responses from redirected/nested frames are grouped by that watch session, including extensionless media identified by fetch/XHR Content-Type, and stale-session messages are discarded. The script observes response metadata and leaves response bodies untouched. The native watch page has a visible Download offline action and an app-owned fullscreen toggle. Both watch and watchparty iframe embeds explicitly allow fullscreen. VidAPI now uses its documented `https://vaplayer.ru` endpoint instead of the older `vidapi.xyz` redirect. No new configuration or flags are required. On-device VidLove/VidAPI playback, capture, background completion, and fullscreen still require manual verification.

Build 6 adds request-context diagnostics. Captured browser user agents are validated and passed to direct-file requests and, on iOS 16+, the documented AVURLAssetHTTPUserAgentKey. The HLS metadata check and background task reuse the same configured AVURLAsset when starting a download. Failure messages identify the stage plus NSError/underlying codes without serializing userInfo or showing media URLs. This is a diagnostic step, not verification that a specific provider supports offline/background downloads. No verbose request logging or new environment flags are enabled. See docs/STREAM_DOWNLOAD_RESEARCH.md for the extension comparison and platform constraints.

Build 7 sends numeric TMDB IDs to 111Movies because its current redirected player rejects IMDb IDs. Retired Videasy is visibly unavailable, including legacy links; it is no longer restored as the preferred server. Native root-frame HTTP failures are shown on the watch page. CDNM's tested titles returned provider-side removal responses; VidAPI and NontonGo returned player pages but actual iPhone playback remains unverified. Details: docs/PLAYBACK_SERVER_CHECK.md. These server fixes do not resolve the separate download-authentication failure.

Build 8 addresses source selection when embedded advertisements are present. Candidates now carry playing-video duration tied to their frame and media-load generation. A direct video URL must match the observed element URL; blob/MSE sources have only frame/load provenance. The UI no longer automatically picks the latest network candidate. It offers explicit choices with durations, using a conservative 60%–140% match against the catalog runtime; without a runtime, it requires at least ten minutes. This heuristic can exclude short or differently cut content and cannot prove a candidate is the film. Network-only observations and short ads are not promoted to download choices. Switching servers clears the old watch-page error. Background transfers are unchanged. This does not establish that the original permission error came from an advertisement or fix any remaining authentication requirement.

Build 9 determines finite HLS content from a completed media playlist rather than rejecting an initially indefinite AVURLAsset duration. Validation follows redirects and relative variant references, requires finite EXTINF durations and ENDLIST, and limits each playlist to 1 MiB with request/resource timeouts. HTTP failures report the actual status separately. The same configured asset still checks content protection and starts the native background download. No new configuration is required. This fixes a false live-stream rejection; provider authentication and full offline playback still require device verification.
