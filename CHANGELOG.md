# Changelog

All notable changes to `shntr` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [v0.1.0] - 2026-12-23

### Features
- Decentralized JSON-manifest pull edge router on Cloudflare Workers (`caches.default`).
- Multi-tenant host routing with configurable `mountPrefix` (default `/~/`), `{host}` manifest interpolation, and namespaced lookups (`/~/err/<CODE>`, `/~/to/<slug>`).
- `deprecatedBy` chaining with cycle guard (`?redirected_from=...`), optional KV hot-override layer (`OVERRIDES`), and fail-explicit unknown-key diagnostics.
- `/_shntr/health` diagnostic endpoint and vector SVG brand mark.
