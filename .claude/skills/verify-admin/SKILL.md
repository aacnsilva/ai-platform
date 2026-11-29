---
name: verify-admin
description: Verify the admin pages and their API - creating, editing, validating and deleting tenants, the tool registry view, knowledge documents. Use after changing src/admin/tenants.html, src/admin/handle-tenants.ts, src/admin/templates.ts or the tenant schema.
---

# Verify the admin pages

## Run

```bash
npx vitest run --config e2e/vitest.config.ts admin tenant-versions
npx vitest run tests/etag.test.ts tests/tenant-cache.test.ts
```

## What it proves

- Every starting template is a valid tenant as it stands.
- Validate checks a document without saving it and says what is wrong.
- A saved tenant reads back with its defaults filled in and a hash per tool contract, appears in
  the list, and stops answering the moment it is deleted.
- A document cannot be saved under another tenant's address.
- `GET` and `PUT` of a tenant return an `ETag` of the stored document. A `PUT` with
  `If-None-Match: *` over an existing tenant gets 412 `already_exists`; one with an `If-Match`
  that is no longer current gets 412 `conflict`. A `PUT` with neither header saves as before.
- A flood of unknown tenant ids fills only the unknown-tenant cache and never evicts a known tenant.
- The page itself carries no data, and every admin route needs the admin token.
- Deleting a tenant clears its knowledge documents: a tenant re-created under the same id starts
  with none.
- The knowledge search debugger (`POST /admin/api/tenants/:id/documents/search`) returns ranked
  passages with their keyword score, heading, tags and plans; it honours plan and tag
  visibility, refuses an empty query or an unknown plan, and a document whose id is `search`
  is still readable.
- `/admin/api/metrics` says whether the 50,000-row cap cut the window short (`truncated`),
  reports model circuit health (`health`), returns only the filtered tenant's pool when
  `?tenant=` is given, and `?requestId=` finds a stored request by exact id at any age.

## Walk through the page

The tests cover the API. The page needs a person, or a browser script, after any change to it:

```bash
npm run demo
```

Open the printed address with `/admin/tenants` and sign in with the printed token. Then:

1. New tenant, pick "Chat for signed-in accounts", give it an id.
2. Tools: add a fetch tool to a host that is not listed. Save must refuse and name the allowed
   hosts. Add the host, replace the placeholder key in the Document tab, validate, save.
3. The contract shows a hash. Change the tool's description and save: the hash must change.
4. Knowledge: store a document with tags, see it listed with its tags, Inspect it (a read-only
   preview; the form below keeps what you had typed), run Test search with and without a plan,
   then delete it. Storing and deleting happen at once, not on Save.
5. Plans and limits: add a plan, remove it, save.
6. Wording: add a message for `message_cap`, save, reload, and find it still there.
7. Switch tenants with unsaved changes: the page must ask first.
8. Document tab: break the JSON. Save, Validate, Cmd+S and the other tabs must refuse until it
   parses again; the typed text must survive a refused save.
9. Tools: open a tool edit, type in its schema, switch tab and back: the text is still there.
   Save with the edit still open applies it. Tick "A question may carry one image": the largest
   image size appears, already set above zero.
10. Open `/admin/tenants?tenant=<id>`: that tenant opens directly. The dashboard's pool names
    link here.
11. Open the same tenant in two tabs, save in one, then save in the other: the second must show a
    conflict and keep its unsaved changes.
12. Delete the tenant: the page must ask for its id, and the list must drop it.
13. A phone-width window has no sideways page scroll, and the browser console is clean apart from
    the refused save in step 2.

## Rules

- The page edits one working copy of the tenant document. Nothing is applied until Save, and the
  server's validation is the only validation that counts.
- Templates are generic starting points with placeholder values. No real product's settings go in
  `src/admin/templates.ts`.
- Knowledge documents are written the moment they are stored or deleted; they are not part of the
  tenant document, and Save neither applies nor undoes them.
- Deleting a tenant removes its document and clears its knowledge documents. Its sessions,
  counters and metrics stay in their stores.
