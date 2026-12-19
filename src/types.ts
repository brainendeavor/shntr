export interface UpstreamConfig {
  /** Key prefix to match (e.g. "SC-", "GQL-", or "" for catch-all). Longest prefix wins. */
  prefix: string;
  /** Absolute HTTPS URL of the static JSON manifest published by the target site. */
  manifest: string;
  /** Optional cache TTL override in seconds for this upstream. */
  cacheTtlSeconds?: number;
}

export interface NamespaceConfig {
  /** Normalize incoming lookup keys case-insensitively (default: true). */
  caseInsensitive?: boolean;
  /** Optional namespace-specific not-found URL template (supports {key}, {namespace}). */
  notFoundUrl?: string;
  /** Ordered or prefix-matched upstream manifest definitions. */
  upstreams: UpstreamConfig[];
}

export interface TenantConfig {
  /** URL mount prefix on this domain (e.g. "/x", or "" for dedicated subdomain like go.example.com). */
  mountPrefix?: string;
  /** Default not-found URL template (supports {key}, {namespace}). If omitted, returns strict HTTP 404. */
  notFoundUrl?: string;
  /** Forward incoming query string parameters onto the resolved target URL (default: false). */
  forwardQueryParams?: boolean;
  /** Namespaced route definitions (e.g. "err", "go", "doc"). */
  namespaces: Record<string, NamespaceConfig>;
}

/** Map of normalized hostnames (e.g. "example.com" or "default") to TenantConfig. */
export type SiteXingConfig = Record<string, TenantConfig>;

export interface RouteEntry {
  /** Target path (relative to manifest.baseUrl) or absolute HTTPS URL. */
  target: string;
  /** HTTP redirect status code (default: 302). */
  status?: 301 | 302 | 307 | 308 | 410;
  /** Optional replacement key in the same manifest if this key was deprecated/renamed. */
  deprecatedBy?: string;
}

export interface SiteXingManifest {
  version: number;
  /** Base origin for relative target paths (e.g. "https://docs.example.com"). */
  baseUrl?: string;
  /** Key -> RouteEntry map (or shorthand string target URL). */
  routes: Record<string, RouteEntry | string>;
}

export interface ManifestFetcher {
  fetchManifest(url: string, ttlSeconds: number): Promise<SiteXingManifest>;
}

export interface KVOverrideStore {
  get(key: string): Promise<string | null>;
}

export interface Env {
  ENVIRONMENT?: string;
  DEFAULT_CACHE_TTL?: string;
  ROUTES_CONFIG?: string;
  OVERRIDES?: KVNamespace;
}
