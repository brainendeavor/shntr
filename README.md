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
