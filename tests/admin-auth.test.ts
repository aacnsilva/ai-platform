import { describe, expect, it } from "vitest";

import { assertAdmin } from "../src/admin/auth";
import type { Env } from "../src/env";

const EXAMPLE_TOKEN = "replace-with-a-long-random-string";

const envWith = (token: string): Pick<Env, "ADMIN_TOKEN"> => ({ ADMIN_TOKEN: token });

const refusalOf = async (token: string): Promise<unknown> =>
  assertAdmin(
    new Request("https://runtime.test/admin/api/tenants", {
      headers: { authorization: `Bearer ${token}` },
    }),
    envWith(token),
  ).catch((error: unknown) => error);

describe("admin token", () => {
  it("refuses the placeholder from the example env file even when it is presented", async () => {
    expect(await refusalOf(EXAMPLE_TOKEN)).toMatchObject({
      status: 503,
      code: "admin_unconfigured",
    });
  });

  it("refuses a token shorter than sixteen characters", async () => {
    expect(await refusalOf("short")).toMatchObject({ status: 503, code: "admin_unconfigured" });
  });
});
