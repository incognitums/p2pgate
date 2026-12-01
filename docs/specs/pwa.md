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
   `POST /api/share`, `GET /api/shares`, `POST /api/share/revoke`. Shares are capped at 3
   and expire with their TTL; the link is returned once and listed while active.
4. **`--ui-target`** (done): adds a `__ui` target pointing at the UI port so a client can
   reach the UI through the tunnel without a separate `share`. The UI token still gates it.
5. **Share sharing from the phone** (done, 1.16.0): each share row has **Send**
   (`navigator.share`), **Copy** (clipboard with an `alert` fallback) and **QR**.
   The QR is generated in the browser by `src/qr.js`, a self-contained byte-mode encoder
   (ECC L, versions 1-15, about 500 bytes); nothing is installed on the server and no
   request leaves the page. `qrencode` stays optional and is only used by the CLI.

## Non-goals

- Public hosting or a hosted dashboard.
- Native iOS/Android apps.
- Serving the main server's UI through the tunnel automatically (a client can reach it
  only if the UI port is exposed as a target; that is a separate decision).
