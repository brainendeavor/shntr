import { SHNTR_VERSION } from './version.js';
import type {
  KVOverrideStore,
  ManifestFetcher,
  NamespaceConfig,
  RouteEntry,
  ShntrConfig,
  ShntrManifest,
  TenantConfig,
  UpstreamConfig,
} from './types.js';

const MAX_DEPRECATION_HOPS = 3;

export function normalizeHost(hostHeader: string): string {
  return hostHeader
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
}

export const DEFAULT_MOUNT_PREFIX = '/~';

export function normalizeMountPrefix(prefix?: string): string {
  if (prefix === undefined) return DEFAULT_MOUNT_PREFIX;
  if (prefix === '' || prefix === '/') return '';
  const trimmed = prefix.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function parseConfig(raw?: string): ShntrConfig {
  if (!raw || !raw.trim()) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('[shntr] ROUTES_CONFIG must be a JSON object keyed by hostname.');
  }
  return parsed as ShntrConfig;
}

export function resolveTenant(
  config: ShntrConfig,
  host: string
): { tenantKey: string; tenant: TenantConfig } | null {
  const normalized = normalizeHost(host);
  if (config[normalized]) {
    return { tenantKey: normalized, tenant: config[normalized] };
  }
  if (config.default) {
    return { tenantKey: 'default', tenant: config.default };
  }
  return null;
}

export function parseNamespacedPath(
  pathname: string,
  mountPrefix: string
): { namespace: string; rawKey: string } | null {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  let remainder = cleanPath;

  if (mountPrefix) {
    if (cleanPath === mountPrefix) return null;
    if (!cleanPath.startsWith(`${mountPrefix}/`)) return null;
    remainder = cleanPath.slice(mountPrefix.length);
  }

  const trimmed = remainder.replace(/^\/+/, '');
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx <= 0) return null;

  const namespace = trimmed.slice(0, slashIdx).toLowerCase();
  const rawKey = decodeURIComponent(trimmed.slice(slashIdx + 1)).trim();
  if (!rawKey) return null;

  return { namespace, rawKey };
}

export function selectUpstream(
  upstreams: UpstreamConfig[],
  key: string,
  caseInsensitive: boolean
): UpstreamConfig | null {
  const candidate = caseInsensitive ? key.toUpperCase() : key;
  let best: UpstreamConfig | null = null;

  for (const upstream of upstreams) {
    const prefix = caseInsensitive ? upstream.prefix.toUpperCase() : upstream.prefix;
    if (prefix === '' || candidate.startsWith(prefix)) {
      if (!best || upstream.prefix.length > best.prefix.length) {
        best = upstream;
      }
    }
  }

  return best;
}

function lookupRouteInManifest(
  manifest: ShntrManifest,
  key: string,
  caseInsensitive: boolean
): { matchedKey: string; entry: RouteEntry } | null {
  const routes = manifest.routes || {};
  if (Object.prototype.hasOwnProperty.call(routes, key)) {
    const raw = routes[key];
    return {
      matchedKey: key,
      entry: typeof raw === 'string' ? { target: raw, status: 302 } : raw,
    };
  }

  if (caseInsensitive) {
    const targetLower = key.toLowerCase();
    for (const [k, raw] of Object.entries(routes)) {
      if (k.toLowerCase() === targetLower) {
        return {
          matchedKey: k,
          entry: typeof raw === 'string' ? { target: raw, status: 302 } : raw,
        };
      }
    }
  }

  return null;
}

export function buildTargetUrl(
  entryTarget: string,
  baseUrl: string | undefined,
  incomingSearchParams: URLSearchParams,
  forwardQueryParams: boolean,
  redirectedFrom?: string
): string {
  const resolved = new URL(entryTarget, baseUrl);

  if (forwardQueryParams) {
    for (const [k, v] of incomingSearchParams.entries()) {
      if (!resolved.searchParams.has(k)) {
        resolved.searchParams.set(k, v);
      }
    }
  }

  if (redirectedFrom) {
    resolved.searchParams.set('redirected_from', redirectedFrom);
  }

  return resolved.toString();
}

function interpolateTemplate(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) =>
    encodeURIComponent(vars[name] ?? '')
  );
}

function buildNotFoundResponse(
  tenant: TenantConfig,
  nsConfig: NamespaceConfig | undefined,
  namespace: string,
  rawKey: string,
  reason: string
): Response {
  const notFoundTemplate = nsConfig?.notFoundUrl ?? tenant.notFoundUrl;
  if (notFoundTemplate) {
    const target = interpolateTemplate(notFoundTemplate, {
      key: rawKey,
      namespace,
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: target,
        'Cache-Control': 'no-store',
        'X-Shntr-Status': 'not-found',
        'X-Shntr-Reason': reason,
      },
    });
  }

  return new Response(
    JSON.stringify(
      {
        error: 'NOT_FOUND',
        service: 'shntr',
        namespace,
        key: rawKey,
        reason,
      },
      null,
      2
    ),
    {
      status: 404,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Shntr-Status': 'not-found',
      },
    }
  );
}

export interface HandleRequestOptions {
  request: Request;
  config: ShntrConfig;
  defaultCacheTtlSeconds: number;
  manifestFetcher: ManifestFetcher;
  overrides?: KVOverrideStore;
}

export async function handleShntrRequest(
  opts: HandleRequestOptions
): Promise<Response> {
  const { request, config, defaultCacheTtlSeconds, manifestFetcher, overrides } = opts;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD' },
    });
  }

  const url = new URL(request.url);
  const host = request.headers.get('Host') || url.host;

  // Health & diagnostics endpoint (safe, zero secrets)
  if (url.pathname === '/' || url.pathname === '/_shntr/health') {
    const tenants = Object.entries(config).map(([tenantHost, t]) => ({
      host: tenantHost,
      mountPrefix: normalizeMountPrefix(t.mountPrefix) || '/',
      namespaces: Object.keys(t.namespaces || {}),
    }));
    return new Response(
      JSON.stringify(
        {
          service: 'shntr',
          version: SHNTR_VERSION,
          status: 'ok',
          tenants,
          overridesBound: Boolean(overrides),
          defaultCacheTtlSeconds,
        },
        null,
        2
      ),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const resolvedTenant = resolveTenant(config, host);
  if (!resolvedTenant) {
    return new Response(
      JSON.stringify({
        error: 'UNKNOWN_TENANT',
        service: 'shntr',
        host: normalizeHost(host),
      }),
      {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }

  const { tenantKey, tenant } = resolvedTenant;
  const mountPrefix = normalizeMountPrefix(tenant.mountPrefix);
  const parsed = parseNamespacedPath(url.pathname, mountPrefix);

  if (!parsed) {
    return new Response(
      JSON.stringify({
        error: 'INVALID_PATH',
        service: 'shntr',
        expected: `${mountPrefix}/<namespace>/<key>`,
      }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }

  const { namespace, rawKey } = parsed;
  const nsConfig = tenant.namespaces?.[namespace];

  if (!nsConfig) {
    return buildNotFoundResponse(
      tenant,
      undefined,
      namespace,
      rawKey,
      `Unknown namespace "${namespace}"`
    );
  }

  const caseInsensitive = nsConfig.caseInsensitive !== false;
  const normalizedOverrideKey = caseInsensitive ? rawKey.toUpperCase() : rawKey;

  // Layer 0: Optional KV hot-override (for instant ad-hoc shortlinks or emergency reroutes)
  if (overrides) {
    const kvKeys = [
      `override:${tenantKey}:${namespace}:${normalizedOverrideKey}`,
      `override:${namespace}:${normalizedOverrideKey}`,
    ];
    for (const kvKey of kvKeys) {
      const rawOverride = await overrides.get(kvKey);
      if (rawOverride) {
        let entry: RouteEntry;
        try {
          const parsedOverride = JSON.parse(rawOverride);
          entry =
            typeof parsedOverride === 'string'
              ? { target: parsedOverride, status: 302 }
              : (parsedOverride as RouteEntry);
        } catch {
          entry = { target: rawOverride.trim(), status: 302 };
        }
        const status = entry.status ?? 302;
        if (status === 410) {
          return new Response(JSON.stringify({ error: 'GONE', key: rawKey }), {
            status: 410,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'X-Shntr-Source': 'kv-override',
            },
          });
        }
        const targetUrl = buildTargetUrl(
          entry.target,
          undefined,
          url.searchParams,
          Boolean(tenant.forwardQueryParams)
        );
        return new Response(null, {
          status,
          headers: {
            Location: targetUrl,
            'Cache-Control': 'public, max-age=60',
            'X-Shntr-Source': 'kv-override',
            'X-Shntr-Key': normalizedOverrideKey,
          },
        });
      }
    }
  }

  // Layer 1: Decentralized JSON manifest pull
  const upstream = selectUpstream(nsConfig.upstreams || [], rawKey, caseInsensitive);
  if (!upstream) {
    return buildNotFoundResponse(
      tenant,
      nsConfig,
      namespace,
      rawKey,
      `No upstream matched prefix for key "${rawKey}"`
    );
  }

  const normalizedHost = normalizeHost(host);
  const ttl = upstream.cacheTtlSeconds ?? defaultCacheTtlSeconds;
  const manifestUrl = upstream.manifest.replace(/\{host\}/g, normalizedHost);
  let manifest: ShntrManifest;
  try {
    manifest = await manifestFetcher.fetchManifest(manifestUrl, ttl);
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: 'UPSTREAM_MANIFEST_ERROR',
        service: 'shntr',
        namespace,
        key: rawKey,
        upstream: manifestUrl,
        detail: err instanceof Error ? err.message : String(err),
      }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const initialMatch = lookupRouteInManifest(manifest, rawKey, caseInsensitive);
  if (!initialMatch) {
    return buildNotFoundResponse(
      tenant,
      nsConfig,
      namespace,
      rawKey,
      `Key "${rawKey}" not found in manifest ${manifestUrl}`
    );
  }

  // Follow optional deprecatedBy chain (with cycle detection)
  let currentKey = initialMatch.matchedKey;
  let currentEntry = initialMatch.entry;
  let redirectedFrom: string | undefined;
  const visited = new Set<string>([currentKey.toLowerCase()]);

  for (let hop = 0; hop < MAX_DEPRECATION_HOPS && currentEntry.deprecatedBy; hop++) {
    const nextKey = currentEntry.deprecatedBy;
    if (visited.has(nextKey.toLowerCase())) {
      break;
    }
    const nextMatch = lookupRouteInManifest(manifest, nextKey, caseInsensitive);
    if (!nextMatch) {
      break;
    }
    if (!redirectedFrom) {
      redirectedFrom = initialMatch.matchedKey;
    }
    visited.add(nextMatch.matchedKey.toLowerCase());
    currentKey = nextMatch.matchedKey;
    currentEntry = nextMatch.entry;
  }

  const status = currentEntry.status ?? 302;
  if (status === 410) {
    return new Response(
      JSON.stringify({ error: 'GONE', service: 'shntr', key: currentKey }),
      {
        status: 410,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${ttl}`,
          'X-Shntr-Source': 'manifest',
          'X-Shntr-Key': currentKey,
        },
      }
    );
  }

  const targetUrl = buildTargetUrl(
    currentEntry.target,
    manifest.baseUrl,
    url.searchParams,
    Boolean(tenant.forwardQueryParams),
    redirectedFrom
  );

  return new Response(null, {
    status,
    headers: {
      Location: targetUrl,
      'Cache-Control': `public, max-age=${ttl}`,
      'X-Shntr-Source': 'manifest',
      'X-Shntr-Key': currentKey,
      ...(redirectedFrom ? { 'X-Shntr-Deprecated-From': redirectedFrom } : {}),
    },
  });
}
