# Spec — local status UI / PWA (`--ui`)

**Status:** Slice 1 implemented (`--ui`, read-only), not released.
**Goal:** a mobile-friendly status page for the machine running p2pgate, installable as a
PWA, with **no hosting, no domain and no TLS setup**.

## Access model

- The HTTP server binds `127.0.0.1` only.
- A fresh token is generated per server process (24 random bytes, hex) and printed in the
  URL fragment: `http://127.0.0.1:8787/#t=<token>`.
- The fragment is never sent in HTTP requests. `app.js` copies it to `localStorage` and
  removes it from the address bar, then sends `Authorization: Bearer <token>`.
- `/api/status` returns a redacted view: no file paths, no public keys, no secrets.
- No CORS headers, strict CSP, no external assets; `/api/*` is `cache-control: no-store`.

## PWA

- `manifest.webmanifest` + `sw.js` (shell cache; `/api/*` is never cached).
- Android Chrome treats `http://127.0.0.1` as a secure context, so the app is installable.
- Desktop browsers (Chrome/Edge) can install it too; the layout is responsive.
- iOS Safari supports Add to Home Screen, but the phone must be able to reach the
  `127.0.0.1` of the machine running the server. Without a p2pgate client on iOS, a PWA
  alone cannot manage a remote server.

## Slices

1. **Read-only status** (done): uptime, connections, mux, traffic, active streams, targets.
2. **Actions** (done, narrow): revoke an active client key, show the Session PIN when
   enabled. `POST /api/command` requires the token, `content-type: application/json` and
   the `x-p2pgate-ui: 1` header (a cross-origin page cannot set it without a preflight we
   do not allow). Commands are allow-listed (`revoke`, `pin`).
3. **Share integration** (done): the UI creates, lists and revokes in-process shares via
   `POST /api/share`, `POST /api/share-file` (folder, `~/` expanded), `GET /api/shares`,
   `POST /api/share/revoke`. Shares are capped at 3 and expire with their TTL; the link is
   returned once and listed while active.
4. **`--ui-target`** (done): adds a `__ui` target pointing at the UI port so a client can
   reach the UI through the tunnel without a separate `share`. The UI token still gates it.
5. **Share sharing from the phone** (done, 1.16.0): each share row has **Send**
   (`navigator.share`), **Copy** (clipboard with an `alert` fallback) and **QR**.
   The QR is generated in the browser by `src/qr.js`, a self-contained byte-mode encoder
   (ECC L, versions 1-15, about 500 bytes); nothing is installed on the server and no
   request leaves the page. `qrencode` stays optional and is only used by the CLI.

## Client PWA (`p2pgate connect --ui <port>`)

The other half of the same idea: the device that *receives* a share gets a page that can
scan it. `src/client-ui-server.js` serves the page on `127.0.0.1`, and
`src/client-controller.js` owns the tunnel lifecycle (connect / disconnect / status) so the
browser only talks to local HTTP.

- **Scan QR** uses `BarcodeDetector` (Chrome Android). No camera API → the page says so and
  offers the paste field. Nothing is bundled or fetched to decode.
- `POST /api/connect {link}` and `POST /api/disconnect` require the bearer token plus the
  `x-p2pgate-ui: 1` header, like the server UI.
- The link is decoded in-process (`decodeShareLink`), so secrets never reach the browser;
  status contains only target, local port, mode, uptime and connection count.
- The file page gets `#back=<client ui url>` on open; `src/file-server.js` reads it into
  sessionStorage so every subfolder keeps a "← Back to p2pgate" button (used when the
  page is opened in a real tab).
- Inside the app the listing is embedded in an iframe with our own bar (Back / reload /
  open in tab). Nothing navigates the top-level page, so Chrome's overflow-menu back and
  the X never enter the picture. Opening a viewer pushes one history entry so the system
  back gesture closes it instead of leaving the app.
- A `files` target opens the viewer as soon as the tunnel is ready, without waiting for
  the probe: the first connection through a fresh tunnel takes seconds, and waiting for it
  is what made the flow feel stuck. A loading overlay covers the iframe until `load`.
  Non-file shares still wait for `kind: "http"` before jumping.
- The controller keeps the last link in memory (`reconnectable` in the status; the browser
  never receives it) and runs a health check every 12s for http/ssh targets. Two failures
  move the session to `unreachable` with a message, leaving Reconnect and Scan available.
- Local port defaults to 8022; when it is busy the controller retries with an ephemeral port
  and the UI shows the real one.
- After connecting, `src/target-probe.js` looks at the local listener: an unsolicited `SSH-`
  banner means ssh, otherwise one `HTTP/1.0` request decides. It runs in the background
  (the first request through a fresh tunnel can take seconds) and never blocks the UI.
  `kind: "http"` makes the page jump to the listing; the port is remembered in
  `sessionStorage` so pressing Back does not bounce forward again.
- A browser cannot speak HyperDHT, so this UI is a control surface for the local
  `p2pgate` process — not a standalone client.

## Non-goals

- Public hosting or a hosted dashboard.
- Native iOS/Android apps.
- Serving the main server's UI through the tunnel automatically (a client can reach it
  only if the UI port is exposed as a target; that is a separate decision).
