# Stream download research

Research date: 2026-11-14. Scope: read-only source inspection and primary-source research. No provider media requests, device runs, installs, source changes, or dependency changes were performed. The reported VidLove playback success and download error are user observations, not reproduced here. No media URLs, cookies, or token values appear in this report.

## Recommendation

Keep AVAssetDownloadURLSession for provider-authorized HLS VOD that can authenticate through documented asset options. First add diagnostics and capture provenance, then test a fresh source with cookies and the documented user-agent option. Do not promise that copying a URL reproduces browser playback. Do not add the unsupported AVURLAssetHTTPHeaderFieldsKey as the fix.

If the provider demonstrably requires arbitrary Referer, Origin, or Authorization headers that the supported asset path cannot deliver, the next choice is a provider download endpoint or a separately scoped native segmented downloader. The latter is substantial work and still cannot guarantee access when tokens expire or authentication depends on browser-only state. Foreground page fetch is an optional restricted fallback, not a reliable screen-off download engine.

## What the current code establishes

These are local-source facts, not provider conclusions. Paths and line numbers refer to the working tree inspected during research and may move with concurrent edits.

- `ios/App/App/MovieLandViewController.swift:457-507`: the page-world script observes fetch response URL and content type, XHR responseURL, video/source elements and resource timing entries. It reads no response bodies. It does not retain fetch input/init, XHR method or setRequestHeader calls, credentials, request headers, redirect history, or response status. Native media-stack traffic need not traverse JavaScript fetch/XHR wrappers.
- `MovieLandViewController.swift:366-385`: native capture associates sources with the sending frame URL, session and timestamp, expires them after 900 seconds, and keeps 32. A frame URL is provenance, not proof of the Referer header actually sent. DOM and performance observations have less evidence than a successful response.
- `MovieLandViewController.swift:387-422`: start copies WKHTTPCookieStore cookies filtered by the initial media hostname. For HLS it creates an AVURLAsset with cookies, loads duration and protection, and rejects errors using only localizedDescription. Failure can therefore precede creation of a download task. The localized permission sentence alone does not establish HTTP 403, its failing resource, or an entitlement problem.
- `MovieLandViewController.swift:134-183`: launch creates another AVURLAsset using cookies from shared storage. HLS gets no user-agent option. Direct files get inferred Referer and Origin, not captured request metadata. Same-URL retries reuse records. Preflight and actual download make separate network attempts, creating an expiry/race opportunity.
- `src/lib/use-captured-media.ts:5-36`: polling runs every 1.5 seconds and stops on navigation. Selection falls back to the newest source. The native task is intended to outlive the page; capture polling itself does not preserve browser execution or authentication.

## How browser extensions reproduce requests

### Stream Detector, inspected source

The requested `rowrawer/stream-detector` repository redirects to the author's archived `54ac/stream-detector`. Inspected commit: `7f0ba952e0f6051b1337a291ce389bdce2ceffa1`. Its background code subscribes to onBeforeSendHeaders and onHeadersReceived, uses extraHeaders on Chrome, correlates by requestId, and retains selected User-Agent, Referer, Cookie, Set-Cookie and length fields. It observes metadata rather than copying playback bytes. Direct file auto-download differs by browser: the Chrome branch supplies URL/filename; the Firefox branch also supplies Referer. This is not evidence that Chrome downloads can replay every header or that this old extension implements a general HLS packager. [Repository](https://github.com/54ac/stream-detector), [pinned background source](https://github.com/54ac/stream-detector/blob/7f0ba952e0f6051b1337a291ce389bdce2ceffa1/src/js/background.js), [author README](https://github.com/54ac/stream-detector/blob/7f0ba952e0f6051b1337a291ce389bdce2ceffa1/README.md).

### Video DownloadHelper, evidence boundary

Its current first-party privacy document describes network observation, browser request rules, browser-managed downloads, temporary media storage, and an offscreen document for merging/conversion. It does not document exact replay headers or a VidLove implementation. The historical `aclap-dev/video-downloadhelper` URL returned 404 during this research; the author's archived companion application is publicly available, but is not the current extension source. No unrelated project with a similar name was substituted. Current implementation details therefore remain unverified. [First-party policy](https://api.downloadhelper.net/privacy), [historical extension URL](https://github.com/aclap-dev/video-downloadhelper), [companion repository](https://github.com/aclap-dev/vdhcoapp).

### Browser privileges matter

Chrome webRequest provides request/response events under host permissions. Cookie, Referer and Origin visibility requires extraHeaders in relevant cases; observation is not unrestricted body access. Most MV3 extensions cannot use webRequestBlocking. This is materially broader network visibility than a page script. [Chrome webRequest](https://developer.chrome.com/docs/extensions/reference/api/webRequest).

DeclarativeNetRequest can modify requests with rules without reading their content. Downloads accepts extra HTTP headers only within XMLHttpRequest restrictions. Neither API is a universal arbitrary-header replay facility, nor does downloading a manifest automatically download its segment graph. [Chrome declarativeNetRequest](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest), [Chrome downloads DownloadOptions](https://developer.chrome.com/docs/extensions/reference/api/downloads#type-DownloadOptions).

## Request identity and response reuse

A useful capture record distinguishes original requested URL, final response URL, method, observed status/MIME, timestamp, initiating frame, request headers explicitly set by script, credentials mode, referrer/referrerPolicy, and observation mechanism. Intercept XHR open/setRequestHeader and fetch Request plus init without consuming request bodies or altering returned promises. Mark unavailable fields as unknown. A page wrapper sees script inputs, not all browser-generated wire headers. HttpOnly cookies and browser-controlled Cookie/Origin/Referer are not obtainable as arbitrary script-set headers. CORS can permit media playback while denying script access to bytes. Opaque responses cannot be turned into readable media by cloning. These constraints follow the Fetch model. [Fetch standard](https://fetch.spec.whatwg.org/).

Inference: original and final URLs should both be retained. Replaying a final redirect target may skip cookie setup or token renewal; replaying the original may produce a new target. Neither is universally correct. Compare them immediately and after a delay with authorized requests. A 900-second capture lifetime is an app retention policy, not a provider validity guarantee. Preserve URL escaping and query bytes in executable requests; redact them in diagnostics.

Generic WKWebView does not expose a public API to take an arbitrary already-playing HTTP media response and transfer it to AVAssetDownloadURLSession. WKURLSchemeHandler handles schemes WebKit does not already handle, so it is not a general HTTP(S) interception hook. [WKURLSchemeHandler](https://developer.apple.com/documentation/webkit/wkurlschemehandler).

A readable fetch response could be cloned while it is available and streamed to app-owned storage, but this requires control at fetch time, obeys CORS, and does not cover native video loading or already-consumed playback. Avoid whole-film base64 messages and whole-response memory buffers. This is an engineering inference from Fetch response/body semantics, not a verified VidLove capability. [Fetch response cloning and bodies](https://fetch.spec.whatwg.org/#concept-response-clone).

## HLS differs from MP4

HLS is a resource graph: master and selected media playlists, audio/subtitle renditions, media segments, initialization maps, byte ranges and possibly encryption keys. Relative URIs resolve against the playlist URI. Saving the first m3u8 or joining arbitrary segment files does not create a complete offline movie. MP4 is ordinarily a single resource, although playback may fetch ranges; a saved range response is not necessarily the whole file. [HLS RFC 8216, sections 3, 4 and 6](https://www.rfc-editor.org/rfc/rfc8216.html), [HTTP range semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-14).

Native replay must preserve authorized context for every applicable host and resource. Do not replay one Cookie or Authorization header across all segment hosts. Do not blindly reuse a playback Range header for a whole-file download. Validate Content-Range, length, ETag and resume behavior. Native clients are not subject to browser CORS enforcement, but servers can still reject their headers, credentials or tokens. That distinction does not prove header copying will succeed. [HTTP authentication](https://www.rfc-editor.org/rfc/rfc9110.html#section-11), [HTTP ranges](https://www.rfc-editor.org/rfc/rfc9110.html#section-14).

## Public Apple support and feasible options

`AVURLAssetHTTPCookiesKey` is documented. Apple notes that only cookies applying to the asset URL are available and warns about requests to different HLS paths/hosts. Copying all WebKit cookies is not a supported shortcut around cookie scope. The existing initial-host filtering may omit context needed elsewhere; the correct response is to diagnose the resource graph and provider authentication design. [Apple cookies option](https://developer.apple.com/documentation/avfoundation/avurlassethttpcookieskey).

`AVURLAssetHTTPUserAgentKey` is public from iOS 16 and sets the user agent for asset requests. The default is the system asset user agent. The current HLS code omits it. Using a verified browser UA is a defensible experiment with an availability guard, not a guaranteed provider fix. [Apple user-agent option](https://developer.apple.com/documentation/avfoundation/avurlassethttpuseragentkey).

Apple staff explicitly identifies `AVURLAssetHTTPHeaderFieldsKey` as unsupported. Do not treat third-party examples or apparent runtime success as public support. No documented general arbitrary-header AVURLAsset option was established by this research. [Apple staff answer, October 2024](https://developer.apple.com/forums/thread/671139).

| Option | Navigation and suspension | Assessment |
| --- | --- | --- |
| AVAssetDownloadURLSession with documented authentication | Native ownership survives page navigation; designed for background HLS | Preferred for compatible VOD. Use the same configured asset for preflight/download where practical. Validate package offline, selections and expiry. |
| Foreground page-context fetch/cache | Needs the relevant frame alive; no general suspended-JavaScript guarantee | May preserve browser credentials where CORS permits bytes. Page navigation needs app-owned persistent execution/storage design. Advertise foreground-only until tested. |
| Explicit native segmented background URLSession | Already-enqueued HTTP(S) download tasks can continue independently of page | Can use explicit URLRequests, but must build and persist the HLS graph, schedule tasks, validate ranges, rewrite/package local playback and handle refresh. Queuing only a few segments depends on future wakeups; short-lived URLs can expire while waiting. |
| Resource loader or local HTTP proxy | App callbacks/server execution cannot be assumed while suspended | Not a general background replacement. Custom resource requests have specific offline-HLS support; generic segment byte interception is constrained. |
| WKDownload | WebKit resource download, redirects/authentication delegate and resume support | Worth testing for MP4 or a navigation converted to download. It is not an HLS offline packager or an API to adopt arbitrary playback subresponses. Do not promise URLSession-style suspension/relaunch behavior without evidence. |
| Safari web extension | Runs in Safari's extension architecture, not as a drop-in WKWebView interception layer | Separate user workflow/product scope. Requires testing supported Safari APIs and lifecycle; desktop Chrome privileges do not establish iOS parity. |

Apple's HLS sample covers VOD persistence and offline playback. Apple's WWDC session documents background HLS and limited handling of custom-protocol resource requests while backgrounded. That is not unlimited background execution. Apple staff explains that HLS segment loading must remain under AVFoundation control and recommends asset download tasks for offline use. [HLS sample](https://developer.apple.com/documentation/avfoundation/using-avfoundation-to-play-and-persist-http-live-streams), [WWDC20 session](https://developer.apple.com/videos/play/wwdc2020/10655/), [Apple staff resource-loader discussion](https://developer.apple.com/forums/thread/113063).

Background URLSession runs transfers outside the app, supports HTTP(S), and requires stable session identifiers and relaunch event handling. User force-quit differs from system termination and cancels background transfers. It does not keep a page or local proxy executing. [Apple background transfers](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background).

WKDownload is available from iOS 14.5. WKWebView.startDownload accepts a URLRequest, while WKDownload exposes a delegate and cancellation/resume data. Those docs do not establish arbitrary native playback-response reuse or a background HLS guarantee. [WKDownload](https://developer.apple.com/documentation/webkit/wkdownload), [startDownload](https://developer.apple.com/documentation/webkit/wkwebview/startdownload(using:completionhandler:)), [Safari extensions](https://developer.apple.com/documentation/safariservices/safari-web-extensions).

## Smallest defensible change and diagnostic plan

Proposed work only; none implemented here.

1. Instrument failure stages separately: capture, duration load, protection load, task creation, transfer and offline playback. Record NSError domain/code and sanitized underlying errors, HTTP status where actually available, and resource category. Never infer 403 from localizedDescription. Avoid raw NSError userInfo serialization because failing URLs may contain tokens.
2. Capture original/final URL identity and the limited script-visible request context described above. Keep credentials private, scoped and short-lived. Do not trust iframe-supplied headers as authority to contact arbitrary hosts; validate capture session/frame provenance and strip unsafe fields. Tag candidates as observed-response versus DOM/timing-only.
3. On a controlled HTTPS fixture, test unprotected HLS VOD and MP4 first. Add cookies, UA gating, Referer gating, redirects, separate segment host, short expiry and byte ranges one at a time. Use server logs to establish actual transmitted headers. Verify preflight and download context independently.
4. For authorized live VidLove diagnosis, capture an iPhone Safari Web Inspector network trace during working playback. Compare fresh manifest, selected variant and first segment with the native failure stage. Do not publish HAR files or signed URLs. Determine whether WebKit playback is native HLS or JS/MSE and whether a readable page-context fetch succeeds. Use GET rather than assuming HEAD is equivalent.
5. Test cookies alone, then documented asset UA plus cookies. Use one configured asset through preflight and download where feasible. For direct MP4, test measured request context on URLRequest rather than inventing Origin from the frame URL. Test original and redirect URL separately, then repeat after a measured delay. Change one variable at a time.
6. After access succeeds, test full download, leaving the app page, screen lock, background suspension, system relaunch, Wi-Fi interruption, explicit force-quit and airplane-mode playback after app restart. A successful manifest request is not download acceptance; a successful download callback is not offline-playback acceptance. Check audio, seek near the end, subtitles if promised, and incomplete-package handling.
7. If required headers cannot be expressed through supported AVFoundation options, stop blind installs and choose the provider endpoint, explicit native downloader, or a clearly labeled foreground-only feature. Preserve playback even when download compatibility is unknown.

## Unresolved provider questions and decisions

The failing URL/resource, NSError domain/code, actual response status, token lifetime, required headers, cookie scope, redirects, device/network binding and provider offline permission remain unknown. Playback success alone answers none of these. Protected streams require provider-supported offline licensing; no DRM circumvention is proposed.

Recommended user decision: prioritize reliable background downloads for demonstrably compatible providers. Keep unsupported providers as playback-only until diagnostics establish an authorized route. A segmented downloader expands engineering scope and maintenance; a foreground fallback changes the screen-off/navigation promise. Those product tradeoffs need an explicit choice after the trace, not an assumed header hack.

No env variables, feature flags, admin policies or defaults were changed. Any future verbose request diagnostics should be opt-in and off by default. Context7 was used in addition to primary sources: `/websites/developer_apple_de`, querying the HLS persistence sample, background URLSession and WKDownload APIs. Primary English documentation and Apple staff answers govern the conclusions above. Verification here was source/document review only; no lint, typecheck, build or app tests were needed for this new Markdown file, and live provider behavior remains unverified.

## Follow-up device evidence

After build 6, read only the `movieland:downloads` key from the app's WebKit storage using the paired development-device file service. Two stored failures show `stream metadata [NSURLErrorDomain:-1102 → CoreMediaErrorDomain:-12660]`. This confirms failure before native background-task creation. Temporary copies of the storage databases were removed after extracting sanitized errors.

A captured HLS URL about 13 minutes old returned HTTP 403 from this Mac, both with no browser context and with an inferred iPhone UA plus VidLove Referer/Origin. This was not a fresh same-device replay: it omitted browser cookies, used an inferred rather than measured UA, and could differ in network/IP or token freshness. It does not isolate the provider's authentication requirement or prove the iPhone received the same HTTP status. No URLs, token values, cookies, bodies, or header values were retained in this report. A fresh working-player network trace is still needed before choosing a new download engine.

The next screenshots show episode playback while two selected 53-minute sources fail differently. A private Mac replay of the fl.motiongraphix.net source returned a complete media playlist, HTTP 200, 534 segments totaling about 3,201.5 seconds, ENDLIST, and no encryption tags. Its first segment returned HTTP 206 with MPEG-TS bytes for a 4 KiB range, including with no explicit browser UA or Referer. This proves only those sampled requests succeeded from this Mac. It does not establish complete segment availability or AVFoundation compatibility on the phone. The smartbusinessframework.site source returned HTTP 403 about two minutes after capture; the provider's access requirements remain unresolved.

Build 9 replaces the unreliable initial AVURLAsset duration gate with bounded completed-playlist validation. It retains the content-protection check and native background engine. A synthetic HTTP fixture exercises the actual Swift validator with a 534-segment VOD, redirects, relative variants, malformed and unfinished playlists, and HTTP 403. Full downloads, screen lock, route navigation during transfer, and airplane-mode playback remain device acceptance checks. No signed media URLs, cookies, or response bodies are written to this report.
