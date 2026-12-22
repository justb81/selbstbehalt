<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# Hardening & Deployment Security

Practical guide to the deployment-security pieces from
[`docs/architecture.md`](architecture.md) §7.3 and §8.1 (issue #31): the CSP/security
headers the app ships with, how to put it behind an HTTPS reverse proxy with
HTTP Basic Auth, and when (and how) to use the optional `X-API-Key`. See
[`SECURITY.md`](../SECURITY.md) for the condensed pre-deployment checklist and
how to report a vulnerability.

## Content Security Policy & security headers

Both services set their own headers, so the reverse proxy needs no configuration
for this part:

- **Frontend:** [`apps/frontend/security-headers.conf`](../apps/frontend/security-headers.conf)
  (included by [`nginx.conf`](../apps/frontend/nginx.conf)) — a `'self'`-only CSP
  plus the usual security headers; every relaxation is justified in the file.
- **Backend:** [`apps/backend/src/app.ts`](../apps/backend/src/app.ts)
  (`hono/secure-headers`) — `default-src 'none'`.

The CSP hash for SvelteKit's inline init script differs per build, so
[`scripts/generate-frontend-security-headers.mjs`](../scripts/generate-frontend-security-headers.mjs)
computes it during the frontend Docker build;
[`e2e/csp.spec.ts`](../apps/frontend/e2e/csp.spec.ts) runs the same script in CI.

## Reverse proxy: HTTPS + HTTP Basic Auth

HTTPS is mandatory (§7.3) — even for a LAN-only deployment, use a self-signed
certificate rather than plain HTTP, since HTTP Basic Auth credentials are only
as safe as the transport they travel over. Three ready-to-use examples, any
one of which sits in front of the unmodified
[`docker-compose.yml`](../docker-compose.yml) as an override:

- [`deploy/reverse-proxy/traefik/`](../deploy/reverse-proxy/traefik/) — Traefik
  with automatic Let's Encrypt (or a static self-signed cert) and a Basic Auth
  middleware, configured via Docker labels.
- [`deploy/reverse-proxy/nginx/`](../deploy/reverse-proxy/nginx/) — a
  standalone nginx `server` block doing the same with `certbot` for Let's
  Encrypt.
- [`deploy/reverse-proxy/caddy/`](../deploy/reverse-proxy/caddy/) — Caddy,
  configured statically through a `Caddyfile`. Two properties matter for
  hardening: it needs **no access to the Docker socket** (unlike the
  label-driven Traefik example, whose README flags that privilege boundary),
  and it offers a **DNS-01** option — a publicly trusted certificate without
  exposing ports 80/443, so a home deployment need not choose between
  port-forwarding and an untrusted certificate.

All three examples route only the **frontend** container (the default
single-origin setup from §7.3): its own nginx proxies `/api` to the backend
over the Compose network, so one Basic Auth prompt covers the whole app,
including the API, and there is no CORS to configure. Each example's README
covers generating the Basic Auth credentials and its TLS options in detail.

## External access: `X-API-Key` (VPN / Tailscale)

The default single-origin deployment above needs no separate API
authentication — the reverse proxy's Basic Auth already covers `/api/*`
because the browser only ever talks to one origin. `X-API-Key`
([`apps/backend/src/middleware/auth.ts`](../apps/backend/src/middleware/auth.ts))
exists for the one case that setup doesn't cover: reaching the **backend**
directly from the browser on a **different origin** than the frontend (e.g.
publishing the backend under its own hostname/route over Tailscale, or
pointing a dev frontend at a remote backend). HTTP Basic Auth credentials are
not sent by the browser across origins, so without it a separate backend
origin would otherwise be unauthenticated.

If you just want to reach your existing single-origin deployment from outside
your home network — the common Tailscale/VPN case — you don't need any of
this: join the host to your tailnet and browse to it via its Tailscale
IP/MagicDNS name; the reverse proxy's Basic Auth still applies unchanged.
`X-API-Key` is specifically for a **separate backend origin**:

1. Set **`PUBLIC_API_URL`** to the backend's public origin — the browser must
   be able to resolve and reach it directly, so this can never be the
   in-Compose service name `backend`. It's baked into the frontend bundle at
   build time (a build arg), so rebuild the frontend image after changing it,
   or override it at runtime in the app's settings.
2. Set **`PKV_API_KEY`** (backend `API_KEY` env var) to a long random secret,
   e.g. `openssl rand -hex 32`. Every `/api/*` route requires the matching
   `X-API-Key` header once this is set, except the unauthenticated
   `/api/health` liveness probe.
3. Set **`CORS_ORIGINS`** to the frontend's exact origin — not `*`, which
   would let any website's script call your API with a stolen or brute-forced
   key. This is required rather than merely advisable: the list doubles as the
   CSRF write allow-list, so with `*` every cross-site write is rejected with
   403 (see "CSRF protection" below).
4. Give the backend's own route HTTPS too (another Traefik label or nginx
   `server` block) — `X-API-Key` is a bearer secret and must never travel over
   plain HTTP.

See [`.env.example`](../.env.example) for where each of these variables is
wired into `docker-compose.yml`.

## MCP endpoint

`/api/mcp` exists only with `MCP_ENABLED=true` and requires its own
`MCP_API_KEY` (at least 32 characters) on every request, independently of
`API_KEY` and of any proxy auth. A browser never attaches that key by itself, so
the route sits outside the CSRF checks. Setup, clients and the trade-off of
exempting the path from Basic Auth: [self-hosting.md](./self-hosting.md#mcp-server).

## CSRF protection

Nothing to configure. If a write fails with **403**, the request came from a web
page on another origin than the API's own, and that origin is not named in
`CORS_ORIGINS` (`*` lets any origin read, never write). Name the frontend's exact
origin there. Scripts and `curl` send no browser origin and pass.

Write requests also need the right `Content-Type` (415 otherwise):
`application/json`, or a raw binary body for `POST /api/import/db` (see
[Backup & restore](self-hosting.md#backup--restore)). How the check works and why:
[`architecture.md` §7.3](architecture.md#73-reverse-proxy-https-und-authentifizierung).

## Client-side document parsing: pdf.js

Invoices are untrusted third-party documents, and the PDF path parses them
directly in the browser. `getDocument(...)` in
[`packages/medic-invoice-check/src/lib/ocr/pdf.ts`](../packages/medic-invoice-check/src/lib/ocr/pdf.ts)
therefore overrides two pdf.js defaults (issue #415):

- **`isEvalSupported: false`** — pdf.js otherwise compiles PostScript-calculator
  colour-space functions with `new Function(...)`. No exploit is known for that
  path, but a document-driven code-generation primitive is worth closing, and it
  keeps the parser consistent with the frontend CSP (no `unsafe-eval`).
- **`disableFontFace: true`** — glyphs are drawn with pdf.js's built-in path
  renderer instead of installing the document's embedded font data as an
  `@font-face` rule. The PDF is only ever rasterised for OCR or read via its
  text layer, never displayed live, so nothing is lost.
