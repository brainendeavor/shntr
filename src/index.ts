import { handleShntrRequest, parseConfig } from './resolver.js';
import { SHNTR_VERSION } from './version.js';
import type { Env, ManifestFetcher, ShntrManifest } from './types.js';

class EdgeCacheManifestFetcher implements ManifestFetcher {
  async fetchManifest(url: string, ttlSeconds: number): Promise<ShntrManifest> {
    const cache = (caches as unknown as { default: Cache }).default;
    const cacheKey = new Request(url, { method: 'GET' });

    const cached = await cache.match(cacheKey);
    if (cached) {
      return (await cached.json()) as ShntrManifest;
    }

    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': `shntr/${SHNTR_VERSION} (+https://shntr.brainendeavor.com)`,
      },
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching manifest ${url}`);
    }

    const bodyText = await res.text();
    const parsed = JSON.parse(bodyText) as ShntrManifest;

    const toCache = new Response(bodyText, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${Math.max(1, ttlSeconds)}`,
      },
    });
    await cache.put(cacheKey, toCache);

    return parsed;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let config;
    try {
      config = parseConfig(env.ROUTES_CONFIG);
    } catch (err) {
      return new Response(
        JSON.stringify({
          error: 'INVALID_CONFIG',
          detail: err instanceof Error ? err.message : String(err),
        }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    }

    const defaultTtl = Math.max(1, Number(env.DEFAULT_CACHE_TTL || 300) || 300);

    return handleShntrRequest({
      request,
      config,
      defaultCacheTtlSeconds: defaultTtl,
      manifestFetcher: new EdgeCacheManifestFetcher(),
      overrides: env.OVERRIDES,
    });
  },
};
