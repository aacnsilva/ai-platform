import { DurableObject } from "cloudflare:workers";

import type { Env } from "../env";
import type { PreconditionFailure, Preconditions } from "./etag";
import { etagOf, failedPrecondition } from "./etag";

const KEY_PREFIX = "tenant:";

export interface Versioned {
  serialized: string;
  etag: string;
}

export type PutResult = { ok: true; etag: string } | { ok: false; error: PreconditionFailure };

export class Registry extends DurableObject<Env> {
  async put(id: string, serialized: string): Promise<void> {
    await this.ctx.storage.put(`${KEY_PREFIX}${id}`, serialized);
  }

  async putIf(id: string, serialized: string, conditions: Preconditions): Promise<PutResult> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const current = await this.versioned(id);
      const failure = failedPrecondition(conditions, current?.etag ?? null);
      if (failure !== null) {
        return { ok: false, error: failure };
      }
      await this.put(id, serialized);
      return { ok: true, etag: await etagOf(serialized) };
    });
  }

  async get(id: string): Promise<string | null> {
    return (await this.ctx.storage.get<string>(`${KEY_PREFIX}${id}`)) ?? null;
  }

  async versioned(id: string): Promise<Versioned | null> {
    const serialized = await this.get(id);
    return serialized === null ? null : { serialized, etag: await etagOf(serialized) };
  }

  async remove(id: string): Promise<boolean> {
    return this.ctx.storage.delete(`${KEY_PREFIX}${id}`);
  }

  async list(): Promise<string[]> {
    const stored = await this.ctx.storage.list<string>({ prefix: KEY_PREFIX });
    return [...stored.values()];
  }
}
