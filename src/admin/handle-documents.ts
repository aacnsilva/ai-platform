import { z } from "zod";

import type { Env } from "../env";
import { readBoundedText } from "../http/read-body";
import { json, Rejection } from "../http/respond";
import { chunkText } from "../knowledge/chunk";
import { embedderFor } from "../knowledge/embeddings";
import type { SearchInput } from "../knowledge/search";
import { loadStoredTenant } from "../tenants/registry";
import type { Tenant } from "../tenants/schema";
import type { CorpusDocument } from "./search-report";
import { reportHits } from "./search-report";

const MAX_DOCUMENT_BYTES = 600_000;
const DEFAULT_CHUNK_CHARS = 1200;
const DEFAULT_TOP_K = 5;
const MAX_SEARCH_BYTES = 8000;
const SEARCH_ID = "search";
const DOCUMENT_PATH =
  /^\/admin\/api\/tenants\/([a-z0-9-]+)\/documents(?:\/([a-z0-9][a-z0-9._-]{0,80}))?$/;

const documentSchema = z.object({
  title: z.string().min(1).max(200),
  text: z.string().min(1).max(500_000),
  plans: z
    .array(z.string().regex(/^[a-z][a-z0-9_-]{0,30}$/))
    .max(20)
    .optional(),
  tags: z
    .array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,40}$/))
    .max(20)
    .optional(),
});

const searchSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  plan: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,30}$/)
    .nullable()
    .optional(),
  tags: z
    .array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,40}$/))
    .max(20)
    .optional(),
  topK: z.number().int().min(1).max(20).optional(),
});

type KnowledgeStub = ReturnType<Env["KNOWLEDGE"]["get"]>;

const knowledgeOf = (env: Env, tenant: Tenant): KnowledgeStub =>
  env.KNOWLEDGE.get(env.KNOWLEDGE.idFromName(`knowledge:${tenant.id}`));

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

const hashOf = async (value: unknown): Promise<string> =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))));

const readJson = async (request: Request, maxBytes: number): Promise<unknown> => {
  const raw = await readBoundedText(request, maxBytes);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Rejection(400, "bad_json");
  }
};

const readDocument = async (request: Request): Promise<z.infer<typeof documentSchema>> => {
  const body = await readJson(request, MAX_DOCUMENT_BYTES);
  const parsed = documentSchema.safeParse(body);
  if (!parsed.success) {
    throw new Rejection(400, "bad_document", { message: z.prettifyError(parsed.error) });
  }
  return parsed.data;
};

const assertKnownPlans = (tenant: Tenant, plans: readonly string[] | undefined): void => {
  const unknown = (plans ?? []).filter((plan) => !(plan in tenant.plans));
  if (unknown.length > 0) {
    throw new Rejection(400, "bad_document", {
      message: `Unknown plan(s): ${unknown.join(", ")}.`,
    });
  }
};

const vectorsFor = async (
  env: Env,
  tenant: Tenant,
  chunks: readonly string[],
): Promise<{ model: string | null; vectors: (number[] | null)[] }> => {
  const embedder = embedderFor(env, tenant.knowledge?.embeddingModel);
  if (embedder === null) {
    return { model: null, vectors: chunks.map(() => null) };
  }
  try {
    return { model: embedder.model, vectors: await embedder.embed(chunks) };
  } catch (error) {
    throw new Rejection(502, "embeddings_failed", {
      message: error instanceof Error ? error.message : "The embeddings service failed.",
    });
  }
};

interface Target {
  env: Env;
  tenant: Tenant;
  documentId: string;
}

const putDocument = async (request: Request, target: Target): Promise<Response> => {
  const { env, tenant, documentId } = target;
  const document = await readDocument(request);
  assertKnownPlans(tenant, document.plans);
  const store = knowledgeOf(env, tenant);
  const chunkChars = tenant.knowledge?.chunkChars ?? DEFAULT_CHUNK_CHARS;
  const effectiveModel = embedderFor(env, tenant.knowledge?.embeddingModel)?.model ?? null;
  const hash = await hashOf({ document, chunkChars, model: effectiveModel });
  if ((await store.hashOf(documentId)) === hash) {
    return json({ ok: true, id: documentId, unchanged: true }, 200);
  }
  const chunks = chunkText(document.text, chunkChars);
  const embedded = await vectorsFor(env, tenant, chunks);
  const tags =
    document.tags !== undefined && document.tags.length > 0 ? [...new Set(document.tags)] : null;
  await store.put({
    id: documentId,
    title: document.title,
    hash,
    plans: document.plans ?? null,
    tags,
    model: embedded.model,
    chunks: chunks.map((text, index) => ({ text, vector: embedded.vectors[index] ?? null })),
  });
  return json(
    { ok: true, id: documentId, chunks: chunks.length, embedded: embedded.model !== null },
    200,
  );
};

const readSearch = async (request: Request): Promise<z.infer<typeof searchSchema>> => {
  const parsed = searchSchema.safeParse(await readJson(request, MAX_SEARCH_BYTES));
  if (!parsed.success) {
    throw new Rejection(400, "bad_search", { message: z.prettifyError(parsed.error) });
  }
  return parsed.data;
};

const queryVectorFor = async (
  env: Env,
  tenant: Tenant,
  query: string,
): Promise<number[] | null> => {
  const embedder = embedderFor(env, tenant.knowledge?.embeddingModel);
  if (embedder === null) {
    return null;
  }
  const vectors = await embedder.embed([query]).catch(() => []);
  return vectors[0] ?? null;
};

const corpusOf = async (store: KnowledgeStub): Promise<CorpusDocument[]> => {
  const summaries = await store.list();
  const documents = await Promise.all(summaries.map(async (summary) => store.get(summary.id)));
  return documents.flatMap((document) => (document === null ? [] : [document]));
};

type SearchBody = z.infer<typeof searchSchema>;

const tagFilterOf = (body: SearchBody): { tags?: string[] } =>
  body.tags !== undefined && body.tags.length > 0 ? { tags: body.tags } : {};

const topKOf = (tenant: Tenant, body: SearchBody): number =>
  body.topK ?? tenant.knowledge?.topK ?? DEFAULT_TOP_K;

const searchInputOf = async (env: Env, tenant: Tenant, body: SearchBody): Promise<SearchInput> => {
  return {
    query: body.query,
    plan: body.plan ?? null,
    topK: topKOf(tenant, body),
    embeddingModel: embedderFor(env, tenant.knowledge?.embeddingModel)?.model ?? null,
    queryVector: await queryVectorFor(env, tenant, body.query),
    ...tagFilterOf(body),
  };
};

const searchDocuments = async (request: Request, env: Env, tenant: Tenant): Promise<Response> => {
  const body = await readSearch(request);
  assertKnownPlans(tenant, body.plan === undefined || body.plan === null ? [] : [body.plan]);
  const store = knowledgeOf(env, tenant);
  const input = await searchInputOf(env, tenant, body);
  const [hits, corpus] = await Promise.all([store.search(input), corpusOf(store)]);
  return json(
    {
      query: input.query,
      plan: input.plan,
      vector: input.queryVector !== null,
      hits: reportHits(hits, corpus, input),
    },
    200,
  );
};

export const isDocumentPath = (pathname: string): boolean => DOCUMENT_PATH.test(pathname);

const handleDocumentById = async (request: Request, target: Target): Promise<Response> => {
  const { env, tenant, documentId } = target;
  const store = knowledgeOf(env, tenant);
  if (request.method === "GET") {
    const document = await store.get(documentId);
    if (document === null) {
      throw new Rejection(404, "not_found");
    }
    return json(document, 200);
  }
  if (request.method === "PUT") {
    return putDocument(request, target);
  }
  if (request.method === "DELETE") {
    return json({ ok: true, removed: await store.remove(documentId) }, 200);
  }
  return json({ error: "method_not_allowed" }, 405);
};

export const handleDocuments = async (request: Request, env: Env): Promise<Response> => {
  const match = DOCUMENT_PATH.exec(new URL(request.url).pathname);
  const tenant = match?.[1] === undefined ? null : await loadStoredTenant(env, match[1]);
  if (tenant === null) {
    throw new Rejection(404, "not_found");
  }
  const documentId = match?.[2];
  if (documentId === SEARCH_ID && request.method === "POST") {
    return searchDocuments(request, env, tenant);
  }
  if (documentId === undefined) {
    const store = knowledgeOf(env, tenant);
    return request.method === "GET"
      ? json(await store.list(), 200)
      : json({ error: "method_not_allowed" }, 405);
  }
  return handleDocumentById(request, { env, tenant, documentId });
};
