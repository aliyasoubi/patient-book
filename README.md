# Dentixo — سامانه هوشمند مدیریت مطب دندانپزشکی

A practice management system for a dental clinic — patient records, implant and
ortho registers, and the follow-ups after surgery (پیگیری‌ها, once the surgery waiting list)

**Stack:** NestJS 11 · Angular 22 · Angular Material 22 (Material 3) · PostgreSQL 17 · TypeORM

---

## Quick start

```bash
npm install
```

```bash
cp .env.example .env
```

Start PostgreSQL, then create the schema and seed the treatment catalogue plus
the first administrator:

```bash
npm run db:up && npm run migration:run && npm run seed
```

Run both apps:

```bash
npm run dev
```

| Service            | URL                              |
| ------------------ | -------------------------------- |
| Web app            | http://localhost:4200            |
| API                | http://localhost:3000/api        |
| Database readiness | http://localhost:3000/api/health |
| API docs (Swagger) | http://localhost:3000/api/docs   |

Swagger is registered only when `NODE_ENV` is not `production`, so the schema of
the patient API is not published from a live deployment.

Sign in with the credentials from `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD`.
The first administrator is required to replace the seed password before the API
will allow access to patient data. Production seeding rejects missing, short, or
placeholder passwords.

### Running Postgres without Docker

Homebrew works just as well, and is the better option on a network that cannot
reach Docker Hub:

```bash
brew install postgresql@17 && brew services start postgresql@17
```

```bash
createuser -s dental && createdb -O dental patient_book
```

Only one of the two can hold port 5432. Stop the other first
(`brew services stop postgresql@17`, or `docker compose down`), or give the
container a different host port with `DB_PORT`.

### Importing an existing register

The importer reads an Excel workbook and is intended for practices migrating off
a spreadsheet. Place the file at `data/patients-source.xlsx` — the `data/`
directory is gitignored — and run:

```bash
npm run import
```

Nothing is discarded and nothing is invented: unparseable values are kept
verbatim and surfaced for review rather than being guessed at or dropped.
Re-running against a populated database is refused unless `--force` is passed.

On a deployed server the same importer runs inside the API container —
`./ops/deploy/import.sh workbook.xlsx`, see [ops/deploy/README.md](ops/deploy/README.md).

### Exporting and correcting from Excel

Two more terminal tools cover the rest of the Excel round-trip. They are
deliberately **not** in the web app: a whole-register export is a bulk PII
extract, and a bulk correction rewrites clinical records, so both stay on the
machine that already holds the database credentials, run by the person who
has shell access to it, and both are written to the audit log as `cli:<user>`.

```bash
npm run export -- [patient-book.xlsx]        # snapshot the register (default: patient-book-<date>.xlsx)
npm run reconcile -- workbook.xlsx           # preview: print every field that would change
npm run reconcile -- workbook.xlsx --apply   # write exactly those changes
```

`reconcile` matches sheet rows to existing records by file number or register
number and never creates one — that is `import`'s job — so a workbook fed into
an empty register reports every row as unmatched. Nothing is written without
`--apply`, and each change is still checked against the record's current value
and version, so anything edited in the app since the workbook was exported is
refused rather than overwritten. The usual workflow is export → edit in Excel →
preview → apply.

On the VPS the same tools run inside the API image:

```bash
./ops/deploy/export.sh [output.xlsx]
./ops/deploy/reconcile.sh workbook.xlsx [--apply]
```

### Loading the stock workbook

The inventory starts from the practice's own stock workbook («موجودی انبار»):
an implant sheet per system, healing caps, abutments, grafts and membranes,
and the general store's nine categories side by side — mapped onto the
app's twelve standard categories, so the workbook's layout does not outlive
it. Like the register import it runs once, from the terminal, into an empty
inventory:

```bash
npm run import:inventory -- path/to/workbook.xlsx            # preview: nothing is written
npm run import:inventory -- path/to/workbook.xlsx --apply    # write it
```

Items arrive in the standard shape every item takes: `name` the product,
`brand` its maker as the brand list in `inventory-catalog.ts` spells it, and
`spec` the size or shade — «کامپوزیت · 3M · A1 Z250» becomes «کامپوزیت
Filtek Z250 · 3M · A1», «کا فایل 25» becomes «کا فایل · #25», `Supe Line`
becomes SuperLine (`import/standardize.ts`). The app applies the same brand
list and size format to every item saved, so «دنتیوم» is stored as Dentium
and `4.1 - 10` as `4.1x10`, and the form suggests brands in any spelling and
the sizes a product already comes in.

The preview needs no database. It lists every rename, every item it found and
everything it had to interpret, to check on the shelf: a hand-typed sheet total that
disagrees with its rows, a diameter Excel had turned into a date («6/5» → 6.5),
an expiry with only a year, a row with no quantity, a product listed on two
rows (merged, the counts added). An unreadable quantity or date goes into the
item's notes as written; the sheet's prices, whose units vary row to row, are
kept there too. The layout is spelled out column by column in
`inventory-workbook.mapper.ts` and every header is checked, so a workbook whose
columns have moved is refused rather than read askew. `--apply` refuses an
inventory that already holds items: after the first load, stock is kept in the
app.

---

## Why the schema looks like this

Three characteristics of paper dental registers drove the data model. They are
worth understanding before changing the import or the entities.

### Registers use independent numbering that collides

The implant and orthodontic books each run their **own** `شماره پرونده`
sequence. Those sequences overlap numerically with the main patient file
numbers while referring to entirely different people, and numbers get reassigned
as old books are retired.

Joining the registers to patients on their number would therefore mislink
records. The import matches **by name** instead, and stores each register's
number in its own `registryNo` column with no foreign key to `patients.fileNo`.
Every link records how it was established (`exact`, `fuzzy`, `manual`,
`unmatched`), and unmatched rows stay visible in the UI rather than being
attached to a plausible guess.

`PatientNameMatcher` owns this rule, including its refusal to choose between two
patients who share a name.

A patient has **one implant file**. The API refuses opening, linking or
restoring a second one for them (`ERR_IMPLANT_CASE_EXISTS`, naming the file
they have), and the import leaves a second row its name matches unlinked, with
a warning, for staff to settle. An archived file no longer counts. The
database holds to it as well: a unique index on `implant_cases."patientId"`
over files that are not archived.

### The surgery list quotes register numbers, not patient files

Surgery queue rows reference the **implant register** number. Because those
numbers are reused over time, a row can name a different person than the
register's current holder. Such rows are flagged `hasNameMismatch`, and the app
asks staff to confirm identity before operating rather than silently attaching
the row to whoever holds the number today.

A row is written _after_ the surgery — it is a log, not a booking list — and
is one of two **kinds**: an implant placement, which carries the register
number, the brand and the cover; or an extraction, which carries only the tooth.
What both owe the patient is a **follow-up**: the check at which an implant is
planned (two months after an extraction), or the prosthesis (three after an
implant). It is chosen as _months after the surgery_ and resolved by the API to
a date on the Jalali calendar; the status the screens show is the follow-up's,
and a switch on the card marks it done. One pure module
(`apps/api/src/modules/surgery/follow-up.ts`) defines the windows the list
filters by — every open one, this week, this month, next month, overdue — and
the dashboard counts the coming week from the same definition, so the two never
disagree. The imported sheets' free-text «تاریخ پروتز» (a bare month name) was
converted into this model by the `BackfillSurgeryFollowUps` migration; what is
left of it is a small, clearly marked wrapper —
`apps/api/src/modules/surgery/legacy-prosthesis-due.ts` lists the handful of
places to delete together once every deployment has run that migration.

Adding a row offers the implant book's next unused number; saving with a number
the book does not know yet opens that register entry, so the book and the list
never drift apart (three imported rows quote what are plainly patient file
numbers — exactly the mix-up this prevents).

### Lab work is a case with trips, not a status

A crown or a set of laminates goes to the lab and back several times — the
impression, a resin or frame try-in, now and then a correction or a remake.
The practice's sheet folded _why_ it went and _where it is_ into one status
column; here they are apart. A `lab_cases` row is the work, and each
`lab_case_trips` row is one trip with its reason (`ارسال قالب`, `ارسال رزین`,
`ارسال فریم`, `اصلاح`, `تکرار`, …), the day it left, the lab's turnaround and
the day it came back.

Where the work is now — at the lab, back at the clinic, delivered — is never
stored: it follows from whether a trip is out and whether `deliveredAt` is
set, and a partial unique index allows a case only one trip out at a time.
Those three places are the lab board's columns, and also whose move it is:
the lab's, the front desk's (book the patient), nobody's. A case moves only
through four audited commands — receive, send, deliver, undo — each of which
refuses a case that someone else has already moved. One pure module
(`apps/api/src/modules/labs/lab-stage.ts`) decides when a trip is overdue, for
the board and the dashboard alike.

Implant crowns travel with impression copings and analogs that belong to the
clinic. A case keeps owing them — on the board, even after delivery — until
someone marks them returned.

A case is one prescription to the lab, so it can hold a jaw's crowns,
laminates and implant crowns together — one impression, one set of trips, one
fitting. As on a lab's own prescription chart, each tooth names its own work:
a `lab_case_teeth` row per tooth (FDI number and work type, one kind of work a
tooth). The case's `workTypes` and `teethFdi` are read off those rows on every
save, for the card and the search. Night guards and SX are made per jaw and
carry a jaw instead of teeth; work that genuinely travels apart — another lab,
another schedule — is a case of its own.

### Stock is a ledger of batches, not a number

An item's quantity is never edited. It is the sum of its batches
(`inventory_lots`) — each a lot number, an expiry and how many are left — and
a batch changes only through a movement: a delivery (ورود), a use (مصرف), a
discard (دورریز) or a count (شمارش). Each movement writes one line per batch
it touched on the item's stock card (`inventory_movements`), with who
recorded it and the balance it left, in the same transaction as the new
balance (`inventory-ledger.ts`). The card is the stock's audit trail; a wrong
line is put right with a count, never rewritten. Nothing may leave a shelf —
or a batch — that does not hold it, so a balance that disagrees with the
shelf is corrected by counting it, not by going negative.

- **A delivery** joins the batch with the same lot and expiry, or opens a new
  one. The expiry is stored as printed — `2028/07` from an imported pack,
  `1407/05` from an Iranian one, told apart by the year — and a month-only
  date runs to the end of that month, as GS1 labels define it.
- **A use or a discard** comes out of the first-expiring batch, across as
  many as it takes, unless the batch is named. For implants, grafts and
  membranes the form names it — never an expired one unless picked by hand —
  and a use names the patient, picked by name: the line then links the batch
  to the patient, which is what a recall is traced through. An implant's use
  is one implant into one tooth (`ERR_INVENTORY_IMPLANT_ONE_TOOTH` otherwise),
  must name the patient and the tooth — picked on the same tooth chart as a
  follow-up and a lab case — and goes into their implant file (a
  new one if they have none) as one surgery row for the day, with the teeth,
  the system and the prosthesis due in three months. Further implants for
  that patient the same day join the day's row rather than writing their
  own. Each use's stock card line keeps its teeth and names the row, and the
  row lists its implants from those lines — tooth, box, size, lot and the
  use's note — on the follow-up card, its form and the patient's page.
  Undoing a use takes its implant off that list and its teeth off a row the
  stock wrote (a row written by hand keeps its own); the row is archived
  once no implant stands on it, and with it the implant file the stock
  opened alongside, when nothing else is filed there.
- **A count** takes what is missing from the first-expiring batches and adds
  what is found to the last to arrive — except for implants, grafts and
  membranes, whose extra comes in as a delivery with its lot. The count sheet (`/inventory/count`)
  counts a whole shelf at once and sets each item's reorder level beside its
  count; it is saved whole or not at all.

The item keeps its balance and its first-expiring batch's date as a cache, so
the list, its filters and the dashboard read one table. The list answers
three questions — what to order (at or under the minimum staff set), what
has run out, and what expires within 90 days — and the dashboard counts the
first and last with the same SQL (`inventory-stock.ts`). The order list
(`/inventory/order`) is the first of those, by brand, each with a quantity
that brings it back to twice its minimum, copied as text for the supplier.
An item with no minimum is never "to order" at zero: plenty of sizes stay on
the list unstocked. One active row per product (category, name, brand and
size, Persian-folded) keeps a product's stock from splitting across two rows.

Material consumption is read straight off the stock card: the statistics
page's consumption tab (`/stats?tab=consumption`) lists every item used in
the last 6 or 12 Jalali months, one column a month, in the item's own unit —
a box and a cartridge are never added together. Discards are waste, not
use, and an undone use leaves the card, so neither counts. Months are cut on
the clinic's clock (`material-consumption.ts`). A month before the first
stock line shows «—», unknown rather than zero, and the monthly average to
order by counts complete months only, leaving out the running month and the
one recording began in.

### Dates are free-form Jalali, and often imprecise

Handwritten birth dates arrive as a bare year, a year and month, a full date, or
a two-digit year — and a fraction are simply impossible. Padding a bare year to
`۱۳۶۸/۰۱/۰۱` would invent a birthday nobody recorded, so each date is stored
three ways:

- `birthDate` — the parsed Gregorian date, for sorting and filtering
- `birthDatePrecision` — `day` / `month` / `year`
- `birthDateRaw` — exactly what the source said

The UI renders each at its true precision. Values that cannot be parsed at all
are kept verbatim and surfaced as a review item on the patient's record.

---

## Persian text handling

Persian data mixes Arabic and Persian codepoints for letters that read
identically (ي/ی, ك/ک), uses three different digit sets, and relies on a
zero-width non-joiner that carries meaning. Two normalisers live in
`apps/api/src/domain/services/persian-text.ts` and they are **not** interchangeable:

- **`normalizeForDisplay`** — for anything stored and shown back. Repairs
  keyboard artefacts only. A patient who writes their name «آزمون» gets «آزمون»
  back, not «ازمون».
- **`normalizePersian` / `searchKey`** — for the search column. Deliberately
  lossy, so آ and ا, ة and ه, ي and ی all collapse together.

This means a receptionist can type `كريمي` (Arabic keyboard), `کریمی` (Persian),
or `۰۹۱۲…` (Persian digits) and find the same records. Search runs against a
denormalised `searchText` column backed by a **`pg_trgm` GIN index** — Postgres
ships no Persian full-text dictionary, so trigram similarity is what makes
partial Persian name search work.

**Identifiers are stored in one digit script.** A Persian keyboard emits
`۰۹۱۲…` for what the receptionist reads as `0912…`. File numbers, register
numbers, national ids and phone numbers are folded to ASCII digits at the API
boundary (`identifier` / `optionalIdentifier` in `patient.dto.ts`) _before_
validation, so the same number can never exist in the database in two
spellings. The Angular forms fold as well so what a field accepts is exactly
what the API accepts, but the API is the side that decides.

National IDs are validated by their check digit, not just their length.

---

## Architecture

The API is layered so that the rules of the practice do not depend on the
framework, the database, or the file format the data arrived in.

```
apps/api/src/
├── domain/              Pure TypeScript. No @nestjs/*, no typeorm, no I/O.
│   ├── errors/          ErrorCode + DomainError
│   ├── model/           enums, DataIssue
│   ├── value-objects/   JalaliDate, NationalId, MobileNumber, LandlineNumber
│   └── services/        Persian folding, attribute classifiers, name matcher
├── application/         Use cases, ports, cross-cutting services
│   ├── errors/          AppException — the one place codes meet HTTP statuses
│   ├── ports/           WorkbookPort and friends
│   └── services/        AuditService
├── infrastructure/      Adapters: TypeORM entities, the ExcelJS reader
├── presentation/http/   Controllers, filters, decorators, HTTP DTOs
└── modules/<feature>/   A feature's own application / infrastructure /
                         presentation pieces, kept together
```

Shared concerns live in the top-level layers; a feature's own code stays in its
folder rather than being scattered across four directories.

### What this buys

**The domain is testable without a database.** `JalaliDate`, `NationalId` and
`PatientNameMatcher` are plain classes; their tests need no container and no Nest
testing module.

**Identifier rules live in one place.** `NationalId`, `MobileNumber` and
`LandlineNumber` own the parsing, padding and check-digit rules; the import
path constructs them, and the request DTOs validate with the same functions
after folding digits. The patient write path itself still assigns validated
strings rather than value objects — the guarantee is "nothing reaches a write
without passing the domain's rule", not "the persistence layer cannot be
handed a string".

**Ports keep the import honest.** `ImportWorkbookUseCase` depends on
`WorkbookPort` — "rows of text" — not on ExcelJS. The mapping rules are tested
against plain arrays.

### Errors: codes, not sentences

The API never returns prose to be shown to a user. Every failure is a stable
code plus the values needed to render it:

```json
{
  "statusCode": 409,
  "code": "ERR_FILE_NUMBER_TAKEN",
  "params": { "fileNo": "10001" },
  "message": "File number 10001 already exists",
  "path": "/api/patients",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

`message` is English, for logs and for anyone reading the API directly. The
client renders `code` and `params` in whatever language it speaks. Validation
failures arrive the same way, keyed by field path:

```json
{
  "code": "ERR_VALIDATION_FAILED",
  "fieldErrors": {
    "fileNo": [{ "code": "matches", "params": {} }],
    "nationalId": [{ "code": "nationalId", "params": {} }]
  }
}
```

This is also why `dataIssues` on a patient record stores codes rather than a
Persian sentence frozen into the database at import time.

### Data model

| Table                  | Purpose                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `patients`             | The main register. Soft-deleted, never destroyed.          |
| `treatment_types`      | The procedure catalogue, seeded from code.                 |
| `patient_treatments`   | Join, with room for a date and note.                       |
| `referral_sources`     | نحوه آشنایی, deduplicated on its Persian-folded form.      |
| `implant_cases`        | Implant register — **its own numbering**.                  |
| `ortho_cases`          | Ortho register — **its own numbering**.                    |
| `surgery_queue`        | Second-stage surgery list, linked to the implant register. |
| `labs`                 | The labs work is sent to; managed in Settings.             |
| `lab_cases`            | One piece of lab work for one patient, until it is fitted. |
| `lab_case_teeth`       | Each tooth of a lab case and the work it gets.             |
| `lab_case_trips`       | Each trip of a case to the lab and back.                   |
| `inventory_items`      | One product on the shelves and its balance.                |
| `inventory_lots`       | Its batches: lot number, expiry, how many are left.        |
| `inventory_movements`  | Its stock card: each batch's deliveries, uses and counts.  |
| `appointments`         | The appointment book: one visit, its day, hour and length. |
| `dentists`             | Who visits are booked with; not the staff accounts.        |
| `appointment_settings` | One row: how many dental units the clinic has.             |
| `users`                | Staff accounts.                                            |
| `user_sessions`        | Each signed-in browser: where from, when last active.      |
| `audit_logs`           | Append-only record of who changed what.                    |

### Security

- Short-lived JWT access tokens are held in browser memory, while refresh tokens
  use `HttpOnly`, `SameSite=Strict` cookies (`Secure` in production). Patient
  sessions are therefore not persisted in `localStorage` and are not readable by
  browser JavaScript.
- Each sign-in is a row in `user_sessions`, named by both tokens and checked on
  every request. The account page («حساب کاربری») lists them — an administrator
  sees every account's — and ends any one at once. Signing out ends only that
  browser's session; a password change or reset, or deactivation, ends all of
  the account's (`endAllSessions`, which also bumps the user's `tokenVersion`).
  Seeded administrators must change their initial password before they can
  access patient endpoints.
- Every endpoint requires authentication by default; opting out is explicit
  (`@Public()`), so a new controller cannot accidentally expose patient records.
- Roles: `admin` · `dentist` · `receptionist` · `viewer`. The frontend hides what
  a role cannot do; the API re-checks every request regardless.
- Login is rate-limited to 5 attempts per minute, per client address. Unknown
  usernames and wrong passwords return the same message and run the same bcrypt
  comparison, so the response leaks neither existence nor timing.
- `TRUST_PROXY` is the number of reverse-proxy hops in front of the API — 1
  behind a single nginx, which is the production default. It is what makes
  "per client address" true: without it every request appears to come from the
  proxy, so one mistyped password rate-limits the whole practice and every
  audit row records the proxy instead of the person. It is a hop count rather
  than a flag because trusting the entire forwarded chain would let a client
  forge `X-Forwarded-For` and evade the login limit outright.
- Errors return a code, never an internal message. Unmapped failures are logged
  server-side and answered with a fixed `ERR_UNEXPECTED`, so a driver string or
  a filesystem path cannot reach the browser through an unhandled exception.
- Patient, implant, orthodontic, and surgery records are **archived, never
  deleted** — a dental record is a legal document. Users are deactivated rather
  than removed so audit rows keep pointing at a real person.
- Patient, registry, surgery, referral-catalogue, and user-administration writes
  commit with their audit records in the same database transaction, so a
  successful office change cannot silently lose its audit trail.
- The Excel export is admin-only and writes an `export` audit entry recording who
  exported, from where, and how many rows — a whole-register extract is exactly
  the event an audit trail exists for. Row counts only; never exported values.
- Swagger is disabled in production, and production startup refuses
  development/placeholder secrets, short database passwords, missing browser
  origins, and non-HTTPS CORS origins.

---

## Deploying

The production stack — Postgres, the API, and Caddy serving the Angular bundle
with automatic TLS — is four containers described by
[`compose.prod.yml`](compose.prod.yml). The runbook is
[`ops/deploy/README.md`](ops/deploy/README.md).

```bash
cp .env.production.example .env && chmod 600 .env
```

```bash
sudo ./ops/deploy/install.sh && ./ops/deploy/deploy.sh
```

Postgres publishes no port in production: it is reachable only on the internal
Docker network. Publishing it even on `127.0.0.1` is worth avoiding, because
Docker inserts its own iptables rules ahead of `ufw` — a published port stays
reachable from the internet while the firewall reports it as denied.

The app and the API are served from one origin, which is what lets the refresh
cookie stay `SameSite=Strict` and keeps CORS out of the request path entirely.

Caddy rather than nginx with certbot: certificates are obtained and renewed
without a cron job, so an expired certificate is not a way for the practice to
lose access to its records on a Sunday.

`CLINIC_TIMEZONE` (default `Asia/Tehran`) is the calendar the API decides
"today" on — whether a follow-up is overdue, a patient's age, which visits fall
in the last six months. It is applied to the process clock and to every
Postgres session at startup, so both agree with the front desk rather than with
the container, whose own clock is UTC. Dates stored as calendar days
(`birthDate`, `firstVisitAt`, `followUpDate`) are read as days and never pass
through a timezone conversion at all.

---

## Backups

On the VPS, a systemd timer runs nightly encrypted `pg_dump` backups with
retention and a restore drill — see [`ops/deploy/`](ops/deploy/README.md).
The macOS equivalent, for a practice running this on an office Mac under
launchd, is [`ops/backup/`](ops/backup/README.md).

```bash
./ops/backup/install.sh          # macOS: install the scheduled job
./ops/backup/pb-restore-drill.sh # macOS: prove the newest backup restores
```

```bash
sudo ./ops/deploy/install.sh          # Linux/VPS: install the systemd timer
sudo ./ops/deploy/pb-restore-drill.sh # Linux/VPS: prove the newest backup restores
```

Backups are AES-256 encrypted before they touch disk, which is what makes it
safe to point `PB_BACKUP_DIR` at an external drive or a cloud-synced folder: the
sync provider never sees plaintext. A backup that has never been restored is not
a recovery plan — run the drill.

Where backups go is configured on the server and nowhere else — the application
has no backup screen or API. On the VPS, set it in `.env` and the nightly timer
picks it up on its next run:

```bash
# /opt/patient-book/.env
PB_BACKUP_DIR=/mnt/backups/patient-book        # default: $PB_HOME_DIR/PatientBookBackups
PB_OFFSITE_REMOTE=dropbox:PatientBookBackups   # optional second copy, via rclone
```

To check on it:

```bash
systemctl list-timers patient-book-backup.timer         # when it runs next
cat "$PB_BACKUP_DIR"/last-success                        # last good run
journalctl -u patient-book-backup.service -n 50          # why the last one failed
sudo systemctl start patient-book-backup.service         # run one now
```

On macOS the same variables live in `ops/backup/backup.env`.

---

## Internationalisation

All user-facing text is resolved at runtime by `@ngx-translate` from
`apps/web/public/i18n/fa.json`. Nothing a user reads is hard-coded in an
application template or component, and the API contributes no wording at all.

Templates use stable, semantic keys:

```html
<h2>{{ 'auth.heading' | translate }}</h2>
```

TypeScript services resolve the same keys when they need messages for errors,
dialogs, snackbars, route titles, or Material controls:

```ts
return this.i18n.instant("error.fileNumberTaken", { fileNo });
```

Enum label helpers return translation keys, while dynamic practice data such as
treatment and referral names remains data and is not translated as interface
copy.

### Adding a language

Copy `apps/web/public/i18n/fa.json` to `en.json`, preserve its key structure and
placeholders, and translate only the values. Then switch at runtime:

```ts
translate.use("en");
```

The loader reads `public/i18n/<language>.json`, so adding a language does not
require rebuilding templates or producing a separate Angular bundle. A language
selector should also update the document's `lang` and `dir` attributes.

`npm run i18n:check` validates the JSON, rejects missing keys, and fails if
Persian UI literals, visible English template copy, legacy `i18n` markers, or
`$localize` calls are reintroduced.

### What the API contributes

Nothing. It returns `ERR_FILE_NUMBER_TAKEN` with a file number, and
`ApiErrorTranslator` on the frontend decides how that reads in Persian. Swagger
summaries and developer messages are English, because their audience is
developers.

The one deliberate exception is _data_: worksheet names, seeded treatment names
and the seeded administrator's display name stay Persian, because they are values
the practice owns rather than labels the app chose.

## UI notes

**Icons: Material Symbols, not Font Awesome.** It is the Material 3 native set,
`<mat-icon>` renders its ligatures with no extra configuration, and its variable
axes (`FILL`, `wght`, `GRAD`, `opsz`) drive the M3 selection idiom where the
active nav item fills in. It is self-hosted, so the clinic has no CDN dependency.

**Layout** adapts at three sizes, not two: a phone gets a thumb-reachable bottom
bar, a tablet a collapsible drawer, a desktop a permanent rail. The patient list
becomes cards below 900px, where a seven-column table is unusable.

**Components share one M3 vocabulary.** Global and list search use the same
search-field primitive; profile, patient, and account identities use the same
avatar primitive; status colors use semantic M3 chips; and list/form pages share
one page header. App-level spacing, control, avatar, and page-width tokens prevent
each feature from inventing its own dimensions.

**Dates** run through a custom `JalaliDateAdapter`, so the Material datepicker
counts months the Jalali way — the first six have 31 days, the next five 30, and
Esfand 29 or 30 by leap year. Deriving that from the Gregorian calendar would be
wrong about half the time.

**Numerals** are Persian (۰۱۲۳) for counts and dates, matching the paper charts
this replaces. Phone numbers, file numbers and national IDs stay Latin and are
isolated with `direction: ltr`, because the bidi algorithm otherwise reorders
them.

---

## Commands

| Command                                        | Does                                             |
| ---------------------------------------------- | ------------------------------------------------ |
| `npm run dev`                                  | API and web app together                         |
| `npm run dev:api` / `npm run dev:web`          | Either one alone                                 |
| `npm run build`                                | Production build of both                         |
| `npm test`                                     | API and web unit tests (no database needed)      |
| `npm run test:e2e`                             | API over HTTP against PostgreSQL (see below)     |
| `npm run lint` / `lint:fix`                    | ESLint on both apps (+ Prettier on the API); CI  |
| `npm run i18n:check`                           | Validate JSON keys and reject hard-coded UI text |
| `npm run migration:run` / `migration:revert`   | Schema                                           |
| `npm run seed`                                 | Treatment catalogue + admin account              |
| `npm run import -- [file] [--force]`           | Load a source workbook into an empty register    |
| `npm run export -- [file]`                     | Snapshot the register to an Excel workbook       |
| `npm run reconcile -- <file> [--apply]`        | Preview, then apply, corrections from a workbook |
| `npm run import:inventory -- <file> [--apply]` | Preview, then load, the stock workbook           |
| `npm run db:up` / `db:down`                    | Postgres via Docker                              |

The e2e suite signs in, writes patients and register rows, and checks the
concurrency, uniqueness and role rules over HTTP. It writes, so it only runs
in CI or against a database whose name ends in `_e2e`/`_test`; elsewhere those
tests skip and only the readiness check runs. Locally:

```bash
createdb -h localhost -U dental patient_book_e2e && DB_NAME=patient_book_e2e npm run migration:run && DB_NAME=patient_book_e2e npm run test:e2e
```

---

## Before going live

1. Configure unique `JWT_SECRET` and `JWT_REFRESH_SECRET` values
   (`openssl rand -base64 48`), a strong database password, a strong
   `SEED_ADMIN_PASSWORD`, and the exact HTTPS frontend URL in `CORS_ORIGIN`.
2. Deploy the API and web app together, then run `npm run migration:run` before
   opening the new release.
3. Serve both sides over HTTPS and verify `GET /api/health` through the same
   reverse proxy staff will use.
4. Install the backup job and complete a restore drill (see
   [`ops/backup/`](ops/backup/README.md)), then arrange an off-machine copy.
5. Work through any items the import flagged for review — the dashboard links
   straight to them, and clearing one is a single click on the patient's record.
6. Run a short pilot with each real role and verify login, password change,
   patient create/edit/archive/restore, treatment changes, search, audit history,
   session expiry, and backup recovery before using it as the office system of
   record.
