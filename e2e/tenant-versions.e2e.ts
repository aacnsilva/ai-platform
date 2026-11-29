import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runtimeUrl } from "./support/client.ts";

const demoTenant = async (id: string): Promise<Record<string, unknown>> => ({
  ...(JSON.parse(
    await readFile(join(import.meta.dirname, "../examples/tenants/demo.tenant.json"), "utf8"),
  ) as Record<string, unknown>),
  id,
});

const tenantRequest = async (
  id: string,
  method: string,
  extra: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> =>
  fetch(`${runtimeUrl()}/admin/api/tenants/${id}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env["E2E_ADMIN_TOKEN"] ?? ""}`,
      "content-type": "application/json",
      ...extra.headers,
    },
    ...(extra.body === undefined ? {} : { body: JSON.stringify(extra.body) }),
  });

const freshId = (): string => `v-${randomBytes(6).toString("hex")}`;

describe("tenant versions", () => {
  it("returns the same etag from a save and the read that follows it", async () => {
    const id = freshId();
    const saved = await tenantRequest(id, "PUT", { body: await demoTenant(id) });
    expect(saved.status).toBe(200);
    const etag = saved.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect((await tenantRequest(id, "GET")).headers.get("etag")).toBe(etag);
  });

  it("refuses to create a tenant over one that already exists", async () => {
    const id = freshId();
    const body = await demoTenant(id);
    const create = { body, headers: { "if-none-match": "*" } };
    expect((await tenantRequest(id, "PUT", create)).status).toBe(200);
    const again = await tenantRequest(id, "PUT", create);
    expect(again.status).toBe(412);
    expect(await again.json()).toEqual({ error: "already_exists" });
  });

  it("refuses a save based on a version someone else has since replaced", async () => {
    const id = freshId();
    const body = await demoTenant(id);
    const first = (await tenantRequest(id, "PUT", { body })).headers.get("etag") ?? "";
    const renamed = { ...body, name: "Renamed elsewhere" };
    const second = await tenantRequest(id, "PUT", {
      body: renamed,
      headers: { "if-match": first },
    });
    expect(second.status).toBe(200);
    const stale = await tenantRequest(id, "PUT", { body, headers: { "if-match": first } });
    expect(stale.status).toBe(412);
    expect(await stale.json()).toEqual({ error: "conflict" });
    const current = second.headers.get("etag") ?? "";
    const fresh = await tenantRequest(id, "PUT", { body, headers: { "if-match": current } });
    expect(fresh.status).toBe(200);
  });
});
