<p align="center">
  <img src="./assets/shntr-icon.svg" alt="shntr logo" width="96" height="96" />
</p>

<h1 align="center">shntr</h1>

<p align="center">
  <strong>Lightweight, self-hosted, multi-tenant Cloudflare Worker link switchboard and edge URL router built on a decentralized JSON-manifest pull architecture.</strong>
</p>

<p align="center">
  <a href="https://shntr.brainendeavor.com">shntr.brainendeavor.com</a>
</p>

---

## Why shntr?
- **Zero Central Database to Maintain**: Each target website publishes a tiny static JSON manifest (e.g. `/docs/errors-index.json` or `/.well-known/shntr-to.json`) as part of its own build. `shntr` pulls and edge-caches it in Cloudflare's `caches.default`.
- **Atomic Consistency**: When a site deploys updated documentation or error anchors, its manifest deploys in the exact same build.
- **Namespaced Multi-Use Routing** (default mount prefix `/~/`, configurable per tenant):
  - `https://example.com/~/err/API-CFG-0001` — immutable error-code links for UIs, CLIs, and logs
  - `https://example.com/~/to/demo` — private shortlinks
  - `https://example.com/~/doc/auth` — stable documentation permalinks
- **Fail-Explicit & Future-Proof**: Defaults to HTTP `302`, supports `deprecatedBy` chaining with `?redirected_from=...`, optional KV hot-overrides (`OVERRIDES`), and explicit `404` / diagnostic `notFoundUrl` handling.

## Quick Start

```bash
npm install
npm test
npm run typecheck
```

## Private Deployment

Keep `wrangler.toml` 100% generic. Copy `wrangler.overrides.example.toml` to `wrangler.overrides.toml` (git-ignored), configure your routes and `ROUTES_CONFIG`, and deploy:

```bash
npm run deploy:prod
```

### Multi-Site Scaling (`{host}` Template & Cloudflare 5 KB Var Limit)

Cloudflare Workers enforces a **5 KB limit** per `[vars]` text binding. When routing many domains through a single `shntr` Worker, use the `"default"` tenant with `{host}` interpolation instead of repeating identical blocks per domain:

```json
{
  "default": {
    "mountPrefix": "/~",
    "namespaces": {
      "to": {
        "caseInsensitive": true,
        "upstreams": [
          { "prefix": "", "manifest": "https://{host}/.well-known/shntr-to.json" }
        ]
      }
    }
  }
}
```

`{host}` automatically resolves to the normalized request hostname (lowercase, `www.` stripped). Only add explicit hostname entries for sites that need custom namespaces, prefixes, or `notFoundUrl` overrides.

### Mounting `shntr` on Sites Using Cloudflare Custom Domains

When a site uses standard Cloudflare Worker `routes` (`pattern = "example.com/*"`), adding `{ pattern = "example.com/~/*", zone_name = "example.com" }` to `shntr` works automatically because Cloudflare prioritizes more-specific path routes.

However, if a site uses Cloudflare **Custom Domains** (`"custom_domain": true`), the Custom Domain binding can take precedence over path-specific Worker routes. You have two clean options:

1. **Recommended (Zero Code) — Switch to Standard Worker Routes**:
   Replace `"custom_domain": true` in the site's `wrangler.jsonc` with standard `routes` (requires an orange-cloud proxied DNS record such as `AAAA 100::` for `@` and `www`):
   ```jsonc
   "routes": [
     { "pattern": "example.com/*", "zone_name": "example.com" },
     { "pattern": "www.example.com/*", "zone_name": "example.com" }
   ]
   ```
2. **Keep Custom Domains — Forward via a Cloudflare Service Binding**:
   Add a Service Binding to `shntr` in the site's `wrangler.jsonc`:
   ```jsonc
   "services": [{ "binding": "SHNTR", "service": "shntr" }]
   ```
   Then forward `/~/*` requests in the site's Worker entrypoint or middleware (zero network hop, preserves the original `Host` header):
   ```ts
   if (new URL(request.url).pathname.startsWith('/~/')) {
     return env.SHNTR.fetch(request);
   }
   ```
