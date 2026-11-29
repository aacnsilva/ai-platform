import { limitsOf } from "../agent/spend";
import type { Env } from "../env";
import { json, Rejection } from "../http/respond";
import type { Window } from "../observability/aggregate";
import { modelHealthOf, summarize } from "../observability/aggregate";
import type { Metrics } from "../observability/metrics-object";
import { listTenants, loadStoredTenant } from "../tenants/registry";
import type { Tenant } from "../tenants/schema";
import { assertAdmin } from "./auth";
import { handleDocuments, isDocumentPath } from "./handle-documents";
import { handleTenants } from "./handle-tenants";

const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURS = 24 * 31;
const TARGET_BUCKETS = 48;
const BUCKET_STEPS_MS = [60_000, 300_000, 900_000, HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS];

const windowFor = (url: URL, now: number): Window => {
  const requested = Number(url.searchParams.get("hours") ?? "24");
  const hours = Number.isFinite(requested) ? Math.min(MAX_HOURS, Math.max(1, requested)) : 24;
  const span = hours * HOUR_MS;
  const bucketMs = BUCKET_STEPS_MS.find((step) => span / step <= TARGET_BUCKETS) ?? 24 * HOUR_MS;
  return { since: now - span, until: now, bucketMs };
};

const poolOf = async (env: Env, tenant: Tenant, now: number): Promise<Record<string, unknown>> => {
  const ledger = env.LEDGER.get(env.LEDGER.idFromName(`pool:${tenant.id}`));
  const pool = await ledger.status({ now, limits: limitsOf(tenant) });
  return { id: tenant.id, name: tenant.name, tier: tenant.agent.tier, pool };
};

const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;

const tenantsFor = async (env: Env, tenantFilter: string | null): Promise<Tenant[]> => {
  if (tenantFilter === null || tenantFilter === "") {
    return listTenants(env);
  }
  const tenant = await loadStoredTenant(env, tenantFilter);
  return tenant === null ? [] : [tenant];
};

const healthOf = async (env: Env, now: number): Promise<unknown> => {
  const health = env.MODEL_HEALTH.get(env.MODEL_HEALTH.idFromName("global"));
  return health.snapshot().then(
    (state) => modelHealthOf(state, now),
    () => null,
  );
};

const metricsStore = (env: Env): DurableObjectStub<Metrics> =>
  env.METRICS.get(env.METRICS.idFromName("global"));

const lookup = async (env: Env, requestId: string): Promise<Response> => {
  if (!REQUEST_ID.test(requestId)) {
    throw new Rejection(400, "bad_request_id");
  }
  return json({ requestId, events: await metricsStore(env).byRequestId(requestId) }, 200);
};

const metrics = async (request: Request, env: Env): Promise<Response> => {
  const url = new URL(request.url);
  const requestId = url.searchParams.get("requestId");
  if (requestId !== null) {
    return lookup(env, requestId);
  }
  const now = Date.now();
  const window = windowFor(url, now);
  const tenantFilter = url.searchParams.get("tenant");
  const traffic = url.searchParams.get("traffic");
  const [selected, tenants, health] = await Promise.all([
    metricsStore(env).since({ since: window.since, tenant: tenantFilter, traffic }),
    tenantsFor(env, tenantFilter),
    healthOf(env, now),
  ]);
  const pools = await Promise.all(tenants.map((tenant) => poolOf(env, tenant, now)));
  return json(
    {
      ...summarize(selected.events, window),
      truncated: selected.truncated,
      tenants: pools,
      health,
    },
    200,
  );
};

export const handleAdminApi = async (request: Request, env: Env): Promise<Response> => {
  await assertAdmin(request, env);
  const { pathname } = new URL(request.url);
  if (isDocumentPath(pathname)) {
    return handleDocuments(request, env);
  }
  if (pathname === "/admin/api/metrics" && request.method === "GET") {
    return metrics(request, env);
  }
  const response = await handleTenants(request, env);
  if (response === null) {
    throw new Rejection(404, "not_found");
  }
  return response;
};
