# CLAUDE.md

Guidance for anyone — developer or AI session — working in this repo. The
README explains the product and the schema's reasoning; this file is the short
list of things that go wrong if you don't know them.

## Real patient data — read first

The local database and `data/*.xlsx` hold a real dental practice's patient
records: names, national ids, phones, addresses, medical histories.

- Never paste patient rows into commits, issues, PRs, logs or external
  services. Refer to a record by file number, not name.
- `data/*.xlsx` and `.env` are gitignored; keep them that way.
- Test rows you create while checking something must be deleted afterwards.

## Where things live

npm workspaces: `apps/api` (NestJS + TypeORM) and `apps/web` (Angular,
vitest). Search these before reading wider; skip `node_modules`, `dist`.

| Path                                   | What                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `apps/api/src/modules/<feature>/`      | One folder per feature: controller, service, entities, `dto/`                                 |
| `apps/api/src/domain/`                 | `errors/error-code.ts` (`ErrorCode`), `services/persian-text.ts` (`searchKey`), value objects |
| `apps/api/src/application/`            | `AppException`, audit service, policies, ports                                                |
| `apps/api/src/presentation/http/`      | Error filter, decorators, health, validation errors                                           |
| `apps/api/src/database/migrations/`    | Migrations, one file each                                                                     |
| `apps/api/test/*.e2e-spec.ts`          | e2e flows (need `DB_NAME`, see below)                                                         |
| `apps/web/src/app/features/<feature>/` | One folder per page area, mirroring the API modules                                           |
| `apps/web/src/app/core/`               | Guards, interceptors, services, i18n, Jalali dates                                            |
| `apps/web/src/app/shared/ui/`          | `pb-*` primitives (page, page-header, button, text-field, list-toolbar, …)                    |
| `apps/web/public/i18n/fa.json`         | All UI wording                                                                                |
| `ops/deploy/`, `ops/backup/`           | Server install, ship, backup and restore scripts                                              |

Features: auth, users, patients, treatments, tariffs, inventory, labs,
surgery, implants, ortho, registries, stats, import, data-exchange.

## Keeping output small

Run the spec you changed, not the whole suite, and trim long output:

```bash
npm test --workspace=api -- src/modules/inventory          # jest, by path
npm test --workspace=web -- --watch=false --include=src/app/shared/ui/field-errors.spec.ts
npm run lint 2>&1 | tail -30
```

Run the full checks below only once, before pushing.

## Databases

Postgres 17 runs via Homebrew (`brew services start postgresql@17`; `psql` is
in `/opt/homebrew/opt/postgresql@17/bin`), superuser role `dental`.
`npm run db:up` (Docker) is the documented alternative.

| Database               | Holds                                                               |
| ---------------------- | ------------------------------------------------------------------- |
| `patient_book`         | Real records                                                        |
| `patient_book_staging` | Not throwaway either — `.env` may point here                        |
| `patient_book_e2e`     | Throwaway, for `npm run test:e2e`                                   |
| `patient_book_ui_e2e`  | Fake rows only, for the `*-ui-e2e` launch configs (ports 3100/4300) |

**Always pass `DB_NAME` explicitly** for e2e tests and migrations — never rely
on `.env`:

```bash
DB_NAME=patient_book_e2e npm run migration:run
DB_NAME=patient_book_e2e npm run test:e2e
```

The e2e specs skip themselves unless `CI=true` or `DB_NAME` ends in
`_e2e`/`_test`. Keep that guard on any new spec that writes.

## Before you push

```bash
npm run lint          # CI runs this first; includes Prettier on the API
npm test              # API (jest) + web (vitest), no database
npm run build
npm run i18n:check    # also rejects hard-coded Persian text in .ts/.html
npm run icons:check   # a new Material Symbol needs `npm run icons:build --workspace=web`
```

## Branches

Work goes on a branch cut from `dev` and into `dev` by pull request. `main`
only takes a pull request from `dev`, and **merging it deploys to the
clinic**. Neither can be pushed to directly. Commit subjects choose the
version, so prefix them: `feat:` minor, `fix:` patch, `feat!:`/`fix!:` major.

## Releases

A release is a tag `vMAJOR.MINOR.PATCH` on `main`, published as a GitHub
Release. The tag is the version; nothing in the repo is bumped for it, and
the `package.json` versions mean nothing. MAJOR when migrations drop, rename
or rewrite stored data, MINOR for something new staff can do, PATCH for
fixes only. Merging `dev` into `main` makes and ships one, except a MAJOR,
which waits for the Deploy workflow; that ships any release by name, and on
the server it is
`./ops/deploy/ship.sh v1.4.0` (`ops/deploy/README.md`, "Releases").

## Conventions that bite

- **TypeORM relation + id column pairs** (`referralSource`/`referralSourceId`,
  `patient`/`patientId`, …): when the relation object is loaded, `save()`
  takes the join column from it and silently ignores a changed id. On a write
  path, change the id and drop the loaded relation (or don't load it).
- **Edits are versioned.** Updates lock the row and check `expectedVersion`;
  a write path that reads, changes and saves a whole entity must lock it too.
- **Migrations only add within a major version.** New columns are nullable
  or have a default. A drop, a rename or a rewrite of stored data ships a
  release later, as the next major version, so rolling back within one is
  just shipping the previous release (`ops/deploy/README.md`, "Rolling back
  a release").
- **Stock moves only through a movement.** Never write
  `inventory_items.quantity`, its expiry or `inventory_lots.quantity`
  directly: work out the batch changes with `receive`/`take`/`count`
  (`inventory-stock.ts`) and write them with `writeMovement`
  (`inventory-ledger.ts`), so the batches, the stock card and the item's
  cached balance still agree.
- **Errors leave the API as codes** (`ErrorCode`), never prose; the web app
  owns the wording in `public/i18n/fa.json`.
- **Persian text is folded before comparing**: `searchKey` / `loosePersianKey`
  (Arabic ي/ك, ZWNJ, digits). Identifiers are stored as ASCII digits; mobiles
  as `09…`.
- **Statistics live on the statistics page only** (`/stats`, «آمار») — no
  counts, charts or sort-by-frequency lists on the dashboard, settings or
  other pages. The dashboard is the front desk's work: each tile counts a
  list and opens exactly that list.
- **No patient data in `localStorage`.** The access token is in memory only;
  per-session conveniences (recent patients) use `sessionStorage` and are
  cleared on sign-out.
- New web UI composes the `pb-*` primitives in `apps/web/src/app/shared/ui`
  rather than styling its own.
