import { describe, it, expect, vi } from 'vitest';
import { handleShntrRequest } from '../src/resolver.js';
import type { ManifestFetcher, ShntrConfig, ShntrManifest } from '../src/types.js';

const testConfig: ShntrConfig = {
  'example.com': {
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
      to: {
        caseInsensitive: true,
        notFoundUrl: undefined,
        upstreams: [
          { prefix: '', manifest: 'https://example.com/.well-known/shntr-to.json' },
        ],
      },
    },
  },
};

const manifests: Record<string, ShntrManifest> = {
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
  'https://example.com/.well-known/shntr-to.json': {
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

describe('shntr resolver', () => {
  it('resolves namespaced error code case-insensitively and preserves hash anchor', async () => {
    const fetcher = makeFetcher();
    const res = await handleShntrRequest({
      request: new Request('https://example.com/~/err/api-cfg-0001?from=console'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      'https://api.example.com/docs/errors?from=console#api-cfg-0001'
    );
    expect(res.headers.get('X-Shntr-Key')).toBe('API-CFG-0001');
  });

  it('follows deprecatedBy chain and appends redirected_from while preserving hash', async () => {
    const fetcher = makeFetcher();
    const res = await handleShntrRequest({
      request: new Request('https://example.com/~/err/API-CFG-0002'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      'https://api.example.com/docs/errors?redirected_from=API-CFG-0002#api-cfg-0003'
    );
    expect(res.headers.get('X-Shntr-Deprecated-From')).toBe('API-CFG-0002');
  });

  it('resolves private shortlinks under /~/to/<slug>', async () => {
    const fetcher = makeFetcher();
    const res = await handleShntrRequest({
      request: new Request('https://example.com/~/to/DEMO'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://example.com/#showcase');
  });

  it('supports 410 Gone status entries', async () => {
    const fetcher = makeFetcher();
    const res = await handleShntrRequest({
      request: new Request('https://example.com/~/to/retired'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(410);
  });

  it('fails explicitly via notFoundUrl when error code is unknown', async () => {
    const fetcher = makeFetcher();
    const res = await handleShntrRequest({
      request: new Request('https://example.com/~/err/API-CFG-9999'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      'https://example.com/docs/errors?unknown=API-CFG-9999'
    );
    expect(res.headers.get('X-Shntr-Status')).toBe('not-found');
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

    const res = await handleShntrRequest({
      request: new Request('https://example.com/~/err/api-cfg-0001'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
      overrides,
    });

    expect(res.status).toBe(307);
    expect(res.headers.get('Location')).toBe('https://api.example.com/docs/hotfix');
    expect(res.headers.get('X-Shntr-Source')).toBe('kv-override');
    expect(fetcher.fetchManifest).not.toHaveBeenCalled();
  });

  it('returns health payload on /_shntr/health', async () => {
    const fetcher = makeFetcher();
    const res = await handleShntrRequest({
      request: new Request('https://example.com/_shntr/health'),
      config: testConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.service).toBe('shntr');
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.tenants[0].mountPrefix).toBe('/~');
    expect(body.tenants[0].namespaces).toEqual(['err', 'to']);
  });

  it('supports per-tenant mountPrefix override (custom prefix and root mount)', async () => {
    const fetcher = makeFetcher();
    const overrideConfig: ShntrConfig = {
      'custom.example.com': {
        mountPrefix: '/r',
        namespaces: testConfig['example.com'].namespaces,
      },
      'go.example.com': {
        mountPrefix: '',
        namespaces: testConfig['example.com'].namespaces,
      },
    };

    const customRes = await handleShntrRequest({
      request: new Request('https://custom.example.com/r/to/demo'),
      config: overrideConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });
    expect(customRes.status).toBe(302);
    expect(customRes.headers.get('Location')).toBe('https://example.com/#showcase');

    const rootRes = await handleShntrRequest({
      request: new Request('https://go.example.com/to/demo'),
      config: overrideConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });
    expect(rootRes.status).toBe(302);
    expect(rootRes.headers.get('Location')).toBe('https://example.com/#showcase');
  });

  it('interpolates {host} in default tenant manifest URLs for scalable multi-site routing', async () => {
    const fetcher: ManifestFetcher = {
      fetchManifest: vi.fn(async (url: string) => {
        if (url === 'https://alpha.example.org/.well-known/shntr-to.json') {
          return {
            version: 1,
            baseUrl: 'https://alpha.example.org',
            routes: { docs: '/getting-started' },
          };
        }
        throw new Error(`Unexpected manifest URL: ${url}`);
      }),
    };

    const multiSiteConfig: ShntrConfig = {
      default: {
        mountPrefix: '/~',
        namespaces: {
          to: {
            caseInsensitive: true,
            upstreams: [
              { prefix: '', manifest: 'https://{host}/.well-known/shntr-to.json' },
            ],
          },
        },
      },
    };

    const res = await handleShntrRequest({
      request: new Request('https://www.alpha.example.org/~/to/docs'),
      config: multiSiteConfig,
      defaultCacheTtlSeconds: 300,
      manifestFetcher: fetcher,
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://alpha.example.org/getting-started');
    expect(fetcher.fetchManifest).toHaveBeenCalledWith(
      'https://alpha.example.org/.well-known/shntr-to.json',
      300
    );
  });
});
