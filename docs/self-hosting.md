<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# Self-hosting guide

A complete walkthrough for running **selbstbehalt** on your own hardware — a
Proxmox LXC, a NAS (Synology/Unraid/TrueNAS with Docker support), or any Linux
box with Docker. It complements the shorter [README](../README.md#running-with-docker-self-hosting)
quickstart with configuration reference, remote-access options, backup, and
troubleshooting. See [`docs/architecture.md`](architecture.md) §7.1/§5.4/§7.2 for the
underlying design and [`docs/hardening.md`](hardening.md) for the security
deep-dive (CSP, reverse proxy, `X-API-Key`).

## Contents

- [Prerequisites](#prerequisites)
- [Quickstart](#quickstart)
- [Configuration reference](#configuration-reference)
- [Deployment targets](#deployment-targets)
- [Reverse proxy & HTTPS](#reverse-proxy--https)
- [Remote access: VPN / Tailscale](#remote-access-vpn--tailscale)
- [MCP server](#mcp-server)
- [Backup & restore](#backup--restore)
- [Updating](#updating)
- [Troubleshooting & FAQ](#troubleshooting--faq)

## Prerequisites

- **Docker Engine** with the **Compose v2** plugin (`docker compose version`).
  Any recent Linux distribution works; Proxmox VE's Debian-based LXC
  templates and NAS Docker add-ons (Synology Container Manager, Unraid's
  Docker tab, TrueNAS apps) are all fine.
- **A small host is enough** — sizing in
  [`architecture.md` §7.1](architecture.md#71-infrastruktur-und-anforderungen).
- A way to reach the host: same LAN, or a VPN (see
  [Remote access](#remote-access-vpn--tailscale)) if you want it reachable
  away from home. **No public port-forwarding is required or recommended.**
- **No GPU needed.** OCR runs in the visiting *browser* (WebGPU with a WASM
  fallback), never on the server.

## Quickstart

```bash
git clone https://github.com/justb81/selbstbehalt.git
cd selbstbehalt
cp .env.example .env      # edit as described below
docker compose up -d --build
```

This builds both images locally and starts them. To use pre-built multi-arch
(amd64/arm64) images from GHCR instead — no local build toolchain needed —
use [`docker-compose.release.yml`](../docker-compose.release.yml):

```bash
cp .env.example .env
SELBSTBEHALT_VERSION=1.2.3 docker compose -f docker-compose.release.yml up -d
```

Leave `SELBSTBEHALT_VERSION` unset to track `latest`. See
[`docs/release.md`](release.md) for how tags turn into GHCR images.

Both containers publish **no host ports** by default — they sit behind a
reverse proxy on the Docker network (`expose`d internally: frontend `3000`,
backend `8080`). Until you've set one up (next section), you can reach the
frontend directly by adding a port mapping, e.g. an override file with:

```yaml
services:
  frontend:
    ports:
      - '127.0.0.1:8080:3000' # bind to localhost only while testing
```

Once containers are healthy (`docker compose ps` shows both `healthy`), open
the app. Its start page „Heute“ lists what to do next, one step per invoice:

![Heute](../assets/screenshots/today.png)

## Configuration reference

All configuration lives in `.env` (copied from [`.env.example`](../.env.example)
and never committed — it's gitignored). Variables map into
[`docker-compose.yml`](../docker-compose.yml):

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_PATH` | `data/db/pkv.sqlite` (container: `/app/db/pkv.sqlite`) | Path to the SQLite file, inside the bind-mounted `./data/db` volume. |
| `PORT` | `8080` | Backend HTTP port (inside the container; not published by default). |
| `CORS_ORIGINS` | `*` | Allowed CORS origins **and** the [CSRF write allow-list](hardening.md#csrf-protection). Irrelevant for the default single-origin setup; a [separate backend origin](hardening.md#external-access-x-api-key-vpn--tailscale) needs the frontend's exact origin here. |
| `PKV_API_KEY` | _(empty)_ | Wires into the backend as `API_KEY`. Enables `X-API-Key` auth for a **separate backend origin** (VPN/Tailscale case). Leave empty when the reverse proxy's Basic Auth already covers everything (default). |
| `PUBLIC_API_URL` | _(empty)_ | Base URL the **browser** uses to reach the backend. Leave empty for the recommended single-origin setup (frontend's nginx proxies `/api`). Baked into the frontend bundle at *build time* — changing it requires `docker compose build frontend`. |

Two directories are bind-mounted so data survives restarts, `down`/`up`, and
image rebuilds:

- `./data/db` — the SQLite database file.
- `./data/files` — mounted for invoice files; the app currently writes nothing
  there (OCR never uploads images, see
  [Privacy by design](../README.md#design-principles)).

The backend container's entrypoint fixes the ownership of these
Docker-created (root-owned) directories on startup, then drops to the
unprivileged `node` user — no manual `chown` needed.

## Deployment targets

- **Proxmox VE (LXC):** use an unprivileged Debian/Ubuntu LXC with nesting
  enabled (`Options → Features → Nesting`) so Docker can run inside it, or
  run Docker directly on a Proxmox VM. Give the container the vCPU/RAM
  budget above; no GPU passthrough needed.
- **NAS (Synology, Unraid, TrueNAS SCALE, …):** any NAS with a Docker/Compose
  add-on works. Point the two bind mounts (`./data/db`, `./data/files`) at a
  persistent share, and put the app behind whatever reverse-proxy package
  your NAS ships (Synology's built-in reverse proxy, SWAG, Nginx Proxy
  Manager, …) or one of the examples below.
- **Coolify / Portainer / plain `docker compose` on any VPS or home
  server:** the same two Compose files work unmodified — Coolify and
  Portainer both consume standard `docker-compose.yml`.

## Reverse proxy & HTTPS

[HTTPS is mandatory](hardening.md#reverse-proxy-https--http-basic-auth), even on a
LAN. Override examples with their own READMEs for Traefik, nginx and Caddy are
in [`deploy/reverse-proxy/`](../deploy/reverse-proxy/); before exposing the app,
work through the [hardening checklist](../SECURITY.md#hardening-checklist).

## Remote access: VPN / Tailscale

If you just want to reach your **existing single-origin deployment** from
outside your home network, you don't need any extra backend configuration:
join the host to your [Tailscale](https://tailscale.com/) tailnet (or
WireGuard/OpenVPN of your choice) and browse to it via its Tailscale
IP/MagicDNS name. The reverse proxy's Basic Auth still applies unchanged —
this is the recommended way to use the app from a phone away from home.

Only a **backend on its own origin**, separate from the frontend, needs
`X-API-Key`: see
[External access](hardening.md#external-access-x-api-key-vpn--tailscale).

## MCP server

AI agents can use selbstbehalt over the
[Model Context Protocol](https://modelcontextprotocol.io/) (Streamable HTTP) at
`https://<your-host>/api/mcp`. The tools cover the REST API except database
export and import, plus `check_invoice`, which validates positions against
GOÄ/GOZ/GOT.

> **What this exposes:** a connected client reads, changes and deletes all your
> data. Whatever the agent reads, diagnoses included, goes to the provider of
> that agent's model. selbstbehalt itself still runs no AI and calls no one.

Enable it in `.env`, then `docker compose up -d`:

```bash
MCP_ENABLED=true
MCP_API_KEY=<openssl rand -hex 32>
```

The backend refuses to start if the key is shorter than 32 characters.

To use a Docker secret instead of the variable, create the file, uncomment the
two `secrets` blocks in `docker-compose.yml`, leave `MCP_API_KEY` empty and set
`MCP_API_KEY_FILE`:

```bash
mkdir -p secrets
openssl rand -hex 32 > secrets/mcp_api_key
sudo chown 1000 secrets/mcp_api_key && sudo chmod 400 secrets/mcp_api_key
```

```bash
MCP_ENABLED=true
MCP_API_KEY_FILE=/run/secrets/mcp_api_key
```

Compose mounts the file with its host ownership, and the server runs as uid
1000, so it has to be able to read it.

The server accepts the key as `Authorization: Bearer <key>` or as
`X-API-Key: <key>`.

### Clients

Claude Code:

```bash
claude mcp add --transport http selbstbehalt https://pkv.example.com/api/mcp \
  --header "Authorization: Bearer $MCP_API_KEY"
```

Gemini CLI (`~/.gemini/settings.json`):

```json
{
  "mcpServers": {
    "selbstbehalt": {
      "httpUrl": "https://pkv.example.com/api/mcp",
      "headers": { "Authorization": "Bearer <key>" }
    }
  }
}
```

Perplexity: add a custom remote connector with the URL above, authentication
**API Key** and transport **Streamable HTTP**. Perplexity connects from its own
servers, so the URL must be reachable from the internet over HTTPS.

The **Gemini app** (web and mobile) is not supported: it expects OAuth.

### Behind reverse-proxy Basic Auth

- A client that can send custom headers passes both: Basic Auth in
  `Authorization`, the MCP key in `X-API-Key`. Nothing to change on the proxy.
- A client that cannot (Perplexity) needs `/api/mcp` exempted from Basic Auth.
  Each example under `deploy/reverse-proxy/` carries a commented block for it.
  **The MCP key is then the only thing between the internet and your health
  data.** Where you can, additionally restrict that path to the client's
  published IP addresses, and rotate the key if it may have leaked.

## Backup & restore

The database is the entire application state. Two options:

**Volume-level (recommended, no downtime):** back up the bind-mounted
`./data/db` and `./data/files` directories directly with whatever host-level
backup tool you already use (e.g. `restic`, `borg`, your NAS's snapshot
feature, or a plain `tar`/`rsync` of the `data/` directory). SQLite's file
format is safe to copy while the app is running as long as your backup tool
performs an atomic filesystem-level snapshot or copy (most NAS snapshot
tools do; a naive `cp` while the app is under heavy write load is not
guaranteed consistent).

**Application-level export/import (Art. 20 DSGVO data portability):** the
backend exposes a consistent-snapshot download and a validated restore:

```bash
# Export: downloads the current SQLite database as an attachment
curl -u <user>:<password> https://pkv.example.com/api/export/db -o backup.sqlite

# Import: uploads a database file to replace the current one, as a raw body
# (multipart is refused). The backend backs up the existing DB before
# overwriting and rejects schema-incompatible files with a clear error.
curl -u <user>:<password> \
  -H 'Content-Type: application/octet-stream' \
  --data-binary @backup.sqlite \
  'https://pkv.example.com/api/import/db?confirm=true'
```

(Drop `-u <user>:<password>` if you're not behind Basic Auth, e.g. calling
the backend directly on your LAN; add `-H 'X-API-Key: ...'` instead if you've
configured that.) Both endpoints are also reachable from the app's
Settings page. Always keep at least one backup **before** importing, since
import overwrites the live database (the backend itself also snapshots the
outgoing DB first, but don't rely on that as your only copy).

## Updating

```bash
git pull
docker compose up -d --build        # local build
# — or, tracking releases —
docker compose -f docker-compose.release.yml pull
docker compose -f docker-compose.release.yml up -d
```

Both compose files declare `restart: unless-stopped`, so the stack also
survives a host reboot. The `./data/db` and `./data/files` volumes are
untouched by image rebuilds — only `docker compose down -v` would remove
them, so avoid `-v` unless you mean to wipe local data.

## Troubleshooting & FAQ

**Frontend shows "Server nicht erreichbar" / can't reach the API.**
Check `docker compose ps` — the frontend only starts once the backend
reports healthy (`depends_on: service_healthy` on `/api/health`). If the
backend is unhealthy, check `docker compose logs backend`; a common cause is
an invalid `DATABASE_PATH` or a permissions issue on the `./data/db` bind
mount (the entrypoint should fix ownership automatically — if it doesn't,
check the host directory isn't mounted read-only).

**Do I need a GPU for OCR?** No. OCR (PP-OCRv6 via `ppu-paddle-ocr` on ONNX
Runtime) runs **in the visiting browser**, not on the server — the backend
never runs any AI/ML workload (§7.1, §8.1). It tries WebGPU first and falls
back to WASM automatically if the browser/device doesn't support WebGPU
(e.g. older Safari, some mobile browsers, or a browser with WebGPU disabled).
Both paths run fully offline — no data or model requests leave the device at
inference time beyond the initial model download from your own server
(never a third-party CDN — see [Privacy by design](../README.md#design-principles)).

**OCR result looks wrong / misses positions.** Doctor invoices are usually
typewritten or letterhead-printed, and PP-OCRv6 handles that well.
**Handwritten** invoices or annotations are a known, documented limitation
(architecture doc §11: "OCR Handschrift — Limitiert") — recognition quality drops
significantly on handwriting, and there is currently no automatic fallback
beyond manual correction in the review step. Always check the parsed line
items against the original invoice image in the review screen before
saving; nothing is written to the backend until you confirm.

**Scanner won't open the camera.** The camera requires a secure context
(HTTPS, or `localhost`) — this is a browser platform requirement, not
something the app can work around. Make sure your reverse proxy actually
serves HTTPS (even self-signed) before troubleshooting further; browsers
silently deny camera access on plain HTTP for any non-localhost origin. On a
phone the scanner then falls back to the phone's own camera app, which works
without HTTPS. On iPhones and iPads it always does so, because the photo is
better there (architecture doc §6.1).

**CSP / console errors after adding a custom reverse-proxy header or a
browser extension.** The app ships a strict, `'self'`-only Content Security
Policy (no third-party scripts, styles, or connections — see
[`docs/hardening.md`](hardening.md#content-security-policy--security-headers)).
That's intentional and matches the "no third-party runtime dependency" rule;
if you see CSP violations in the browser console that aren't caused by a
browser extension injecting its own scripts, please
[open an issue](https://github.com/justb81/selbstbehalt/issues/new/choose)
rather than loosening the policy yourself.

**How do I move to a different host?** Copy the `./data/db` (and
`./data/files`, if used) directories to the new host, or use the
export/import endpoints above, then start the same Compose stack there.

**Where do I report a security issue?** Not as a public GitHub issue — see
[`SECURITY.md`](../SECURITY.md).
