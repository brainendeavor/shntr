import { describe, it, expect, vi } from 'vitest';
import { handleSiteXingRequest } from '../src/resolver.js';
import type { ManifestFetcher, SiteXingConfig, SiteXingManifest } from '../src/types.js';

const testConfig: SiteXingConfig = {
  'example.com': {
    mountPrefix: '/x',
    notFoundUrl: 'https://example.com/docs/errors?unknown={key}',
    forwardQueryParams: true,
    namespaces: {
      err: {
        caseInsensitive: true,
        upstreams: [
          { prefix: 'APP-', manifest: 'https://app.example.com/docs/errors-index.json' },
          { prefix: 'API-', manifest: 'https://api.example.com/docs/errors-index.json' },
        ],
      },
      go: {
        caseInsensitive: true,
        notFoundUrl: undefined,
        upstreams: [
          { prefix: '', manifest: 'https://example.com/.well-known/sitexing-go.json' },
        ],
      },
    },
  },
};

const manifests: Record<string, SiteXingManifest> = {
  'https://api.example.com/docs/errors-index.json': {
    version: 1,
    baseUrl: 'https://api.example.com',
    routes: {
      'API-CFG-0001': { target: '/docs/errors#api-cfg-0001', status: 302 },
      'API-CFG-0002': {
        target: '/docs/errors#api-cfg-0002',
        status: 302,
        deprecatedBy: 'API-CFG-0003',
      },
      'API-CFG-0003': { target: '/docs/errors#api-cfg-0003', status: 302 },
    },
  },
  'https://example.com/.well-known/sitexing-go.json': {
    version: 1,
    routes: {
      demo: 'https://example.com/#showcase',
      retired: { target: 'https://example.com', status: 410 },
    },
  },
};

function makeFetcher(): ManifestFetcher {
  return {
    fetchManifest: vi.fn(async (url: string) => {
      const m = manifests[url];
      if (!m) throw new Error(`Mock 404 for ${url}`);
      return m;
    }),
  };
}

describe('siteXing resolver', () => {
  it('resolves namespaced error code case-insensitively and preserves hash anchor', async () => {
    const fetcher = makeFetcher();
    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/x/err/api-cfg-0001?from=console'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      'https://api.example.com/docs/errors?from=console#api-cfg-0001'
    );
    expect(res.headers.get('X-SiteXing-Key')).toBe('API-CFG-0001');
  });

  it('follows deprecatedBy chain and appends redirected_from while preserving hash', async () => {
    const fetcher = makeFetcher();
    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/x/err/API-CFG-0002'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      'https://api.example.com/docs/errors?redirected_from=API-CFG-0002#api-cfg-0003'
    );
    expect(res.headers.get('X-SiteXing-Deprecated-From')).toBe('API-CFG-0002');
  });

  it('resolves private shortlinks under /x/go/<slug>', async () => {
    const fetcher = makeFetcher();
    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/x/go/DEMO'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://example.com/#showcase');
  });

  it('supports 410 Gone status entries', async () => {
    const fetcher = makeFetcher();
    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/x/go/retired'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(410);
  });

  it('fails explicitly via notFoundUrl when error code is unknown', async () => {
    const fetcher = makeFetcher();
    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/x/err/API-CFG-9999'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      'https://example.com/docs/errors?unknown=API-CFG-9999'
    );
    expect(res.headers.get('X-SiteXing-Status')).toBe('not-found');
  });

  it('prefers KV hot-override over remote manifest', async () => {
    const fetcher = makeFetcher();
    const overrides = {
      get: vi.fn(async (key: string) =>
        key === 'override:example.com:err:API-CFG-0001'
          ? JSON.stringify({ target: 'https://api.example.com/docs/hotfix', status: 307 })
          : null
      ),
    };

    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/x/err/api-cfg-0001'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
      overrides,
    });

    expect(res.status).toBe(307);
    expect(res.headers.get('Location')).toBe('https://api.example.com/docs/hotfix');
    expect(res.headers.get('X-SiteXing-Source')).toBe('kv-override');
    expect(fetcher.fetchManifest).not.toHaveBeenCalled();
  });

  it('returns health payload on /_sitexing/health', async () => {
    const fetcher = makeFetcher();
    const res = await handleSiteXingRequest({
      request: new Request('https://example.com/_sitexing/health'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.service).toBe('siteXing');
    expect(body.tenants[0].namespaces).toEqual(['err', 'go']);
  });
});
