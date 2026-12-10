# How should main fetch link previews safely?

Research for [#382](https://github.com/ManuelUsoz/spence/issues/382), part of the Ideas v1 map
([#379](https://github.com/ManuelUsoz/spence/issues/379)). Date: 2026-12-10.

**Question.** When a link is pasted into an Idea, main fetches a preview (title, description, image). What limits does
that fetch need (timeouts, redirects, size caps, blocking private-network addresses), how are Open Graph and oEmbed
parsed, and how is the preview image kept as a Store blob? What do the embedded browser (ADR 0005) and the Store already
offer?

## Answer in brief

- Fetch with **Node's `https`/`http` client in main, not Electron `net.fetch`**, through an agent that checks **every
  resolved IP at connect time** (custom `lookup`), so DNS rebinding cannot slip past the check. Follow redirects
  **by hand** (at most 5), re-validating each hop. Electron's Chromium stack cannot pin a validated IP.
- Hard limits: `http:`/`https:` only, ports 80/443, no URL credentials; 5 s connect, 10 s per hop, 15 s total;
  HTML read capped at 512 KiB (stop at `</head>`), image capped at 5 MiB; HTML content types only for the page and
  PNG/JPEG/WebP/GIF (checked by magic bytes, never SVG) for the image; no cookies, generic User-Agent.
- Parse with a small streaming HTML parser (`htmlparser2`) and a hand-written extractor: Open Graph first, then
  Twitter card, then `<title>` / `<meta name="description">`. oEmbed only as a JSON fallback for its metadata fields
  and `thumbnail_url`; **never render oEmbed `html`** (out of scope with the map's "no agent HTML" rule anyway).
- Store the image bytes with the existing `Store.putBlob('ideas/<ideaId>/blobs', bytes)` (sha256, content-addressed,
  idempotent) and keep only the hash + MIME in the Idea's preview record. The renderer gets bytes over RPC and shows a
  `blob:` URL; the renderer CSP (`img-src 'self' data: blob:`) already forbids loading the remote image directly.
- Nothing in the embedded Browser (ADR 0005) is reusable for this fetch: it is a `WebContentsView` page renderer, and
  its URL policy classifies strings but does no IP checking. What is reusable: the Store blob API, the
  `github-avatar.ts` capped-stream pattern, and the renderer's blob-to-thumbnail path.

## What the repo already has

| Piece | Where | Reusable for previews? |
| --- | --- | --- |
| Content-addressed blobs: `putBlob(dir, bytes)` returns the sha256 hex, re-storing is a no-op; `getBlob(dir, sha256)` rejects anything not `/^[0-9a-f]{64}$/` (so no path traversal) | `electron/store/store.ts:87-90, 301-320` | Yes, as is. Sessions use `sessions/<id>/blobs` (`electron/sessions/session-store.ts:500-503`); Ideas would use `ideas/<id>/blobs`. |
| Store definition: Spence's own files under `<userData>/spence/`, written only by main, content-addressed blobs | `GLOSSARY.md` "Store"; ADR 0003 ("Binary parts ... live in content-addressed sidecar files and are referenced by hash") | Yes. Fits the map's "Ideas live in the Store". |
| Capped remote image fetch: origin allowlist, `redirect: 'error'`, `AbortSignal.timeout(3000)`, MIME allowlist (png/jpeg/webp/gif), streamed read aborting past 256 KiB, returns a `data:` URL | `electron/git-hosts/github-avatar.ts` | The **pattern** (stream with a byte counter, MIME allowlist, timeout). Not the transport: it trusts a fixed GitHub origin, so it needs no SSRF guard; previews do. |
| URL policy: `classifyAgentUrl` (http/https only, no credentials, loopback vs external), `isAllowedExternalBrowserUrl` | `src/shared/browser/url-policy.ts` | Partly: reuse the string checks (length, control chars, scheme, credentials). It checks host **names** only (`localhost`, `127.0.0.1`, `::1`); it does not resolve DNS or cover private ranges, so it is not an SSRF guard. |
| Embedded Browser: `WebContentsView` in the `persist:spence-browser` partition, sandboxed, no preload, popups denied | ADR 0005, `electron/browser/*` | No. It renders pages for the user and Agents; loading an arbitrary page to scrape it would run its scripts and share the Browser's cookies. |
| Electron `net.fetch` transport | `electron/git-hosts/github-http.ts:392-397` | Precedent for Chromium networking in main, but see below: it cannot pin a validated IP. |
| Node `fetch` in main | `github-avatar.ts`, `electron/quota/*.ts` | Precedent that main already uses the Node network stack. |
| Renderer image display: bytes -> `createImageBitmap` thumbnail -> `URL.createObjectURL` | `src/app/features/session/message-images.ts:40-72` | Yes, same path for preview images. |
| Renderer CSP: `img-src 'self' data: blob:` | `src/index.html:18` | Already guarantees the renderer can never hit the remote image URL itself (no tracking pixel, no referer leak). |

## SSRF: what has to be blocked, and where the check must run

The OWASP SSRF Prevention Cheat Sheet treats "application can send requests to any external IP or domain" as its
case 2, where an allowlist is impossible and a **block list of non-public addresses** is the fallback
([OWASP][owasp]). A link preview is exactly that case. Its requirements:

1. **Block non-public destinations.** At minimum RFC 1918, `127.0.0.0/8`, `169.254.0.0/16`, `fc00::/7`, `fe80::/10`,
   `::1/128`, plus cloud metadata (`169.254.169.254`, `fd00:ec2::254`), multicast (`224.0.0.0/4`, `ff00::/8`),
   `::ffff:0:0/96` and NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), using the IANA special-purpose registries
   ([OWASP][owasp]).
2. **Normalize before comparing.** Hex, octal, dword and mixed IP encodings bypass naive string checks; unmap
   IPv4-mapped IPv6 to IPv4 first ([OWASP][owasp]).
3. **Check every A and AAAA answer** ([OWASP][owasp]).
4. **DNS rebinding / TOCTOU:** "checking DNS answers separately does not prevent DNS rebinding"; connect **only to the
   validated IP**, keeping the hostname for Host, SNI and certificate checks ([OWASP][owasp]).
5. **Disable automatic redirects**, because a redirect sends the request to a destination that was never validated
   ([OWASP][owasp]).

For a desktop app the threat is concrete even without a cloud: a pasted link (or a page that redirects) can make main
send GETs to the user's router admin page, a local dev server, `localhost` daemons (including Spence's own
`127.0.0.1` MCP servers from ADR 0005), or a LAN printer, and write what it gets back into the Idea.

### Why not Electron `net.fetch`

- `net.fetch` uses Chromium's network stack (system proxy, PAC/WPAD, proxy auth) and the default session; another
  session via `ses.fetch()` ([Electron net][enet]).
- It has **no hook to resolve-and-pin**: `net.resolveHost` / `ses.resolveHost` resolve a name separately
  ([Electron net][enet], [Electron session][esession]), which is the "check separately" pattern OWASP says does not
  stop rebinding.
- `webRequest` can cancel in `onBeforeRequest`, `onBeforeSendHeaders` and `onHeadersReceived`, but the only event that
  documents the server `ip` is `onBeforeRedirect` ([Electron webRequest][ewebrequest]), i.e. after a request was
  already sent to it. A GET with side effects on a LAN device has already happened by then.

### Node's client can check at connect time

- `http.request` / `https.request` take a `lookup` option ("Custom lookup function. Default: `dns.lookup()`"), plus
  `maxHeaderSize` (default 16 KiB), `signal` and a pre-connect `timeout` ([Node http][nhttp]). Node does not follow
  redirects on its own.
- A `lookup` that calls `dns.lookup(host, { all: true })`, rejects if **any** address is non-public, and hands the
  validated address to the socket makes the check and the connection use the same answer: no rebinding window.
  TLS still verifies against the hostname.
- `node:net` ships `BlockList` (`addAddress`, `addRange`, `addSubnet`, `check`, since v15.0.0); an IPv4 rule also
  matches its `::ffff:` mapped form when checked as `ipv6` ([Node net][nnet]). Enough to hand-roll the list above with
  no dependency.
- Off the shelf: **`request-filtering-agent`** (MIT, 3.3.1, updated 2026-11, ~66 KB, one dependency `ipaddr.js`)
  checks "the IP address that the request actually connects to, after DNS lookup", blocks loopback, private,
  link-local, reserved, `0.0.0.0`/`::`, IPv4-mapped, NAT64 and 6to4 by default, and requires IPv6 to be in
  `2000::/3`; it works with `http`/`https` agents but **not with Node's global `fetch`**; behind a proxy it only
  validates the proxy's IP ([request-filtering-agent][rfa]).

**Recommendation:** an `https.Agent`/`http.Agent` with a validating `lookup` (either `request-filtering-agent` or ~40
lines over `dns.lookup` + `BlockList` built from the OWASP list), driven by `node:https`, not `fetch`. Keep it behind a
small Effect service (e.g. `LinkFetcher`) with a fake layer for tests, the same seam style as `BrowserHost` in ADR 0005.

**Cost to record:** the Node stack does not use the system proxy. Behind a mandatory corporate proxy, previews fail
(and the link shows without a card). Supporting a proxy would move the SSRF check to "proxy IP only"
([request-filtering-agent][rfa]), so v1 should simply not proxy.

### Literal-host and loopback cases

- Reject literal IP hosts that are non-public **before** any lookup (the `lookup` hook is not called for an IP
  literal in all clients; checking the parsed `URL.hostname` with `BlockList` covers it).
- Links to `localhost` / LAN dev servers get **no preview**, shown as a plain link. If the user wants local previews
  later, that is a per-Idea opt-in, not a default.

## Limits per fetch

Values are proposals; the sources fix the mechanisms, not the numbers.

| Limit | Value | Why / source |
| --- | --- | --- |
| Schemes | `http:`, `https:` | OGP: URL values must be http(s) ([OGP][ogp]); oEmbed: filter schemes or `javascript:` URLs enable XSS ([oEmbed][oembed]); same as `classifyAgentUrl` |
| Ports | 80, 443 only | Narrows LAN-service probing; a preview has no business on `:6379` |
| URL credentials | rejected | as `classifyAgentUrl` |
| URL length | 8,192 | `MAX_BROWSER_URL_LENGTH` in `url-policy.ts` |
| Redirects | manual, max 5, each hop re-validated (scheme, port, credentials, IP via the same agent) | OWASP: disable automatic redirects ([OWASP][owasp]) |
| Connect timeout | 5 s | Node `timeout` option ([Node http][nhttp]) |
| Per hop / overall | 10 s / 15 s via `AbortSignal` | `signal` option ([Node http][nhttp]); `github-avatar.ts` uses 3 s for a known CDN |
| Response headers | 16 KiB (Node default) | `maxHeaderSize` ([Node http][nhttp]) |
| HTML body | 512 KiB, stop early at `</head>` | metadata lives in `<head>` ([OGP][ogp], [oEmbed][oembed] discovery) |
| oEmbed JSON | 64 KiB | small JSON document |
| Image | 5 MiB; reject past `Content-Length` early, count streamed bytes anyway | same streamed counter as `github-avatar.ts` (256 KiB there) |
| Compression | send `Accept-Encoding: identity`, or decompress with `zlib` and count **decompressed** bytes | Node's `http` does not decompress; counting compressed bytes would allow a decompression bomb |
| Page content type | `text/html`, `application/xhtml+xml` | anything else: no preview (a direct image link can be treated as its own image preview) |
| Image content type | `image/png`, `image/jpeg`, `image/webp`, `image/gif`, **and** matching magic bytes; never `image/svg+xml` | same set as `github-avatar.ts`; SVG is script-capable |
| Request headers | generic User-Agent, no cookies, no `Referer`, no auth | the fetch must not carry the user's identity |
| Concurrency | per-host cap (e.g. 2) and a global cap (e.g. 4) | pasting a list of links must not fan out |
| Retry | none automatic; cache the result (including failure) by normalized URL | OWASP: apply the same policy to retries ([OWASP][owasp]) |

## Parsing: Open Graph, Twitter cards, oEmbed

### Open Graph

- `<meta property="og:..." content="...">`; required `og:title`, `og:type`, `og:image`, `og:url`; optional
  `og:description`, `og:site_name`; `og:image` has structured properties `:url`, `:secure_url`, `:type`, `:width`,
  `:height`, `:alt` ([OGP][ogp]).
- Repeated tags form arrays; on conflict **the first tag wins**; a structured property attaches to the most recent root
  tag above it ([OGP][ogp]).
- The spec sets no rule for relative URLs; resolve against the final response URL and re-validate (image fetch goes
  through the same guard). Prefer `og:image:secure_url` when present.
- Keep `og:image:alt` as the image's alt text ([OGP][ogp]).

### Twitter / X cards

- Use `name=` (not `property=`) with `content=`; tags `twitter:title`, `twitter:description`, `twitter:image`,
  `twitter:image:alt`, and X falls back to Open Graph when they are missing ([X cards markup][xcards]; the page
  returned HTTP 402 to automated fetch, so this is from its indexed summary). For a preview, read them only as a
  fallback after OG.
- Be lenient: real pages mix `name`/`property` for both families; match either attribute.

### Fallback chain

`og:*` -> `twitter:*` -> `<title>` / `<meta name="description">` -> oEmbed (below) -> hostname only.
Trim and cap strings (e.g. title 300, description 1,000 chars), strip control characters, and render them as text,
never HTML.

### oEmbed

- Discovery via `<link rel="alternate" type="application/json+oembed" href="...">` or HTTP `Link` headers; GET the
  endpoint with `url`, optional `maxwidth`/`maxheight`, `format=json` ([oEmbed][oembed]).
- Types `photo` / `video` / `link` / `rich`; useful fields `title`, `author_name`, `provider_name`, `thumbnail_url`
  (+ dimensions) ([oEmbed][oembed]).
- The spec warns that `video`/`rich` `html` should only be shown in an iframe on another domain ([oEmbed][oembed]).
  The map rules out arbitrary HTML in v1, so: **take metadata and `thumbnail_url`, drop `html`.**
- The discovered endpoint URL is chosen by the page, so it goes through the same SSRF guard. Use discovery, not the
  bundled `providers.json` registry (the spec encourages discovery) ([oEmbed][oembed]).
- Worth it only when OG is missing; many oEmbed providers (YouTube, Vimeo, X) also serve OG. Can be deferred past v1.

### Libraries

| Library | Licence | Version / updated | Deps | Fit |
| --- | --- | --- | --- | --- |
| `htmlparser2` | MIT | 12.0.0 / 2026-07 | domhandler, domutils, entities, domelementtype | **Recommended.** Streaming callback parser: feed chunks, stop at `</head>`, no DOM needed. |
| `parse5` | MIT | 8.1.1 / 2026-11 | entities | Spec-compliant but builds a full tree; heavier for head-only scraping. |
| `open-graph-scraper` | MIT | 6.14.0 / 2026-12 | undici, cheerio, chardet, iconv-lite | Does its own fetch over undici (our guard needs an `http.Agent`), pulls cheerio. Could be used in "parse this HTML" mode, but the extractor we need is small. |
| `metascraper` | MIT | 5.61.0 | cheerio + per-rule plugins | Broad, heavy; overkill for title/description/image. |
| `cheerio` | MIT | 1.2.0 | parse5, htmlparser2, undici, ... | Only if a jQuery-style query API is wanted. |
| `request-filtering-agent` | MIT | 3.3.1 / 2026-11 | ipaddr.js | SSRF guard for `http.Agent` (see above). |
| `ipaddr.js` | MIT | 2.5.0 / 2026-08 | none | Range classification if hand-rolling instead of `BlockList`. |

(npm registry metadata, 2026-12-10.)

Charset: decode as UTF-8 unless the `Content-Type` charset or a `<meta charset>` in the first bytes says otherwise;
`TextDecoder` in Node covers the common legacy encodings without `iconv-lite`.

## Storing the preview

- **Image bytes** -> `Store.putBlob('ideas/<ideaId>/blobs', bytes)`; the hash names the file and is idempotent, so the
  same image linked twice in one Idea is stored once (`electron/store/store.ts:301-310`). Deleting an Idea removes
  its folder (`Store.removeDir`).
- **Preview record** in the Idea's own versioned JSON (Schema), e.g.
  `{ url, finalUrl, title?, description?, siteName?, image?: { sha256, mimeType, width?, height?, alt? }, fetchedAt,
  status: 'ok' | 'none' | 'failed' }`. No remote image URL is ever handed to the renderer.
- **To the renderer:** an RPC returns the blob bytes for `(ideaId, sha256)` (like Session blobs / `Assets.read`); the
  renderer thumbnails with `createImageBitmap` and shows a `blob:` URL, as `message-images.ts` does. The CSP already
  allows `blob:` and `data:` images only.
- **Do not decode the image in main.** Main checks magic bytes and size only; decoding (the exploitable part) happens
  in the sandboxed renderer. Re-encoding through `nativeImage` in main would strip metadata but decodes untrusted
  input in the privileged process.
- **Privacy:** the fetch happens once, when the link is pasted, from main, with no cookies; the preview is then served
  from the Store, so reopening an Idea makes no network request. That matches "private to the Device".

## Open points that block or shape a decision

1. **Proxy users.** Node's client ignores the system proxy; previews will silently not work behind a mandatory proxy.
   Accept for v1, or decide that a configured proxy disables previews explicitly?
2. **Local links.** Recommendation is no preview for loopback/LAN URLs. Confirm, since developers will paste
   `localhost:4200` links into Ideas.
3. **Should the fetch happen at all without consent?** Pasting a link makes main contact that host (IP leak to the
   site). The map's **Reads the web** switch governs the Agent only; decide whether previews need their own setting
   (on by default seems fine for a desktop app, but it is a product call).
4. **oEmbed in v1 or later.** Recommendation: later; OG + Twitter + `<title>` covers most links.
5. **Ideas across paired Devices** (open on the map): content-addressed blobs move cleanly, but the preview should be
   copied, not re-fetched, on the other Device.
6. **Dependency choice:** `request-filtering-agent` vs. ~40 lines over `node:net` `BlockList`. Either works; the
   hand-rolled one adds no dependency, the library has more edge cases covered (6to4, IPv4-compatible).

## Sources

- [owasp]: OWASP, Server-Side Request Forgery Prevention Cheat Sheet,
  https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
- [enet]: Electron, `net` API, https://www.electronjs.org/docs/latest/api/net
- [esession]: Electron, `session` API, https://www.electronjs.org/docs/latest/api/session
- [ewebrequest]: Electron, `WebRequest` API, https://www.electronjs.org/docs/latest/api/web-request
- [nhttp]: Node.js, `http.request` options, https://nodejs.org/api/http.html
- [nnet]: Node.js, `net.BlockList`, https://nodejs.org/api/net.html#class-netblocklist
- [rfa]: azu/request-filtering-agent README, https://github.com/azu/request-filtering-agent
- [ogp]: The Open Graph protocol, https://ogp.me/
- [oembed]: oEmbed specification, https://oembed.com/
- [xcards]: X Developer Platform, Cards markup, https://developer.x.com/cards/markup
- Repo: `electron/store/store.ts`, `electron/sessions/session-store.ts`, `electron/git-hosts/github-avatar.ts`,
  `electron/git-hosts/github-http.ts`, `src/shared/browser/url-policy.ts`, `src/app/features/session/message-images.ts`,
  `src/index.html`, `docs/adr/0003-*.md`, `docs/adr/0005-*.md`, `GLOSSARY.md`.

[owasp]: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
[enet]: https://www.electronjs.org/docs/latest/api/net
[esession]: https://www.electronjs.org/docs/latest/api/session
[ewebrequest]: https://www.electronjs.org/docs/latest/api/web-request
[nhttp]: https://nodejs.org/api/http.html
[nnet]: https://nodejs.org/api/net.html#class-netblocklist
[rfa]: https://github.com/azu/request-filtering-agent
[ogp]: https://ogp.me/
[oembed]: https://oembed.com/
[xcards]: https://developer.x.com/cards/markup
