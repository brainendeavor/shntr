# siteXing Agent Guidelines (AGENTS.md)

## Zero-Secrets Public Repository Policy
1. **`wrangler.toml` MUST remain 100% generic**: Never commit private domain routes, account IDs, KV namespace UUIDs, or production `ROUTES_CONFIG` containing private endpoints to `wrangler.toml`.
2. **Private Deployments**: Put account-specific routes and `ROUTES_CONFIG` in `wrangler.overrides.toml` (git-ignored) and deploy via `npm run deploy:prod`.

## Decentralized Pull Architecture
1. **No Central Database Required**: `siteXing` resolves namespaced keys (`/<mountPrefix>/<namespace>/<key>`) by pulling and edge-caching lightweight static JSON manifests published directly by each target site.
2. **Fail-Explicit Routing**: Never silently redirect unknown keys to `/`. Return an explicit `404` diagnostic response or redirect to an explicit `notFoundUrl` with `{key}` interpolated and `X-SiteXing-Status: not-found`.
3. **Temporary Redirects by Default**: Default to HTTP `302` so browsers do not permanently cache targets that may evolve over time.
