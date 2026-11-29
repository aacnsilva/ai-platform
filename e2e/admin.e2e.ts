import { describe, expect, it } from "vitest";

import { ask, createTenant, eventually, runtimeUrl } from "./support/client.ts";

type Json = Record<string, unknown>;

const admin = async (path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${runtimeUrl()}/admin/api${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${process.env["E2E_ADMIN_TOKEN"] ?? ""}`,
      "content-type": "application/json",
    },
  });

interface Template {
  id: string;
  tenant: Json;
}

const templates = async (): Promise<Template[]> =>
  (await (await admin("/templates")).json()) as Template[];

const withId = (tenant: Json, id: string): Json => ({ ...tenant, id });

describe("tenant administration", () => {
  it("offers starting documents that are valid as they are", async () => {
    const offered = await templates();
    expect(offered.map((template) => template.id)).toEqual([
      "question-box",
      "account-chat",
      "device-chat",
    ]);
    for (const template of offered) {
      const response = await admin("/validate-tenant", {
        method: "POST",
        body: JSON.stringify(template.tenant),
      });
      expect([template.id, response.status]).toEqual([template.id, 200]);
    }
  });

  it("checks a document without saving it, and says what is wrong", async () => {
    const [box] = await templates();
    const id = `adm-dry-${String(Date.now())}`;
    const valid = await admin("/validate-tenant", {
      method: "POST",
      body: JSON.stringify(withId(box?.tenant ?? {}, id)),
    });
    expect(valid.status).toBe(200);
    expect((await admin(`/tenants/${id}`)).status).toBe(404);
    const broken = await admin("/validate-tenant", {
      method: "POST",
      body: JSON.stringify({ ...withId(box?.tenant ?? {}, id), limits: { ipPerHour: 0 } }),
    });
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as { message: string }).message).toContain("limits");
  });

  it("saves, reads back with defaults and tool hashes, lists, and deletes a tenant", async () => {
    const chat = (await templates()).find((template) => template.id === "device-chat");
    const id = `adm-${String(Date.now())}`;
    const saved = await admin(`/tenants/${id}`, {
      method: "PUT",
      body: JSON.stringify(withId(chat?.tenant ?? {}, id)),
    });
    expect(saved.status).toBe(200);
    const read = (await (await admin(`/tenants/${id}`)).json()) as {
      tenant: { agent: { counting: string; contracts: unknown[] } };
      contracts: { version: number; hash: string; tools: number }[];
    };
    expect(read.tenant.agent.counting).toBe("first_round_free");
    expect(read.contracts).toHaveLength(1);
    expect(read.contracts[0]).toMatchObject({ version: 1, tools: 0 });
    expect(read.contracts[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
    const listed = (await (await admin("/tenants")).json()) as Json[];
    expect(listed.find((entry) => entry["id"] === id)).toMatchObject({
      agent: "chat, stateless",
      authn: "app_attest",
      plans: 1,
      evals: false,
    });
    expect(await (await admin(`/tenants/${id}`, { method: "DELETE" })).json()).toEqual({
      ok: true,
      removed: true,
    });
    expect((await admin(`/tenants/${id}`)).status).toBe(404);
    const gone = await fetch(`${runtimeUrl()}/v1/tenants/${id}/status`);
    expect(gone.status).toBe(404);
  });

  it("refuses to save a document under another tenant's address", async () => {
    const [box] = await templates();
    const response = await admin("/tenants/adm-other", {
      method: "PUT",
      body: JSON.stringify(withId(box?.tenant ?? {}, "adm-mismatch")),
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as Json)["error"]).toBe("id_mismatch");
  });

  it("serves the tenants page without data, and keeps its API behind the admin token", async () => {
    const page = await fetch(`${runtimeUrl()}/admin/tenants`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const body = await page.text();
    expect(body).toContain("Enter the admin token to manage tenants");
    expect(body).toContain("delete-dialog");
    for (const path of ["/tenants", "/templates", "/tenants/demo"]) {
      expect((await fetch(`${runtimeUrl()}/admin/api${path}`)).status).toBe(401);
    }
  });

  it("clears a deleted tenant's knowledge documents", async () => {
    const chat = (await templates()).find((template) => template.id === "device-chat");
    const id = `adm-kd-${String(Date.now())}`;
    await admin(`/tenants/${id}`, {
      method: "PUT",
      body: JSON.stringify(withId(chat?.tenant ?? {}, id)),
    });
    const stored = await admin(`/tenants/${id}/documents/faq`, {
      method: "PUT",
      body: JSON.stringify({ title: "FAQ", text: "Kept until the tenant goes." }),
    });
    expect(stored.status).toBe(200);
    await admin(`/tenants/${id}`, { method: "DELETE" });
    await admin(`/tenants/${id}`, {
      method: "PUT",
      body: JSON.stringify(withId(chat?.tenant ?? {}, id)),
    });
    expect(await (await admin(`/tenants/${id}/documents`)).json()).toEqual([]);
    await admin(`/tenants/${id}`, { method: "DELETE" });
  });
});

interface SearchHit {
  rank: number;
  docId: string;
  heading: string | null;
  text: string;
  score: number;
  tags: string[] | null;
  plans: string[] | null;
}

describe("knowledge search debugger", () => {
  const chatTenant = async (): Promise<string> => {
    const chat = (await templates()).find((template) => template.id === "device-chat");
    const id = `adm-ks-${String(Date.now())}`;
    await admin(`/tenants/${id}`, {
      method: "PUT",
      body: JSON.stringify(withId(chat?.tenant ?? {}, id)),
    });
    const put = async (docId: string, document: Json): Promise<void> => {
      const response = await admin(`/tenants/${id}/documents/${docId}`, {
        method: "PUT",
        body: JSON.stringify(document),
      });
      expect(response.status).toBe(200);
    };
    await put("refunds", {
      title: "Refunds",
      text: "# Refund window\nRefunds are paid within five days of a request.",
      tags: ["billing"],
    });
    await put("plus-refunds", {
      title: "Plus refunds",
      text: "Refunds for plus members are instant.",
      plans: ["plus"],
    });
    await put("shipping", { title: "Shipping", text: "Parcels leave the warehouse daily." });
    return id;
  };

  const search = async (id: string, body: Json): Promise<Response> =>
    admin(`/tenants/${id}/documents/search`, { method: "POST", body: JSON.stringify(body) });

  it("returns ranked passages with scores, headings, tags and plans, by plan", async () => {
    const id = await chatTenant();
    const anonymous = (await (await search(id, { query: "refund refunds" })).json()) as {
      vector: boolean;
      hits: SearchHit[];
    };
    expect(anonymous.vector).toBe(false);
    expect(anonymous.hits.map((hit) => hit.docId)).toEqual(["refunds"]);
    expect(anonymous.hits[0]).toMatchObject({
      rank: 1,
      heading: "Refund window",
      tags: ["billing"],
      plans: null,
    });
    expect(anonymous.hits[0]?.score).toBeGreaterThan(0);
    const plus = (await (await search(id, { query: "refunds", plan: "plus", topK: 1 })).json()) as {
      hits: SearchHit[];
    };
    expect(plus.hits).toHaveLength(1);
    const tagged = (await (
      await search(id, { query: "refunds", plan: "plus", tags: ["shipping"] })
    ).json()) as { hits: SearchHit[] };
    expect(tagged.hits.map((hit) => hit.docId)).toEqual(["plus-refunds"]);
    await admin(`/tenants/${id}`, { method: "DELETE" });
  });

  it("refuses an empty query, an unknown plan and a missing token", async () => {
    const id = await chatTenant();
    expect((await search(id, { query: "  " })).status).toBe(400);
    const unknown = await search(id, { query: "refunds", plan: "gold" });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { message: string }).message).toContain("gold");
    const anonymous = await fetch(`${runtimeUrl()}/admin/api/tenants/${id}/documents/search`, {
      method: "POST",
      body: JSON.stringify({ query: "refunds" }),
    });
    expect(anonymous.status).toBe(401);
    await admin(`/tenants/${id}`, { method: "DELETE" });
  });

  it("still serves a document whose id is search", async () => {
    const id = await chatTenant();
    await admin(`/tenants/${id}/documents/search`, {
      method: "PUT",
      body: JSON.stringify({ title: "Search", text: "How search works." }),
    });
    const read = (await (await admin(`/tenants/${id}/documents/search`)).json()) as Json;
    expect(read["title"]).toBe("Search");
    await admin(`/tenants/${id}`, { method: "DELETE" });
  });
});

interface MetricsResponse {
  truncated: boolean;
  health: unknown[] | null;
  tenants: { id: string }[];
  totals: { requests: number };
}

describe("dashboard data", () => {
  it("says whether the window was cut short, reports model health, and pools only the filtered tenant", async () => {
    const tenant = await createTenant();
    const view = (await (
      await admin(`/metrics?hours=1&tenant=${tenant}`)
    ).json()) as MetricsResponse;
    expect(view.truncated).toBe(false);
    expect(Array.isArray(view.health)).toBe(true);
    expect(view.tenants.map((entry) => entry.id)).toEqual([tenant]);
    const missing = (await (
      await admin("/metrics?hours=1&tenant=no-such-tenant")
    ).json()) as MetricsResponse;
    expect(missing.tenants).toEqual([]);
  });

  it("finds a request by its id, however old it is", async () => {
    const tenant = await createTenant();
    const answered = await ask(tenant, "Does it sync?");
    const requestId = answered.headers.get("x-request-id") ?? "";
    expect(requestId).not.toBe("");
    const found = await eventually(
      async () =>
        (await (await admin(`/metrics?requestId=${requestId}`)).json()) as {
          requestId: string;
          events: { requestId: string; tenant: string }[];
        },
      (view) => view.events.length > 0,
    );
    expect(found.events[0]).toMatchObject({ requestId, tenant });
    const none = (await (await admin("/metrics?requestId=nothing-here")).json()) as {
      events: unknown[];
    };
    expect(none.events).toEqual([]);
    expect((await admin("/metrics?requestId=bad%20id")).status).toBe(400);
  });
});
