import { describe, expect, it } from "vitest";

import course from "../examples/tenants/course.tenant.json" with { type: "json" };
import demo from "../examples/tenants/demo.tenant.json" with { type: "json" };
import { exposesSessions } from "../src/sessions/session-port";
import type { Tenant } from "../src/tenants/schema";
import { tenantSchema } from "../src/tenants/schema";

const chatTenant = (state: "stored" | "stateless"): Tenant => {
  const tenant = tenantSchema.parse(course);
  if (tenant.agent.kind !== "chat") {
    throw new Error("the course example is a chat tenant");
  }
  return { ...tenant, agent: { ...tenant.agent, state } };
};

describe("session exposure", () => {
  it("shows stored conversations only for a tenant whose agent stores them", () => {
    expect(exposesSessions(chatTenant("stored"))).toBe(true);
  });

  it("never shows a conversation for a stateless chat tenant", () => {
    expect(exposesSessions(chatTenant("stateless"))).toBe(false);
  });

  it("never shows a conversation for a gated tenant", () => {
    expect(exposesSessions(tenantSchema.parse(demo))).toBe(false);
  });
});
