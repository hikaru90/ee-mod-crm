# ee-mod-crm

The `crm` module of [eigenEnterprise](https://github.com/hikaru90/eigen-enterprise), in its own
repo. It reaches the core only through the vendored SDK (`vendor/eigen-sdk/`, pinned to a `coreApi`
version) and ships as a signed bundle that the core pins in its `modules.lock.json` and loads in
process. Apache-2.0.

A CRM on Attio's model — objects, attributes, records, lists and views, with typed values that keep
their history — over the company's own data. This repo is the engine, every `crm.*` tool, and the
pages (`/m/crm`, a record, the fields), which draw the core's records UI (the kit's table, board,
toolbar and record page) and are clients of the tools only.

## Design

### Data model (schema `mod_crm`, `migrations/0001_init.sql`)

| Table | What | Key columns |
|---|---|---|
| `object` | a kind of record | `slug` (unique, immutable), `singular`, `plural`, `standard` |
| `attribute` | a typed field of an object **or** of a list (a list attribute) | `object_id` xor `list_id`, `slug` (one namespace per object with its lists' attributes, immutable), `title`, `type`, `multi`, `unique`, `required`, `standard`, `locked`, `config` (currency; relation: target object + inverse attribute), `position`, `archived_at` |
| `attribute_option` | select choices, status stages (archived, never deleted) | `attribute_id`, `title` (unique per attribute, case-insensitive), `color`, `position`, `archived_at` |
| `record` | one person, company, deal … | `object_id`, `brain_entity_id`, `anchor_checked_at`, `anchor_error`, `created_at`, `created_by_kind/id` |
| `list` | a process over records of one object | `object_id`, `slug` (unique), `title`, `visibility` (team / private), `shared_user_ids`, `shared_group_ids`, `created_by_kind/id` |
| `list_entry` | a record in a list (once per list) | `list_id`, `record_id`, `created_by_kind/id` |
| `value` | typed values with history | `attribute_id`, `record_id` xor `entry_id`, one of `text_value` / `number_value` (+ `currency_code`) / `date_value` / `bool_value` / `option_id` / `member_id` / `ref_record_id`, `unique_key`, `active_from`, `active_until` (null = current), `set_by_kind` (member / ai / system), `set_by_id` |
| `view` | a saved table or board over an object or a list | `object_id` xor `list_id`, `title`, `kind`, `filter` (Attio JSON), `sorts`, `group_by`, `columns` (slug + width), `sum_attribute` (a board's column totals, `0002_view_sum.sql`), `visibility` (shared / personal), `owner_id`, `position` |
| `note` | markdown on a record | `record_id`, `title`, `body`, `created_by_*`, `updated_by_*` |

Current values of a unique attribute are unique (`value_unique_current`: `attribute_id, unique_key`
where `active_until IS NULL`). Deleting a record deletes its values, entries, notes and every relation
value pointing at it.

### Objects and attributes

- **Standard objects** (`standard.ts`, seeded by `seed.ts` when the module starts and before the first
  tool call; idempotent, never changes what a company edited; a standard view deleted later is not
  brought back): People (`name`, `email_addresses` multi unique, `phone_numbers`, `job_title`,
  `company`, `description`, `linkedin`, `deals`), Companies (`name`, `domains` multi unique,
  `description`, `categories`, `team`, `deals`, `linkedin`), Deals (`name`*, `stage`* status Lead / In
  progress / Won / Lost, `owner` member, `value` currency EUR, `close_date`, `associated_company`,
  `associated_people`). Views: All people, All companies, All deals, Deals by stage (board).
- **Custom objects** are data-ready (`store.addObject`); there is no tool to create one yet.
- **Types**: text, number, currency, date, checkbox, select, status, member, relation, email, phone,
  url, domain; `ai` is reserved (refused for now). `domain` is Attio's: a domain, host, URL or address
  normalised to its registrable domain; a unique domain attribute refuses free-mail domains. How each is
  written and stored: `values.ts`.
- **Relations** are pairs (Attio's relationship attributes): creating one creates its inverse on the
  other object; cardinality from its own side (`many_to_one` = this holds one, the other side many:
  People.company ↔ Companies.team). Every write keeps both sides in agreement; when the other side
  holds one value, the record it pointed at lets go on both sides (`write.ts`).
- Attributes and options are **archived, never deleted**; the attributes that name or key a record
  (`name`, `email_addresses`, `domains`) cannot be archived. Slugs and types never change.

### Values: who set them, and a member's value wins

Every write ends the current value (`active_until`) and adds the new one with who set it: `member` (a
person, also through their assistant), `ai` (an AI co-worker or an agent), `system` (the CRM itself,
e.g. linking a person to their company). **The AI and the system never overwrite or remove a value a
member set**: such an attribute is left as it is and reported in `kept`. They may add to a several-value
attribute. Unchanged values stay as they are (their history and author too).

### Records

- People are keyed by email address, Companies by domain (unique attributes). `crm.record_create` with
  `matchOn` is find-or-create.
- A person with an address at a company domain (structure: the address's registrable domain, free
  mail excluded by the SDK's fixed list) whose `company` is empty is linked to the Company holding that
  domain, created by the system when missing (Attio does the same).
- **Brain anchoring** (`anchor.ts`, the module's tick, 50 records a run): a record is the brain entity
  one of its identifiers keys (`brainEntitiesOf(ctx).entityByIdentifier`, read as the company owner);
  its other identifiers no entity holds are attached to that entity. Two identifiers keying two
  entities is recorded as a conflict on the record (the brain's dedupe decides). Records are checked
  when new or when their identifiers change, and again after a day.
- **Merge**: several-value attributes are combined, empty one-value attributes take the other's value,
  entries (the kept record's win per list), notes and relations move, the other record is deleted.
  When the two are anchored to different brain entities, an admin merges them and the entities merge
  too (`brain.entity_merge` as that admin); a member is refused.

### Lists, entries, views

- A list is over one object; one record sits in a list at most once, and in as many lists as needed.
  A pipeline is a list created with `stages`: a status list attribute `stage` (or `list_stage` when the
  object has a `stage` of its own) plus a table view and a board view by stage.
- List visibility (Contacts' model, on the list): `team` (every member) or `private` (its creator,
  admins, and the people and member groups it is shared with). Records are company-wide, as in Attio.
  List settings and list attributes: its creator or an admin. Object attributes: admins.
- Views: table or board (a board needs `groupBy`, a one-value select or status attribute, and may sum a
  one-value number or currency attribute per column: `sumAttribute`; the standard deals board sums the
  value), Attio filter, sorts, columns with widths; `personal` (its owner only) or `shared` (everyone
  who sees the list; only the owner or an admin changes who sees it or deletes it).
- `crm.members_list`: the members a member attribute can name, with names as the viewer may see them
  (the pickers; an agent writing a deal owner).

### Query (`query.ts` → `evaluate.ts` in memory, `sql.ts` in Postgres)

Attio's filter syntax: `{ "$and": […] }`, `{ "$or": […] }`, `{ "$not": {…} }`, conditions keyed by
slug, a bare value is `$eq`, several keys or ops are all of them, a condition on a several-value
attribute holds when any value matches. Ops: text-like `$eq $in $contains $starts_with $ends_with
$not_empty` (case-insensitive); number, currency, date `$eq $in $lt $lte $gt $gte $not_empty`; checkbox
`$eq` (no value = false); select, status, member, relation `$eq $in $not_empty` (option id or exact
title; `"@me"`; record id); `created_at` `$lt $lte $gt $gte`. Sorts: one-value text, number, currency,
date, checkbox, select/status (stage order) and `created_at`; empty last; ties by newest record, then
id. `limit` 1–500, `offset`, `total`. Both stores pass one contract spec (`store-contract.ts`).

### Computed attributes (`signals.ts`, no model)

From the core's interaction ledger, one `interactionsOf(ctx).summary(addresses)` call per page. A
person's addresses are their email addresses; a company's are its team's (People on `team`).

- `last_interaction` (latest), `next_meeting` (earliest upcoming), `interactions_30d`, `interactions_90d`
  — touches: one per exchange per address of the record (the ledger's exchange count for a one-address
  person; a mail to three people at Acme is three touches with Acme);
- `strength`, 0–100 with a band: recency r = 0.5^(days since last / 30), frequency f = min(1, ln(1 +
  touches in 90 days) / ln 31), two-way w = 1 with a meeting or touches both inbound and outbound, else
  0.5; strength = round(100 × (0.5 r + 0.5 f) × w); bands none 0, weak < 25, good < 50, strong < 75,
  very_strong;
- `knows_best`: members by touches (then the latest), at most three, names through privacy mode.

They are columns like any other, but have no history and cannot be filtered or sorted on (see Gaps).
`created_at` is computed from the record and filters and sorts.

### Events

`crm.record_created` `{ recordId, object, by, reason?, personId? }`, `crm.record_updated` `{ recordId,
object, attributes: slugs, by }`, `crm.stage_changed` `{ recordId, object, listId, list, entryId,
attribute, from: { optionId, title } | null, to, by }` (a status attribute on the record or on a list
entry), `crm.list_entry_added` `{ listId, list, entryId, recordId, object, by }`. Co-workers subscribe
to them; there is no automation engine here.

### Plan gate and privacy

- `planOf(ctx)`, feature `crm`: every write refuses with the plan's `plan_limit`. Reads and the CSV
  export work while the company has CRM data (a downgrade deletes nothing) and refuse when it has none.
  Self-hosted companies have no plan: everything is included.
- Member names (member values, who set a value, knows best, list shares, view and note authors) go
  through `privacyOf(ctx).forViewer(<the person asking>)`; removed members read as the directory's
  former-member label.
- When a member leaves (`lifecycle.memberRemoved`): their personal views go, list shares drop them,
  member values naming them end (history keeps the id).

### Gaps (what the core would add)

1. **Creating a brain entity.** `brainEntitiesOf(ctx)` finds and attaches; it cannot create. A record
   whose addresses no entity holds stays unanchored until the brain meets them (mail with a display
   name creates one through the intake). Core: `brainEntitiesOf(ctx).ensure(kind, identifier, label)`.
2. **The ledger by domain and by address set.** `summary` is per address: a company's touches are its
   team's addresses only (not every address at its domain), and an exchange reaching two addresses of
   one record counts twice. Core: `summaryOf(addressSets | domains)` that counts each exchange once
   per set.
3. **Filtering and sorting by computed attributes.** The ledger lives in the core's tables and cannot
   be joined with `mod_crm`; strength or last interaction can be shown, not filtered or sorted. Core: a
   per-address aggregate the module may read in SQL, or interaction events the module could keep its
   own rollup from.
4. **The events in the core's catalog.** `published/shell.ts` declares the four events; the core needs
   its byte copy at `contracts/sdk/official/published/crm/shell.ts` (as every module's) before the emits
   are accepted.
5. **The icon.** `published/shell.ts` names lucide `handshake`, which the core adds to `SHELL_ICONS`
   and `src/lib/shell/module-icon.ts` with the byte copy (every other icon is another module's).
6. **The page actions in the core's ui-parity map** (`src/lib/kernel/ui-parity.ts`): listed under Pages.
7. **The records kit:** several-value email, phone, url and domain attributes are shown and edited as
   one comma-separated text (the kit's email/phone/url hold one value); a value change has no timeline
   kind (the record page lists them under "Changes" beside the timeline).

## Pages

`release.json` mounts `/m/crm` (`kind: page`); the sidebar entry is `published/shell.ts` `routes.page`.
The pages draw the core's records UI (`eigen-sdk/official/ui`: `RecordsToolbar`, `RecordsTable`,
`RecordsBoard`, `RecordPage`, `RecordTimeline`, `RecordLists`, `RelatedRecords`) and run one `crm.*`
tool per action as the signed-in member (`ui/page-server.ts`); the browser calls the actions with one
JSON `payload` field (`ui/client.ts`). `ui/mapper.ts` maps the tools onto the kit both ways (the kit's
attribute id is the CRM slug; the kit's FilterClause / SortClause / ViewState ↔ the Attio filter and
saved view; conditions the filter bar cannot show stay part of the view as written); `ui/activity.ts`
builds the record's activity. Strings: `messages.ts` (en, de). The plan gate: a load whose reads refuse
with `plan_limit` shows "The CRM is part of Professional" with the way to Settings → Members (where the
plan lives); an action refused so shows the same, never a crash.

| Route | What | Actions → tool |
|---|---|---|
| `/m/crm` (`?object=`, `?list=`, `?view=`) | Records (People, Companies, Deals) and Lists on the left, "New list"; the object's records or the list's entries with the saved views, filter/sort/fields, table or board, paging, edits in place, board moves, "New" (`c`), bulk add to list / remove from list / delete, CSV import (map each column, check, import) and export | `query` → `crm.records_query` (read), `searchRecords` → `crm.records_search` (read), `recordCreate` → `crm.record_create`, `recordUpdate` → `crm.record_update`, `entryUpdate` → `crm.list_entry_update`, `recordDelete` → `crm.record_delete`, `entryAdd` → `crm.list_entry_add`, `entryRemove` → `crm.list_entry_remove`, `viewCreate` → `crm.view_create`, `viewUpdate` → `crm.view_update`, `listCreate` → `crm.list_create`, `importCsv` → `crm.import_csv`, `exportCsv` → `crm.export_csv` (read) |
| `/m/crm/<object>/<recordId>` | the record page: fields in place, highlights (last interaction, next meeting, touches in 30/90 days, strength as its band with the facts — "Strong · 12 touches in 90 days, last 3 days ago" —, who knows them best with their touches), Activity (notes and stage changes; every other value under Changes), Notes, Lists with the stage there and "Add to list", Related records, Delete | `recordUpdate` → `crm.record_update`, `recordDelete` → `crm.record_delete`, `entryAdd` → `crm.list_entry_add`, `searchRecords` → `crm.records_search` (read), `noteAdd` → `crm.note_add`, `noteEdit` → `crm.note_edit`, `noteDelete` → `crm.note_delete` |
| `/m/crm/attributes` (`?object=`, `?list=`) | the fields of an object (admins) or a list (its creator, admins): add (any type, choices or stages, currency, relation with its other side), rename, require, archive/restore; choices and stages: add, rename, recolour, reorder, archive/restore | `attributeCreate` → `crm.attribute_create`, `attributeUpdate` → `crm.attribute_update`, `attributeArchive` → `crm.attribute_archive` |

## Layout

| Path | What |
|---|---|
| `release.json` | `id`, `version` (semver), `coreApi` (range), `mounts` (`/m/crm`, a page) |
| `official.ts`, `manifest.ts`, `live.ts` | the module definition (tools, start: seed + anchoring tick, memberRemoved), its manifest, its wiring to the SDK context |
| `tools.ts` | every `crm.*` registry tool and the plan gate |
| `routes/`, `components/`, `ui/`, `messages.ts` | the pages (see Pages), their components, the mapper onto the kit, the page server and client helpers, the strings |
| `types.ts` | the model, the store contract, tool and event names |
| `standard.ts`, `seed.ts` | the standard objects, attributes and views, and seeding them |
| `values.ts`, `write.ts` | typed values; how a write becomes value changes (member's value wins, two-sided relations) |
| `query.ts`, `evaluate.ts`, `sql.ts` | Attio filters → QueryAst → in memory / SQL |
| `hydrate.ts`, `signals.ts` | records on the wire; the computed attributes from the ledger |
| `anchor.ts` | anchoring records to company-brain entities |
| `csv.ts` | CSV in (the Contacts parser) and out |
| `db-store.ts`, `memory-store.ts`, `store-contract.ts` | the two stores and their one contract spec |
| `migrations/` | the module's own schema |
| `published/shell.ts` | blurb and events for the core's shell |
| `vendor/eigen-sdk/` | the SDK, copied from the core; `.sdk-version` = `coreApi`, `.sdk-commit` = the core commit |
| `scripts/check-imports.mjs` | only the SDK, own files and npm packages declared in `package.json` may be imported |

## Run the gate

```sh
npm ci
npx playwright install chromium   # once: component tests run in a real browser
npm run gate                      # check:imports + check:types (svelte-check) + test; no core checkout needed
```

`npm run gate` is what the `gate` workflow runs on every push to `main` and every pull request.

Tests: `*.spec.ts` run in node (`unit`), `*.svelte.spec.ts` render real Svelte in Chromium
(`components`, vitest-browser-svelte). The UI kit (`eigen-sdk/official/ui`) works in both: its core
components come vendored, and the island shims (`$app/forms`, `$app/state`, …) resolve to their vendored
implementations (tsconfig `paths`, the vitest alias from the kit's `manifest.json`), as the module build
maps them. A test that needs an island host sets one or `vi.mock`s the shim.

The Postgres specs (`*.pg.spec.ts`) need a database: the core's test Postgres (`npm run db:up` in an
eigen-enterprise checkout, migrated with `npm run db:migrate`) is the one they are written against.

```sh
DATABASE_URL=postgres://eigen:eigen@localhost:5433/eigen npm run gate
```

Allowed imports: `./…` inside this repo, the SDK as `eigen-sdk/…` (`eigen-sdk/official`,
`eigen-sdk/official/test-kernel`; tsconfig paths, the vitest alias and the release build resolve it to
`vendor/eigen-sdk/`; never a relative path into `vendor/`), `node:*`, packages in `package.json`, and
the island shims the module build provides (the SDK's `island-shims.json`). Never `$lib/*`, never
another module: use its port or embed. npm packages must be ones the core also ships, at the core's
range: the bundle resolves them from the core at runtime.

There is no dev server. To see the module running, release it and let the core pin it (below).

## Release

The tag is the release, and its version is `release.json`'s `version`.

1. Bump `version` in `release.json`, commit, push, and let the `gate` workflow pass.
2. `git tag v<version> && git push origin v<version>` (the tag must equal `v` + `release.json` `version`).
3. `.github/workflows/release.yml` runs the gate, checks out the core at `.sdk-commit`, builds the
   bundle with the core's own `scripts/module-release.sh` (the same build and reproducible pack the
   core uses), signs `SHA256SUMS` with the release key (`EE_RELEASE_SIGNING_KEY`), verifies the
   signature against the key the core's `ee/install.sh` embeds, and publishes `crm-<version>.tar.gz`,
   `SHA256SUMS` and `SHA256SUMS.sig` as a GitHub release of this repo (never marked "latest").
4. The release notes carry this version's `modules.lock.json` line. The core ships it once that line
   is in the core's `modules.lock.json`; until then boxes keep the version the core pins.

Repo secret: `EE_RELEASE_SIGNING_KEY` (the release key, never logged). The core repo is public, so the
build checks it out without a token.

## Re-vendor the SDK

From an eigen-enterprise checkout at the core version you target:

```sh
node scripts/sdk-vendor.mjs /path/to/ee-mod-crm
```

It replaces `vendor/eigen-sdk/` and rewrites `.sdk-version` and `.sdk-commit`. It also copies the core
sources the UI kit re-exports (and their imports) under `official/ui/core/`, compiles the few core
messages they use, and fails, naming the import, if the kit would reach server code or more than a
bounded set of files. The packages in that `manifest.json` must be in `package.json` at the core's
range. Run the gate, commit the result, and raise `coreApi` in `release.json` when the module starts
using something newer. The release build uses the core at the new `.sdk-commit`.
