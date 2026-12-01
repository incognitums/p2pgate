# Spec — `p2pgate share` (temporary, scoped exposure)

**Status:** MVP implemented (`src/share.js` + CLI), not released yet.
**Goal:** share one local port with another device the way Holesail does, without turning
p2pgate into a bearer-token tunnel for the whole server.

## UX

```sh
# on the machine that runs the service
p2pgate share 8022 --ttl 30m
# ...
# 🔗 Share ready (expires in 30 min)
#    target: share -> 127.0.0.1:8022
#    link:   p2pgate://eyJ2IjoxLCJzIjoi...
#    p2pgate connect --link 'p2pgate://...'

# on the other device
p2pgate connect --link 'p2pgate://...'
```

`Ctrl+C` stops the share immediately; the TTL stops it otherwise.

## User-visible contract

- `share <port>` accepts only 1–65535; `--ttl` defaults to 30m and is capped at 24h.
- `--target` names the shared service (default `share`), 1–32 chars.
- `--config` is optional and only supplies `customBootstrap` (for private DHTs).
- The link is a single string; no QR in the MVP (terminal QR later, no new dependency).
- `connect --link` refuses to combine with `-s`, `-p`, `--target`, or the stdin flags.

## Link format

`p2pgate://` + base64url(JSON):

```json
{ "v": 1, "s": "<64 hex>", "p": "<share password>", "t": "<target>", "port": 8022, "e": 1735689600000 }
```

- `s` is a **fresh rendezvous secret**, not the server's `masterSecret`. It is used as the
  temporary server's masterSecret, so a leaked link cannot be replayed against the main
  server (different DHT key).
- `p` is the share password (24 chars from an unambiguous alphabet, ~118 bits).
- `e` is the absolute expiry; the client rejects expired links before connecting.

## Server behaviour

`startShare()` starts an **isolated p2pgate server** in the same process:

| Setting | Value |
|---|---|
| `masterSecret` | fresh 32-byte share secret |
| `targets` | exactly one: `{ <target>: { host: 127.0.0.1, port } }` |
| `authMode` / verification | `password` with an unattended verifier; no device registry |
| control socket | disabled |
| TLS keys / devices | temp dir, removed on close |
| compress | off (per-share setting later) |
| TTL | `setTimeout(close, ttl)` |

Because it is a normal server instance, all existing invariants apply unchanged: the
target is `127.0.0.1`, the client sends only a target name, mux/compression negotiation is
the same code path, and no control socket is exposed.

## File mode (`--file`)

`p2pgate share --file <dir>` starts a read-only HTTP server on `127.0.0.1` and shares that
port instead of an existing service. No dependency: `node:http` + `node:fs`.

- `GET` / `HEAD` only; anything else is `405`.
- Directory listings are HTML (mobile-friendly) with escaped names.
- Files stream with `Range` support (`206`) and a small MIME map.
- The path is resolved and `realpath`-checked against the root; symlinks that escape the
  root are rejected (`403`).
- No uploads, no deletes; dotfiles are listed like any other file.
- The HTTP server binds `127.0.0.1`; the share password and TTL are the access control.
- `qrencode` is used for a terminal QR when installed; otherwise the link is printed.
- The UI draws its own QR (`src/qr.js`). Its payload is two lines — `p2pgate share <port>`
  and the link — because stock camera apps reject a bare unknown scheme with
  "no usable data found". Scanners therefore show it as text, and `decodeShareLink`
  accepts that text (it finds the `p2pgate://` token and ignores the label).

## Security model

- The link is a **bearer credential**: whoever holds it can connect until `e` or until the
  process stops. This is the same trade-off Holesail makes, but scoped:
  - one target only (the server has no other targets in that instance),
  - a fresh secret (the main server's keys and targets are untouched),
  - a hard expiry and an immediate kill switch.
- The main `masterSecret` is never placed in a link.
- The share server has no trusted devices and no control plane, so a share cannot add
  devices, revoke sessions, or reach other targets.
- Audit logging is off in the MVP; enable it before using shares on a shared host.

## Out of scope (follow-ups)

1. Terminal QR rendering using the in-house encoder (`src/qr.js`) as a fallback when
   `qrencode` is missing — useful on Termux, where no `qrencode` package exists.
   The UI already draws its own QR client-side.
2. `share list` / `share revoke` across shares (needs a small registry).
3. Multiple simultaneous shares (today: one process per share, one DHT node each).
4. Per-share `--compress`, `--once` (single connection), rate limits.
5. Detached/background share (`--detach`) with a state file.

## Tests

- `encodeShareLink` / `decodeShareLink`: round-trip, invalid prefix, invalid fields,
  expired link.
- `startShare` end-to-end: echo through the link credential; a client asking for another
  target is rejected; `close()` tears the listener down.
- CLI: `--link` conflict checks and successful connect (manual + release check).
