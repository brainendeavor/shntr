# siteXing

**siteXing** is a lightweight, self-hosted, multi-tenant Cloudflare Worker link switchboard and private URL router built on a **decentralized JSON-manifest pull** architecture.

Project info & documentation: https://sitexing.brainendeavor.com

## Why siteXing?
- **Zero Central Database to Maintain**: Each target website publishes a tiny static JSON manifest (e.g. `/docs/errors-index.json` or `/.well-known/sitexing-go.json`) as part of its own build. `siteXing` pulls and edge-caches it in Cloudflare's `caches.default`.
- **Atomic Consistency**: When a site deploys updated documentation or error anchors, its manifest deploys in the exact same build.
- **Namespaced Multi-Use Routing**:
  - `https://example.com/x/err/API-CFG-0001` — immutable error-code links for UIs, CLIs, and logs
  - `https://example.com/x/go/demo` — private `bit.ly`-style shortlinks
  - `https://example.com/x/doc/auth` — stable documentation permalinks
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
