# Upgrading from the early-December releases

For a product still pinned to the releases of 1 to 3 December 2026: `ui` 1.4.x, `contracts` 1.62 to 1.64, `config` 1.25.x, `tenancy` 1.34.x. By the evening of 22 December, Equator, Operations Hub and Udofin had all moved to `ui` 1.18.1, `contracts` 1.85.0 and `tenancy` 1.39.9: read [the last section](#6-if-you-are-already-on-the-releases-of-22-december) first.

**In short:** one change that bumps every `@infrabyx/*` package, 20 migrations, one environment variable to set if you run a copy of the public site, no removed or renamed export. The new look is opt-in.

**Tested** on 23 December 2026: a scaffolded product pinned to the 1 December versions, with a migrated database, was moved to the current versions by the steps below. The packages were built from this repository with the version numbers in the table and served by a local registry. The migrator applied 18 files after the 128 already there, and then the two added later that day (`tenancy/0040`, `notify/0009`); `rls-lint` was clean, one `contracts` was left, and build, lint, typecheck and test passed in every app (20 of 20), before those last two and the versions of runs 693 and 696. They passed again with the three steps of §4 on.

## 1. Bump every package together

The packages pin each other exactly, so there is no order to install them in: move all of them in one commit. If one is left behind, it pulls in a second, old `contracts`. Check for `@infrabyx/a11y` and `@infrabyx/testing` in `devDependencies` too.

| Package      | From (1 to 3 Dec) | To      | Package          | From (1 to 3 Dec) | To     |
| ------------ | ----------------- | ------- | ---------------- | ----------------- | ------ |
| `a11y`       | 1.2.1             | 1.2.27  | `notify`         | 1.8.1             | 1.10.1 |
| `ai`         | 1.3.1             | 1.4.0   | `regcalc`        | 1.6.0             | 1.11.0 |
| `audit`      | 1.14.1            | 1.14.30 | `registers`      | 1.1.1             | 1.3.22 |
| `brand`      | 1.3.1             | 1.3.46  | `returns-kernel` | new               | 1.3.0  |
| `cms`        | 1.4.2             | 1.5.0   | `returns-packs`  | new               | 1.3.0  |
| `config`     | 1.25.1            | 1.34.3  | `rules`          | 1.7.1             | 1.7.37 |
| `connectors` | 1.42.0            | 1.56.1  | `seed`           | 1.3.0             | 1.6.1  |
| `consent`    | 1.4.1             | 1.5.0   | `tenancy`        | 1.34.0            | 1.41.1 |
| `contracts`  | 1.62.0            | 1.87.0  | `testing`        | 1.49.2            | 1.68.0 |
| `crypto`     | 1.16.1            | 1.21.5  | `trust`          | 1.1.1             | 1.2.0  |
| `export`     | 1.13.1            | 1.21.0  | `ui`             | 1.4.1             | 1.21.1 |
| `fakes`      | 1.15.1            | 1.22.11 | `vidhi`          | 1.1.1             | 1.1.33 |
| `feedback`   | 1.1.1             | 1.2.0   | `workflow`       | 1.8.1             | 1.13.7 |
| `hlp`        | 1.2.0             | 1.3.0   |                  |                   |        |

Then run `pnpm install`, and `pnpm why @infrabyx/contracts` to see that one version is left. Remove any local `semver` override: `connectors` now installs 7.8.6.

## 2. Migrate, then deploy

Run `infrabyx-migrate --db <url> --require-all`, then `infrabyx-rls-lint --db <url>`. Every migration only adds, so the version you run today keeps working on the migrated database: migrate first, then deploy the API and worker, then the web apps.

| Package     | Migrations       | What they add                                                                                                  |
| ----------- | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `tenancy`   | `0035`, `0036`   | A function held per legal entity, and an attribute on an assignment. **Outside a transaction**                 |
| `tenancy`   | `0040`           | A request may need up to 15 checkers                                                                           |
| `notify`    | `0009`           | One worker per queued message. **Outside a transaction**                                                       |
| `tenancy`   | `0037` to `0039` | The legal-entity check for row-level security, the tenant feed key's epochs, and a legal entity's ecosystem id |
| `config`    | `0007` to `0009` | Effective-dated setting versions, per-user page preferences, and the PRODUCT, BRANCH and ROLE levels           |
| `workflow`  | `0009`           | Checklists and obligations per legal entity. **Outside a transaction**                                         |
| `workflow`  | `0010` to `0012` | Which template a document came from, delivery by deep link, and the inbox's maker and amount                   |
| `export`    | `0004` to `0006` | Export jobs as of an instant, incremental archives, single-use links, storage targets and restricted folders   |
| `registers` | `0003`, `0004`   | The period lock, and rows completed from your own records                                                      |
| `registers` | `0005`           | One current row per source record. **Outside a transaction**                                                   |

The five marked files build an index concurrently. If one stops part-way, run `infrabyx-migrate` again.

## 3. What changes without opting in

- **`SettingTier` has three more values** (`PRODUCT`, `BRANCH`, `ROLE`). An exhaustive `switch` over it no longer compiles until it handles them.
- **A full-tenant export needs a second ORG_OWNER's approval** with an MFA step-up. An export job that needs no approval starts as `approved`, not `requested`. A tenant with one ORG_OWNER must name a second before its next full export (guide §7hp).
- **Searches refuse protected identifiers in the browser** (`TopSearch`, `CommandPalette`), and an identifier written in the digits of an Indian script is refused too.
- **Seed credentials are kept** unless you pass `--rotate` (guide §7gn).
- **Archives no longer say "no record is under legal hold" unless you confirmed it.** Give `ExportService` the `legalHolds` function if you keep holds (guide §7ke). The export map is `REF-EXPORT-1.11`: record your golden archive again.
- **Tenant sign-in providers** at private addresses are refused, and hidden from the realm's shared page once each is saved again (guide §7ka).
- **If you use `regcalc`:** a ratio exactly on a "more than" or "below" limit is now RED (guide §7hg). Check your golden results.
- **Rules:** the time limit counts the engine's own work, so a slow machine no longer turns a valid decision into `UNDETERMINED` (guide §7hd).

**Environment variables:** none new in the packages. If you copy the scaffold's public site again, set `APP_TRUSTED_PROXIES` to the number of proxies in front of it: from staging upwards it does not start without it (guide §7jz). **Take that fix if you copied `clientKey`:** the old one let a visitor avoid the form limit. **Settings:** 29 new keys, all with safe defaults: adapters off (`int.email.smtp.*`, `int.pledge_dep.*`, `int.lien_rta.*`, `int.price_feed.*`, `int.storage_target.*`), `int.email.sender.address` and `.domain` unset, and `dat.export.archive_retention_days`. If you copied `settings-tree.yaml`, copy it again.

**Exports:** nothing was removed, renamed or marked deprecated. New subpaths: `ui/form`, `ui/date-picker`, `ui/table`, `ui/virtual-table`, `ui/charts`, `ui/icons`, `crypto/dpop-browser`, and `connectors/pledge-dep`, `/lien-rta`, `/price-feed` and `/storage-target`.

**Images:** rebuild on the current Keycloak and Debian bases and copy `trivyignore.yaml` again (guide §7gz, §7jm).

## 4. Turn on the new look (optional)

Each step works alone. Do the first in every app of the product at once, so the apps match.

1. **Workbench style** (guide §7in). Load `@infrabyx/ui/workbench.css` after `styles.css` and your token CSS, and set the attribute on the root element. If you serve the CSS yourself, add `WORKBENCH_CSS` after `COMPONENT_CSS`.

   ```tsx
   <html lang="en-IN" data-ibx-style="workbench">
   ```

2. **Compact top bar** below 48rem, for staff shells with a sidebar (guide §7jt). Put what the narrow bar hides into the drawer with `menuExtras`; without it, those items stay and the bar wraps.

   ```tsx
   <AppShell
     sidebar={…}
     sidebarDrawer
     menuExtras={<>{businessDate}{createInDrawer}</>}
     header={<Header compact start={<SidebarMenuButton />} narrowUtilities={inbox} … />}
   >
   ```

3. **`ipb/no-native-date-input`** (guide §7ju). Add it beside the other `ipb/` rules in `eslint.config.mjs`, then replace what it finds with `BusinessDatePicker` from `@infrabyx/ui/date-picker`.

   ```js
   "ipb/no-native-date-input": "error",
   ```

Then, screen by screen: `ValidatedForm` and `AmountField` (§7ir), whole-block rows and cards (§7ip), and `FilterBar` and `TypeAheadList` for search as the person types (§7jx).

## 5. Check

- `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
- One version of `@infrabyx/contracts` is installed.
- `infrabyx-rls-lint` says `clean`.
- With the new look on: the staff home, one list, one form and one record page, at 360 and 1280 px, in light and dark.

To go back, redeploy the earlier build. The migrations stay: they only add.

## 6. If you are already on the releases of 22 December

From `ui` 1.18.1, `contracts` 1.85.0, `tenancy` 1.39.9 and `connectors` 1.55.4, there is no settings key and there are two migrations: `tenancy/0040` and `notify/0009` (outside a transaction). Bump every package together again (§1), migrate, deploy, then:

- **Security:** remove any `semver` override (`connectors` 1.55.5 or later), and key every address-based limit with `clientLimitKey` from `tenancy` 1.40.0. Prove it with `clientAddressContractCases` (guide §7jz). Equator can drop `packages/client-address`.
- **A required group of radio cards** passes axe from `ui` 1.20.0: put `required` back, and look for the role `radiogroup` in tests (guide §7jy).
- **Archives and legal holds:** pass `legalHolds` if you keep holds, and record your golden archive again (guide §7ke). Archives already handed out still carry the old sentence.
- **Clean-up jobs:** pass `legalHoldCheck` to every clean-up job you run, if you keep holds (guide §7kf).
- **Sign-in providers:** save each tenant's Keycloak provider again to hide it from the shared page (guide §7ka).
- **Local code you can drop:**
  - Equator: `DateGuard`, the disclosure rule in `web-css.ts`, `steady-submit.tsx`, its own card group, the colours and shapes of `@eq/theme`, `restoreRoles`, and its own reading of `idp` and `auth_time`. Keep `ai`, `sealed`, the fonts and `--content-width` (guide §7kb, §7kd).
  - Operations Hub: `FieldWords`, the picker frames, `SteadySubmit`, the title rule, and the database lock around the dispatcher (guide §7kb, §7kc).
- **Optional:** `FilterBar` and `TypeAheadList` (guide §7jx).
