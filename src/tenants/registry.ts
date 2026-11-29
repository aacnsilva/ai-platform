import type { Env } from "../env";
import { logEvent } from "../observability/log";
import type { Preconditions } from "./etag";
import { NO_PRECONDITIONS } from "./etag";
import type { PutResult, Registry } from "./registry-object";
import type { Tenant } from "./schema";
import { tenantSchema } from "./schema";
import { createTenantCache } from "./tenant-cache";

const TENANT_CACHE_LIMITS = { maxEntries: 500, freshMs: 30_000 };
const MISSING_CACHE_LIMITS = { maxEntries: 1000, freshMs: 5000 };

const cache = createTenantCache<Tenant>(TENANT_CACHE_LIMITS, MISSING_CACHE_LIMITS);

const registryOf = (env: Env): DurableObjectStub<Registry> =>
  env.REGISTRY.get(env.REGISTRY.idFromName("global"));

const parseTenant = (id: string, serialized: string): Tenant | null => {
  try {
    const parsed = tenantSchema.safeParse(JSON.parse(serialized));
    if (parsed.success) {
      return parsed.data;
    }
    logEvent("tenant_corrupt", { tenant: id, issues: parsed.error.issues.length });
    return null;
  } catch (error) {
    logEvent("tenant_corrupt", {
      tenant: id,
      message: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
};

export const loadTenant = async (env: Env, id: string): Promise<Tenant | null> => {
  const now = Date.now();
  const cached = cache.lookup(id, now);
  if (cached !== undefined) {
    return cached.tenant;
  }
  const serialized = await registryOf(env).get(id);
  const tenant = serialized === null ? null : parseTenant(id, serialized);
  cache.remember(id, tenant, now);
  return tenant;
};

export const saveTenant = async (
  env: Env,
  tenant: Tenant,
  conditions: Preconditions = NO_PRECONDITIONS,
): Promise<PutResult> => {
  const saved = await registryOf(env).putIf(tenant.id, JSON.stringify(tenant), conditions);
  if (saved.ok) {
    cache.remember(tenant.id, tenant, Date.now());
  }
  return saved;
};

export const listTenants = async (env: Env): Promise<Tenant[]> => {
  const stored = await registryOf(env).list();
  return stored.flatMap((serialized) => {
    const tenant = parseTenant("list", serialized);
    return tenant === null ? [] : [tenant];
  });
};

export const loadStoredTenant = async (env: Env, id: string): Promise<Tenant | null> => {
  const serialized = await registryOf(env).get(id);
  return serialized === null ? null : parseTenant(id, serialized);
};

export interface VersionedTenant {
  tenant: Tenant;
  etag: string;
}

export const loadVersionedTenant = async (
  env: Env,
  id: string,
): Promise<VersionedTenant | null> => {
  const stored = await registryOf(env).versioned(id);
  const tenant = stored === null ? null : parseTenant(id, stored.serialized);
  return stored === null || tenant === null ? null : { tenant, etag: stored.etag };
};

export const deleteTenant = async (env: Env, id: string): Promise<boolean> => {
  const removed = await registryOf(env).remove(id);
  cache.remember(id, null, Date.now());
  return removed;
};
