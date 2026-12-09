# shared-ledger

Self-hosted personal-finance application for a household of one or two. Replaces a spreadsheet workflow for monthly transaction tracking and periodic net-worth snapshots, with budgets, recurring templates, an investment portfolio with automatic pricing, lending tracking, cash management with a flow-based estimate, analytics, and a FIRE projection on top.

Single repository, two services orchestrated with Docker Compose:

- **backend** — Kotlin / Spring Boot 4 on JDK 25, Spring Security with cookie sessions, Spring Data JPA + Flyway, Spring Session JDBC, Micrometer + Prometheus, JSON logs.
- **frontend** — React 19 + TypeScript on Vite 8, TanStack Query for server state, react-i18next for localization, Tailwind 4 with in-house primitives, Recharts 3 for charts, axios for HTTP. Served behind nginx in production with `/api` proxied to the backend.

Postgres is **not** part of this compose file. It runs externally on a Docker network the operator manages.

---

## 1. What this application does

### Users and access

- Email + password authentication. No social login.
- 30-day sliding sessions stored server-side (Spring Session JDBC), HttpOnly+SameSite=Lax cookie.
- Password change requires the current password.
- **Password reset by email** (self-service, optional): a *Forgot your password?* link on the login page mails a
  single-use link valid for 60 minutes; completing it signs the user out of every device. Exists only when the
  operator configured SMTP — see *Password reset, email change & invitations by email* below.
- **Change the account email**: `/settings` → *Email address*, always with the current password. With SMTP
  configured the new address gets a confirmation link (60 minutes, single-use) and the old one a heads-up;
  nothing moves until the link is opened. Without SMTP the password check alone carries it and the change
  applies at once. Either way every session of the user is dropped — see *Changing the account email* below.
- Per-user preferred locale: English or Spanish. The EN/ES picker in the user menu stores the choice on the
  account (not only in the browser), because every mail the app sends to a user — password reset, email
  change — is written in that stored language.
- Login is rate-limited per source IP (5/minute, 20/hour by default).
- **Registration modes** (configurable via `REGISTRATION_MODE`):
  - `open` — anyone can register; a new user creates a new household and becomes its owner.
  - `invite-only` — registration requires a valid invitation token from an existing owner. Recommended default.
  - `closed` — bootstrap admin only.
- **Invitations**: household owners issue one-time tokens (raw token shown once at issue time, hashed in storage). 14-day default expiry. The invited user joins as `owner` or `member` per the invitation. When SMTP is configured and a recipient email is supplied, the link is sent via email and confirmed in the UI; otherwise, the raw link is displayed for manual copying. Owners can also **resend** active invitations to reset the token and send a new email.
- **Bootstrap**: on first start with an empty users table, an admin user and initial household are created from `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `BOOTSTRAP_HOUSEHOLD_*`.

### Households

- All financial data belongs to a household, not directly to a user.
- A user may belong to one or more households.
- Each household has its own currency (default EUR) and default locale.
- Roles within a household: **owner** and **member**. Only owners may modify household settings, manage invitations, change roles, or delete the household. Two deliberate exceptions live under *Settings* but are open to every member: **linking a bank** (each member links their own account with their own SCA — sharing bank credentials to work around the role would defeat the point) and **categorisation rules** (shared logic over the movements members already confirm). Both are described under *Bank ingestion*.
- Every household-scoped API endpoint verifies the caller is a member of the household. Household IDs in paths are never trusted without that check.
- **Switching households**: when a user belongs to more than one household, a dropdown appears in the header to switch the active household. With a single household the dropdown is hidden.
- **Default household**: each user can pick one of their memberships as their default. On login (and on any new device), the app selects the default first; if none is set, the first membership is used. The default is stored per user and survives a clean browser.
- **Changing a member's role**: owners can promote a member to `owner` or demote an owner back to `member` from *Settings → Members & invitations*. The household must always keep **at least one owner** — demoting the last one is refused with `LAST_HOUSEHOLD_OWNER` (and the button is disabled), since this action is itself owner-only and there would be no way back. An owner may hand over by promoting someone else first, then demoting themselves.
- **Creating a household**: any authenticated user can create a new household from the header dropdown or from *Settings → Households*. The creator becomes its `owner`.
- **Deleting a household** (owner only, hard delete): permanently removes the household and every record cascaded from it (transactions, snapshots, movements, budgets, recurring templates, FIRE settings, invitations, memberships). Confirmation requires typing `delete`. The operation is **refused with `HOUSEHOLD_IS_DEFAULT`** if any user — yourself or anyone else — has it set as their default; pick a different default first, then delete.

### Categories

Two tiers: a global, seeded catalog shared by every household, plus per-household **custom categories** managed by the owner.

**Global catalog (seeded, immutable).** Income (flat list, no group): `Salary`, `Pension`, `Reimbursements`, `Benefits`, `Financial income`, `Other income`, `Transfers`. Expense categories grouped by area:

- **Home** — Rent, Mortgage, Utilities, Insurance & fees, Services, Taxes, Repairs, Furniture, Other.
- **Transport** — Fuel, Public transport, Airfare, Car maintenance, Parking, Other.
- **Groceries** — Groceries.
- **Shopping** — Clothing, Electronics, Gifts, Other shopping.
- **Outings** — Restaurants & bars, Travel, Subscriptions, Hobbies, Lottery tickets.
- **Financial** — Fees.
- **Health** — Medical, Pharmacy.
- **Personal** — Personal care, Education, Other.

Global categories have stable codes used in the API and database. Display labels live in the frontend translation files. Adding a language never requires a backend change. Changing the global catalog is a Flyway migration.

**Custom categories (per household, owner-managed).** Owners can extend their household's catalog from *Settings → Custom categories*. Once created, a custom category behaves identically to a global one — it appears in the transaction picker, in budgets, in recurring templates, and in analytics (including the essential / discretionary split).

- An expense custom must belong to one of the eight global expense groups; income customs are flat, like the global income.* set. The group dictates the icon — customs don't define their own.
- The owner types a free-text name; the server derives a stable code as `{group}.{slug}` (or `income.{slug}`), where the slug is the name normalized to lowercase ASCII with underscores. Uniqueness is enforced per household, and the code must not collide with any global category.
- The owner picks whether the category counts as essential at creation time (defaults to off). Essential customs roll into the cost-of-living essential breakdown alongside essential globals.
- Customs are **private to the household** that created them; the API never returns one household's customs to another.
- Regular members see custom categories and can assign them to transactions, but cannot create, edit, or delete them.
- Edits cover renaming, toggling essential, and moving an expense custom between groups. The internal code is fixed at creation and never changes, so existing transactions, budgets, and recurring templates keep working across renames and group moves.
- **Deleting a custom is a hard delete with cascade.** The category row and every transaction, budget, and recurring template referencing it are permanently removed in one transaction. The UI requires the owner to type `delete` to confirm, regardless of how many rows would be affected. Deleting the household itself cascades the same way.

Investment, debt-payment and similar capital flows are intentionally NOT categories — they're handled as **net worth movements** (see below).

### Transactions

The day-to-day workflow. The operator and partner record real income and expenses as they happen, often from a phone.

- Fields: occurrence date, amount (positive, except refunds — see below), direction (income or expense), category, optional description, who created it, who last updated it.
- Direction must match the category's kind, enforced in the catalog service for both global and custom categories.
- Exact decimal arithmetic with two decimals end to end. No binary floats anywhere in the money path.
- Soft delete: deleting marks the row removed but preserves it. Lists and aggregations ignore deleted rows by default.
- List view supports filtering by date range, amount range (`amountFrom`, `amountTo`, matched against transaction magnitude), direction, category, category group, and description text (`q`, case-insensitive contains), with pagination and sortable columns (`Date`, `Category`, `Description`, `Amount`). The filters and non-default sort live in the URL (`from`, `to`, `amountFrom`, `amountTo`, `direction`, `categoryCode`, `categoryGroup`, `isRefund`, `q`, `sort`) whether set by hand, by a deep link from Analytics or by a question, so a filtered list can be reloaded or linked; a hand edit replaces the history entry rather than adding one. The **Ask** box in the list's header turns a question into these filters — see *Analytics → Ask*. Above the table a **totals line** counts and sums the whole filtered set, not just the page on screen (`GET …/transactions/totals`, same filters as the list): with a direction chosen "N transactions · -€730.00" (expenses net of refunds; with *Refunds only*, the amount that came back), otherwise "N transactions · Income +€2,400.00 · Expenses -€730.00 · Net +€1,670.00". Every figure is signed and formatted exactly as the table's rows are, by the same function: money in positive with a "+", money out negative, refunds positive; it follows every filter change, including those from a question or a deep link, and is hidden when the list is empty.
- **Quick-add** form optimized for mobile: numeric-keyboard amount, category picker with search, optional description, large save action. The categories the current user used most in the last 30 days surface as one-tap chips.
- Transactions generated by the recurring engine carry a reference to their template; they can be filtered and individually edited or deleted without affecting the template.

#### Refunds

Money coming back for a past purchase — a returned jacket, a reimbursed train ticket, a partial rebate —
is recorded as a **refund: an expense with a negative amount**, dated when the money actually came back and
optionally linked to the purchase it nets. Booking it as income (the old `income.reimbursements` habit)
inflates income and leaves the category still showing the full spend; a negative expense instead **nets the
category and the month the money returned to**, keeps the savings rate honest, and never rewrites the
original purchase.

- **Why it needs no special handling downstream.** Every aggregation sums signed amounts by direction, so a
  negative expense flows correctly through monthly totals, category breakdowns, budgets, savings rate, cost
  of living and the FIRE spending base on its own. €100 spent and €30 back reads as €70 everywhere.
- **Three ways to record one.**
  - **Pending inbox → "Mark as refund"** on an income-direction item (money coming back reads as a credit at
    the bank). The dialog optionally searches the household's earlier expenses to link the original,
    prefills its category, and confirms the item as a negative expense on its own date and amount — linked
    through the same join table as any other confirm.
  - **Transactions list → "Register refund"** on any confirmed expense, for money returned without a bank
    row behind it (cash back at the till). The original is fixed; date and amount are entered by hand.
  - **The edit form → "Is refund"**, which is also the supported way to convert historical
    `income.reimbursements` rows: edit the row, switch it to expense, pick the real category, toggle the
    flag, negate the amount and optionally link the original. It is an ordinary edit, so the row keeps its
    id, its bank link and its audit trail.
- **Category.** A refund is validated like any expense and defaults to the linked purchase's category. Filing
  it elsewhere is allowed but the dialog says so plainly, since then *that* category is the one netted.
- **Guards.** A refund is always an expense with a negative amount, and can only point at a live, non-refund
  expense of the same household — a refund of a refund is refused, as is turning an already-refunded
  purchase into a refund. Refunds of income are out of scope: money going back out is an ordinary expense.
  Over-refunding is a **non-blocking warning** (partial and repeated refunds are normal), shown when the
  refunds linked to a purchase would add up to more than was paid.
- **In the list.** Refund rows show a green amount with a *Refund* badge and a link to the purchase they
  net; the purchase itself shows how much has come back ("−€30.00 refunded"). The direction filter treats
  refunds as the expenses they are, and a **Refunds only** chip narrows the list to them.
- Telegram rides the ordinary transactions toggle: a creation card for a new refund, an update card when an
  existing row is converted in the edit form.

### Recurring templates

Templates that automatically generate transactions on schedule (rent, salary, subscriptions, insurance).

- Per template: direction, category, amount, optional description, cadence (weekly / monthly / yearly), the appropriate day field, start date, optional end date, active flag, audit fields.
- **Cadence fields**:
  - `weekly` → `dayOfWeek` (1=Mon … 7=Sun).
  - `monthly` → `dayOfMonth` (1–31). Days beyond the month length are clamped to the last day (e.g. day 31 in February becomes Feb 28 or 29).
  - `yearly` → `monthOfYear` (1–12) + `dayOfMonthYearly` (1–31, same clamping).
- A **daily background job** (cron `0 0 2 * * *` UTC by default) materializes pending transactions up to today. Idempotency is enforced by a unique partial index on `transactions(recurring_template_id, occurrence_date)` — re-running the job never produces duplicates. Individual templates can also be triggered on-demand from the UI.
- Generated transactions can be edited or deleted individually without affecting the template.
- Deactivating a template stops future generation but does not touch past transactions.
- Templates show **last-fired** and **next-fire** dates in the list view.

### Budgets

Planned monthly (and optionally annual) expense amounts per category, compared against reality.

- For each `(household, year, month, category)` an expected amount can be set.
- Annual budgets are also valid (`year + category`, no month) for items that vary monthly but have an annual ceiling.
- Audit fields (`createdBy`, `updatedBy`) are stamped on every change.
- **Current-month dashboard**: for each budgeted category, show budget, spent so far, percent consumed, with color coding (on track / approaching / over).
- **Extrapolated pace**: at the current rate, where the month will end. Days elapsed/remaining visible.
- **Annual matrix view**: rows = expense categories, columns reflect the annual budget per category.

### Net worth snapshots

Periodic recordings of the value of each asset class, each named asset, and the outstanding balance of each liability. Snapshots are the source of truth for current net worth.

- Each snapshot has a date and an optional note. **At most one snapshot per date** (enforced by a unique database index); creating a second one on the same date is rejected with `SNAPSHOT_DATE_EXISTS` — edit the existing snapshot instead. Multiple per month are still fine; monthly views use the latest one in the month.
- The **Assets** block has two subgroups shown under one heading: **Classes** — the fixed fungible classes `Cash`, `Funds`, `ETFs`, `Stocks`, `Crypto`, `Pension` (one value per class) — and **Named assets** (see [Assets](#assets-named)) auto-filled from each asset's dated series. **Cash** is prefilled from its own [flow-based estimate](#cash-adjustment-series--flow-based-estimate) (marked *computed*); correcting it re-anchors the cash series (a new adjustment at the snapshot date).
- **Liabilities** are named entities (see [Liabilities & amortizable loans](#liabilities-and-amortizable-loans)). A **simple** liability auto-fills its last known balance from its own series; an **amortizable** loan auto-fills the **computed balance from its schedule at the snapshot date** (marked *computed*, never 0). Every active liability appears in the form.
- **Net worth = Assets (classes + named) − Liabilities.** Names (not UUIDs) are shown for named assets and liabilities, including for entities later soft-deleted.
- The snapshot creation form **prefills from the previous snapshot** and shows delta (absolute and percent) next to each input. If any delta exceeds 50% the form requires explicit confirmation before saving — a typo guard.
- Named assets and liabilities auto-fill from a per-date "named values" endpoint and are marked *computed*, exactly like market classes; editing a value overrides it. Values are frozen into the snapshot on save; past snapshots are never rewritten when an asset/liability is later edited.
- **Evolution view**: stacked area chart of assets by class over time, with a net worth line (assets minus liabilities) overlaid. When movements exist, a dashed cumulative-contributions line is overlaid as well; the gap between it and the net-worth line is the revaluation (gain or loss), surfaced in the tooltip in both absolute terms and as a percent of contributions.
- **Allocation view**: pie chart by asset class at the latest snapshot.
- **Portfolio prefill**: market asset classes (crypto, ETFs, stocks, funds) are prefilled from the [Portfolio](#portfolio-investments) at the snapshot date and marked *computed*; editing a value marks it *overridden*, and a class with no priced holdings is *carried over* from the previous snapshot. A per-holding valuation is frozen into each snapshot for audit. Snapshots remain the source of truth — the prefill only removes the manual tallying.
- Queries support an optional date range.

### Net worth movements

A separate, dedicated workflow for recording capital movements (contributions to investments, withdrawals from investments, principal payments on debt). Kept deliberately apart from the day-to-day transactions log because these are reallocations of capital, not operational income or expenses.

- Each movement has: date, type (`contribution` / `withdrawal` / `debt_payment`), target (an asset class for contributions and withdrawals, a liability for debt payments), amount (positive), optional description, audit fields.
- A contribution to an asset class represents new capital flowing into that class (e.g. a DCA purchase of ETFs).
- A withdrawal represents capital leaving a class (e.g. selling stocks).
- A debt principal payment reduces the outstanding principal of a specific liability.
- Movements live under the **Flows** container tab (alongside Cash) in the Wealth hub, distinct from transactions.
- The Movements list accepts `type`, `class`, `from` and `to` search params (e.g. `/networth?tab=flows&flow=movements&type=contribution&class=etfs&from=2025-03-01&to=2025-03-31`, the link Money flow's contribution and withdrawal nodes use); a banner names the active filter and **Show all movements** clears it. Malformed values are ignored.
- **Movements do NOT alter snapshot values.** Snapshots remain the source of truth for current value. Movements enrich the analytical picture by separating capital flow from market return.
- A SQL CHECK constraint enforces the type/target combination at the database level.

What movements unlock:

- Cumulative contributions per asset class over any period.
- Actual return per asset class = current snapshot value − net contributions since inception (or since any chosen start date).
- Investment cash-flow view by month or year.
- Principal repayment history per liability.
- On the FIRE page: the actual **money-weighted (XIRR) annualized return**, the movements-derived contribution mode, and the gain-fraction estimate behind the capital-gains tax model — none of which exist without movements.

If the operator chooses not to record movements, the app remains correct (net worth via snapshots still works); they only lose the contribution-vs-return decomposition.

### Cash (adjustment series + flow-based estimate)

Cash is a **hybrid**: a manual adjustment series is the source of truth, and between adjustments the balance is **estimated** from the flows the household marks as affecting cash. It lives in a **Cash** sub-tab under the **Flows** container in the Wealth hub (next to Movements). Cash stays an aggregate asset *class*, not a named asset — there is a single cash balance; linked bank accounts only feed it (see *Linked-bank cash* below).

- **Adjustment series (the truth).** A dated series of `date + amount` entries ("at the close of day X I had Y"), editable and deletable exactly like an asset's value history. An adjustment is the truth of cash at that date; from there cash is estimated via flows.
- **Estimate between adjustments (computed on demand, never cached).** Estimated cash at a date = the latest adjustment on/before that date **+ the net of the marked flows dated strictly after that adjustment**. Only adjustments (the truth) and each snapshot's frozen value are persisted; the intermediate estimate is always derived.
- **End-of-day convention.** An adjustment dated `D` means cash at the **close of day D**, so the estimate counts only flows dated **strictly after D** — flows on `D` itself are considered already included. Dates stay day-precision; between multiple adjustments on the same day, the **last one created wins** (tie-break by creation order).
- **Signed flows (bidirectional).** Each flow adds or subtracts by its sign: **Transactions** (income **+**, expense **−**), **Lent** (lending out **−**, repayment received **+**), **Movements** (withdrawal **+**, contribution **−**, debt payment **−**). The amortizable-loan instalment is **not** a cash flow — the real payment is a transaction (which does affect cash) while the schedule only reduces the liability, so there's no double counting.
- **Per-type toggles (per household).** An on/off toggle for each of Transactions / Lent / Movements, configured in the Cash sub-tab itself (not general Settings), all on by default. A user who captures a flow type incompletely can turn it off and lean on manual adjustments.
- **Two-panel layout.** Left: the current estimated balance and the adjustment series (add/edit/delete), with inline helper text making the end-of-day meaning explicit. Right: the flow toggles and a breakdown of the estimate ("since your last adjustment on X (€Y), net flows +€Z → estimated €W"). Panels stack on mobile.
- **Snapshot integration.** Creating a snapshot prefills Cash with the estimate (marked *computed*, like market classes). Editing that value **re-anchors** — it writes a new adjustment at the snapshot date and freezes the value into the snapshot. Both the Cash sub-tab and the snapshot write to the **same** series. Past snapshots are never rewritten when adjustments or later flows are added.
- **Linked-bank cash.** When bank accounts are linked, a **Linked bank accounts** panel in the Cash sub-tab lists each one with its latest balance (and the day it holds at), a *counts as cash* checkbox (on by default; paused accounts never count), and a free **Other cash** amount for money outside the linked banks (wallet, unlinked accounts), with the sum *banks + other = total*. Whenever balances are read (once a day, see [Bank ingestion](#bank-ingestion-open-banking--psd2)), other cash is saved or an account is (un)counted, that total is written as an automatic **bank adjustment** (no author, marked *Bank* in the series) dated at the freshest counted balance's day — so the estimate re-anchors on the bank each day, and between reads it moves with the marked flows as usual. Bank movements reach cash once confirmed as transactions from the inbox. The bank anchor never moves backwards: if un-counting an account leaves an older freshest balance, the latest bank adjustment is recomputed in place. A bank adjustment can be deleted but not edited (`409 CASH_ADJUSTMENT_FROM_BANK`) — the next read would overwrite an edit; correct it through other cash, or add a manual adjustment (the latest one wins). Without any counted balance no bank adjustment is written and the manual series works as before.
- **Compatibility.** With no adjustments and no marked flows, cash behaves exactly as before — carried over from the previous snapshot. The first anchor is created from the Cash sub-tab (or by correcting a snapshot once a series exists).

### Portfolio (investments)

Individual market holdings — crypto, ETFs, individual stocks, and funds — tracked at the lot level with automatic pricing. Portfolio sits alongside snapshots, the Flows container (movements + cash), assets, liabilities and lendings as sibling tabs under the **Wealth** hub (*Patrimonio* in Spanish).

- **Holdings** carry an asset class (`crypto`, `etf`, `stock`, `fund`), a symbol, an optional label/ISIN, a native currency, and an optional link to a price provider. Each holding owns a ledger of **lots**.
- **Lots** are BUY/SELL entries (trade date, quantity, unit price, currency, optional fee and note). When registering a buy, filling any two of quantity, unit price and total price computes the third automatically. Net quantity, remaining cost basis and realized P&L are computed by **replaying the ledger FIFO**; the FX rate into the household base currency is frozen at trade time. Sells are validated so a position can never be oversold.
- **Editing a trade**: a pencil on any trade row of the expanded holding opens the same form as *Register buy* / *Register sale*, prefilled with that trade's values, inline where it was clicked. **Every field is editable, including the type** — a buy can become a sale and back — because the save is an **atomic replace validated by a full replay**, not a patch: the holding's entire ledger is replayed with the new values in place, and if any sale ends up uncovered at any point in that replayed history (including the edited trade itself, once it is a sale) the save is **rejected naming the conflicting sale's date** and *nothing* persists — exactly the validation a fresh trade would face. Changing the trade date **re-resolves the frozen trade-time FX rate for the new date**: the frozen-at-trade-time rule follows the date, it does not pin the rate the trade was created with. Every derived figure — cost basis, realized P&L, XIRR, net invested, the evolution and ROI curves — recomputes from the replay exactly as it does for any other ledger change; nothing is special-cased. Switching the type shows a **non-blocking inline notice** (*"You are converting a buy into a sale"*) so a mis-click cannot slip through silently, while the save still just runs the normal validation. Edits are audited (`updated_by_user_id` / `updated_at`) and push a Telegram message as an *update* on the existing portfolio-trades toggle. An edited trade exports to CSV like any other, so the round-trip is unaffected.
- **Pricing is API-only and never guessed.** Crypto via **CoinGecko** (with **Binance** as a keyless fallback beyond CoinGecko's history ceiling); equities via **Yahoo Finance** by default (keyless, covers European UCITS ETFs in EUR), with **EODHD** or **Twelve Data** selectable as documented alternatives; FX via **Frankfurter (ECB)**. Funds have no automatic provider and stay unpriced until entered manually in a snapshot.
- **Linking** a holding to a provider symbol happens by searching in the UI (recommended — it resolves the exact provider symbol for you), by ISIN auto-match on import for equities, or by filling the provider columns in the CSV. Unlinked or unpriced holdings show a badge and count as stale.
- **Price refresh** background jobs keep a shared `price_history` current: crypto hourly, FX daily, and stocks/ETFs **hourly on weekdays** with Yahoo (each run re-fetches the last stored day, so a price taken during market hours settles to the real close on a later run) plus a nightly run after the close. With EODHD or Twelve Data, whose free tiers have tight daily quotas, equities refresh only nightly. An equity head gap-fill starts a week before the earliest lot, so a lot dated on a market holiday still gets a prior close and isn't re-requested every run. Failures are isolated per symbol and self-heal on the next run; a refresh outage never crashes the app. **Closed positions stop at their close**: once every holding on a symbol is fully sold, its series is filled only up to the last trade (plus a week, so a holiday sell date still lands on a stored trading day) and then never fetched again — gaps *before* the close keep self-healing, nothing after it is pulled. Reopening the position (a new buy, or editing/deleting the closing sell) gap-fills from the last stored day to today right away. **A symbol the provider no longer lists** (Yahoo answers 404: delisted, renamed or mistyped) is flagged on the holding with a *Not listed by provider* badge (*El proveedor no la cotiza*) and the day it was first missing; its stored prices are kept, the nightly job re-checks it weekly instead of every night, and the flag clears on its own on the next successful fetch or when the holding is relinked or unlinked. A 404 is never retried on Yahoo's second host; other errors still are.
- **Refresh now** (*Actualizar ahora*), in the Portfolio tab's holdings header (left of *Show closed*), runs the same gap-fill on demand for **the household's own series only** (the Portfolio tab's stale-price notice offers the same action as **Refresh prices**). Which series count as closed or delisted is still judged across every household holding them, so one household selling a symbol never cuts the series short for another that still holds it. It runs off-thread; the button reads *Refreshing…* until the run finishes (also when another member started it), and then every portfolio view reloads and the member who clicked gets a *Prices refreshed* toast (starting the run shows no *Saved* toast, since it saves nothing). Limits, all operator-configurable under `app.portfolio.manual-refresh.*`: **one run at a time per household**; a **5-minute cooldown** after each run, shown next to the button as *"Refreshed at 18:02 · next refresh from 18:07"* (it reopens on its own); a series **fetched in the last 10 minutes** by any run (the hourly jobs, another household) is skipped, so clicks never cost more than the data is worth; and a provider that answers **429** is left alone by every household's manual runs for **15 minutes** (scheduled jobs are unaffected). With **EODHD or Twelve Data** as the stock provider, whose free tiers have daily quotas, the button is a limited refresh: crypto and FX refresh fully, but only stocks/ETFs whose price is missing or past the 7-day stale threshold are fetched, and an ⓘ next to the button says so. Cooldowns live in memory, so a restart only forgets them.
- **Price freshness per holding**, deliberately quiet in the collapsed table. A holding whose price is past its class tolerance carries a small **amber dot** next to the price (the date it came from on hover); a fresh one shows nothing at all, so the table keeps its density. **Expanding** a holding always states it in words on the provider line — *"Linked to coingecko · bitcoin · EUR · price from Jul 29, 2026, 5:46 AM (2h ago)"* — the one place the exact clock time of an intraday observation appears. Unpriced funds read *"manual — valued via snapshots"* there instead. Localized in both languages.
- **What "old" means follows the refresh cadence of the asset class**, so the age and the highlighting always speak about the same thing: **crypto** is dated from the observation instant `price_history` stores (its price date sits at today all day and would say nothing), while **ETFs and stocks** are dated in calendar days from their trading day (the instant would read "8h ago" for a Friday close fetched the night after it — true about the fetch, misleading about the price). The tolerance is **3 hours** for crypto (an hourly cadence has missed a run) and **4 calendar days** for equities (deliberately generous: a Friday close is still the right price on Monday, and on Tuesday after a holiday, and there is no market calendar to consult). Closed positions are never dated — their value is zero at any price — and neither are funds, whose value only moves when it is entered by hand.
- **Oldest price: X ago** appears inside the stale-price notice, and only while something actually is stale — the worst case over open, priced holdings, in one glance. Since the per-class tolerances are tighter than the backend's global `stale-price-threshold-days`, a price can trip them while the global notice stays silent; that case shows the same line on its own rather than hiding the signal.
- **Refresh cadence, explained in place**: an ⓘ next to the Portfolio subtitle gives two lines — crypto roughly hourly, stocks/ETFs hourly on weekdays (nightly only with EODHD/Twelve Data), FX once a day, funds only via snapshots — and points at the expanded row for a specific price's date. The copy stays deliberately approximate, since every cron is operator-configurable.
- **Closed and dust positions leave the table, not the maths.** A holding is hidden from the Portfolio table when its **current market value is under €1** (`DUST_HOLDING_MAX_VALUE_EUR`) — one rule that covers a fully closed position (valued at exactly zero once net quantity reaches zero) and an exchange-rounding remnant of 8e-12 units alike. The criterion is **money, never quantity**: a tiny quantity of an expensive asset is real money and stays. An **unpriced** open holding is never hidden — its value is unknown, not small. A **Show closed** toggle (*Mostrar cerradas*) in the table header reveals them inline, sorted as usual, composes with the asset-type filter, and is remembered per browser (a view preference for this table, like the theme, not a Settings entry). Hiding is **display-only and always disclosed**: the count above the table states what it left out — *"4 holdings (+3 closed)"*, no suffix when everything is visible — while the summary cards (invested, current value, P&L, XIRR), the weights, Allocation, Evolution, the snapshot prefill and the CSV export all keep working over every holding. A portfolio where everything is closed says so and points at the toggle instead of reading as an empty table.
- **Every column sorts, and the weight follows the filter.** Clicking a header of the holdings table orders the rows by that column: **symbol** opens A→Z, every money column opens on the biggest position, and a second click reverses it — the caret and `aria-sort` state which. An **unpriced** holding sinks to the bottom whichever way the column points (no price is not a small price), ties fall back to the symbol so two equal rows never swap places between renders, and until a header is clicked the table keeps the order the API sent. The **Weight** column is a share of *what the filter left on the table*: pick an asset type and the percentages re-base on that class and still add up to 100 %, just like the totals above them. Hiding closed/dust rows never moves a weight — the shares are computed before that display-only step.
- **Views**: a **Portfolio** tab (totals for invested / current value / unrealized & realized P&L / total return plus a money-weighted return (XIRR) card, a per-holding table with its lots — closed and sub-€1 holdings hidden behind the **Show closed** toggle, every column sortable — and an asset-type filter that re-totals per class, weights included); an **Allocation** tab (a **treemap by holding** — tile size is the current value, colour the unrealized P&L % from red to green, tiles grouped by asset class with holdings under 1 % folded into a per-class *Others* tile, and chips (or a click on a tile) to zoom into one class so its holdings fill the chart; a **gain / loss by holding** bar chart stacking each holding's lifetime realized and unrealized P&L, closed positions included, best first; sorted **bars** with % and amount by asset class, by crypto and by stock, folding everything under 1 % into *Others*; and the pie by latest snapshot); a **Taxes** tab (old `?tab=gains` links still land here) with one year selector for: a **capital and wealth tax estimate** per fiscal year — tax residence **Netherlands** or **Spain** saved per year among the countries enabled in **Settings → Taxes** (per household: which countries are on — only those are computed, and with one the residence switch is hidden — and the default country; a year without its own settings shows the default country and inherits region and ownership from the closest earlier one, and a year saved in a disabled country also reads as the default), *single* or *couple* with a "% person 1" split (the household counts as one person; as a couple each person gets their own allowances and the tax is split by that share), and the interest/dividends received (plus, for NL, debt interest paid) typed by hand since the ledger does not tag them. Wealth comes from the same sources a snapshot on that date would use (portfolio valuation, cash estimate, named assets and liabilities with carry-forward) plus outstanding lendings. **Netherlands (Box 3)**: the *deemed return* route on the 1 January holdings (cash = savings; investments, money lent and other assets = other assets; non-mortgage debts above the threshold), with the official method — whole-euro deemed return, the taxable share (aandeel) truncated to two decimals, benefit and tax rounded down — side by side with the *actual return* route (tegenbewijsregeling: portfolio value change minus net trades at gross value, lending interest, change in other assets, interest/dividends minus debt interest; no allowance, no threshold, negative counts as zero), which applies when it is below the deemed benefit; property and mortgages count as the own home (box 1), cars and pensions are left out. A **Debts** box lists every active liability with a *Mortgage on my home* check that sets the liability's own type (the same one as in Liabilities), so a home loan created before the type existed can be moved out of box 3 (and netted against the main home in Spain) from this page. **Spain**: savings-base income tax on the year's realized gains (FIFO, below) plus interest/dividends, with capital losses offsetting gains fully and interest up to 25 % and unused losses carried four years (replayed over earlier years marked as Spanish residence); and the wealth tax at 31 December (today for the running year) per region — a region dropdown plus *average of all* — with property treated as the main home (net of its mortgage, with its exemption), pension plans exempt, the regional allowance, scale and rebate and the solidarity tax on large fortunes, and a table comparing every region. The running year is an estimate to date; the figures come from official tables in `tax/TaxTables.kt` / `EsTables.kt` (2023–2026; a badge says which year's figures and flags provisional rates) and, with both enabled, the other country's total is shown for comparison (`/taxes`, `PUT /taxes/settings/{year}`, `GET`/`PUT /taxes/preferences`). Below it, that year's **realized gains** (every sale with its transmission value — proceeds net of the sale fee — and its FIFO acquisition value — purchase fees included, reaching into buys of earlier years — plus gains, losses and the net result, all in base currency at each trade's frozen FX rate, with a per-year CSV export, `/portfolio/realized-gains.csv?year=`) and the **fees paid** (purchase and sale fees per holding against the traded volume); the year selector also offers older years that had trades. Indicative: crypto-to-crypto swaps, the two-month repurchase rule, cadastral values and the joint income + wealth tax cap are not applied, and the page says so); and an **Evolution** tab (daily market value with invested and realized/unrealized overlays, **trade markers** — a ▲ per buy and ▼ per sale, sized by amount, whose tooltip lists each trade with its price, amount and either the change since a buy or a sale's realized P&L, switchable with *Show trades* (the period-summary cards show a % change only from a positive starting value, so a P&L going from −6.8k to −61k reads as an amount, not −793 %) — a **Price and trades** chart when one holding is selected (unit price in base currency, the trades at their traded price and a dashed FIFO average-cost line, i.e. the break-even), a **Purchase map** — every buy of the period as a dot at how far today's price is from what was paid, sized by amount, above zero in profit, with a tooltip giving the change in % and in base currency and today's price — a **money in and out per month** bar chart (buys minus sales per calendar month of the period, stacked by asset class, with totals and how many months had buys) — a **Compare with** selector over the value chart that replays the household's own buys and sales into a benchmark (each buy buys index units at that day's EUR close, each sale withdraws its proceeds, never below zero units) and draws that value as a dashed line, with the end-of-period difference stated; trades older than the index data are priced at its first stored close and the line is flagged partial (`/portfolio/benchmark-what-if`) — a **Drawdown** chart under the ROI chart (how far below its running high the TWR sat each day, with the deepest dip, the current one and the longest stretch under water, recovered or not) and a **Monthly returns** calendar (TWR per calendar month and year over the whole history, chained from a daily — never sampled — curve; months with nothing held are blank; `/portfolio/monthly-returns`) — a **ROI (TWR)** chart — time-weighted return that chains daily market returns between trades, so contributions and withdrawals don't count as performance — plus asset-class / holding / time-range filters, shown above the snapshot-based net-worth evolution).
- **Tickers are never translated**: symbols and ISINs (tables, charts, tooltips, alerts, the Home tile) are marked `notranslate`, so a browser's page translation cannot turn SOL into "SUN" or KAS into "WHAT".
- **Benchmark overlays** (Evolution → ROI chart, off by default): opt in to overlay market references — **S&P 500**, **MSCI World**, **Gold**, **Bitcoin** (the set is data-driven from a `benchmark` table, so more can be added with a seed row + a label, no chart changes). Each is normalized the same way as your TWR curve (0% at the period start, on the same % axis and date window), and only ever compared against **TWR** — never the money-weighted (XIRR) figure, where an index comparison would be meaningless. Benchmarks quote in USD but are shown in **EUR terms**, converted at each day's ECB rate so the comparison never silently embeds EUR/USD drift; the chart states this. Multi-select shows several at once, each a distinct line. The overlay always respects the current asset-class / holding / range filters and re-bases to 0% at the start of that window. Daily closes are stored in a dedicated `benchmark_price` table (independent of `price_history`) and read from storage, not fetched live at render time; where a benchmark lacks data for part of the window the gap is shown, not faked.
- **P&L percentages** (Portfolio tab totals and the Home Portfolio tile): the euro amounts are fixed, but each user chooses the base the percentages are shown over, in **Settings → Portfolio return percentages** — a per-account (not per-household) visual preference that changes only the denominators. Three bases:
  - **Return on invested capital** (default): unrealized, realized and total return all over the FIFO cost basis of open lots, so they share one base and add up like the euros.
  - **Return on net invested (own money)**: all three over net invested — the money contributed from outside the portfolio (open-lots cost − realized P&L, computed straight from those summary values so buys funded by prior sales cancel out). This is "your own money currently at risk"; also one shared, additive base. When net invested is ≤ 0 (you've withdrawn at least as much as you put in — "house money") the percentages show "—" rather than divide by a zero/negative base.
  - **Return on capital turned over** (the original behavior): realized % over the FIFO cost basis of every sold lot across the whole history, total return % over the total capital deployed (open + sold cost basis), unrealized % over open cost — a return-on-cost figure where money that is sold and reinvested deliberately counts in both terms, so heavy sell-and-rebuy trading (common with crypto) inflates the base and makes the percentages look small.

  No basis is time-weighted or money-weighted (the TWR chart and the XIRR card cover those). A percentage shows "—" whenever its denominator is zero or unavailable (e.g. realized % before any sale, or house money under net invested), never a fake 0%, and hovering a percentage shows the exact division behind it.
- **Net invested ("Own money")**: under the Invested figure — on both the Portfolio page card and the Home tile — a muted secondary line shows net invested (open-lots cost − realized P&L, the same value the net-invested percentage base uses) with an ⓘ that explains it: the money that actually left your pocket, with buys funded by prior sales cancelling out, and the subtraction instantiated. It is always shown regardless of the selected percentage basis (a fact, not a preference); when it is ≤ 0 the ⓘ explains "house money" — current positions funded entirely by realized gains. The main Invested number never changes.
- **Money-weighted return (XIRR)** (Portfolio tab): the annual growth rate of the money actually deployed, accounting for when it was deployed — the timing-aware complement to return-on-cost, and unrelated to the FIRE page's snapshot-based return figure. Computed live from the lot ledger: each buy is an outflow of its total cost (fees included) and each sell an inflow of its net proceeds, both in EUR at the lot's **frozen trade-time FX rate** (historical flows are never re-converted with today's rates), with the current market value of open holdings as a terminal inflow today. The rate is found by bisection with an expanding bracket, so it never diverges. The card label states the basis explicitly: **(XIRR, annualized)**, or **(XIRR, cumulative)** when the history spans less than one year — those show the cumulative money-weighted return instead, because annualizing short periods produces absurd numbers. The card shows "—" with a one-line reason when there are no trades, when an open holding is unpriced (the terminal value would be incomplete), or when the flows admit no rate (e.g. no money has come back and the position is worthless). The asset-type filter swaps in the same metric computed per class, server-side over that class's own lots and current value (XIRR cannot be derived from subtotals) — an unpriced holding blanks only its own class and the whole-portfolio figure. Its "How is this calculated?" disclosure spells out the flow count, date range and terminal value used.
- **Snapshot integration**: see [Portfolio prefill](#net-worth-snapshots) above — market classes are prefilled from live valuations, stay editable, and are frozen per snapshot for audit.
- **Notifications**: buy/sell lot changes can push a Telegram message (see [Notifications](#notifications-telegram)); CSV imports stay silent.
- **Price alerts** (Portfolio tab, shown only while the household has an active Telegram destination):
  - **What an alert is**: a one-shot target price alert per holding (`ABOVE` = price ≥ threshold, `BELOW` = price ≤ threshold) configured via the bell on each open linked non-fund position or the expanded row block; the header *"N active alerts"* counter opens the full alert list (active, fired, expired, and cancelled). Any household member can create, edit, cancel, or clear finished alerts; up to **50 active alerts** per household (`MAX_ACTIVE_ALERTS_PER_HOUSEHOLD`).
  - **Threshold currency & shortcuts**: targets are stored in the same currency and precision as the asset's stored price (never EUR-converted) so FX moves never trigger false alerts. Direction is inferred from target vs. current price (targets equal to or already satisfied by the current price are rejected); quick shortcuts fill *"Back to my cost"* or `±X%` from current.
  - **Not real time & cadence disclosure**: alerts are evaluated after each price refresh (scheduled jobs and *Refresh now*), against the current fresh price point only — never historical backfill/gap-fill rows and never stale prices (`>3h` crypto / `>4d` & global threshold for equities) or delisted (`Not listed by provider`) holdings. The alert form states the asset's real check cadence derived from the active scheduler crons and equity provider capability (`allowsIntradayRefresh`) and notes that spikes between checks are not seen.
  - **Once-only & expiry**: an alert fires at most once (guarded by a single conditional `ACTIVE → FIRED` DB update) and never re-arms automatically. Expiry defaults to **90 days**, with **30 days**, **custom date** (ending at `23:59:59` in `APP_DISPLAY_TIMEZONE`, defaulting to `Europe/Madrid`), or **No expiry**; expired alerts close silently without a Telegram message.
  - **Position closed & missing Telegram**: closing an open position (net quantity reaching zero) automatically cancels its active alerts with reason *Position closed*; deleting a holding or using *Delete all data* deletes its alerts. When Telegram is unconfigured or disabled, the alert endpoints answer **404**, all alert UI controls disappear, and existing active alerts are preserved without being evaluated until Telegram is active again.
  - **Delivery & retries**: transition to `FIRED` is decoupled from Telegram delivery; pending deliveries are retried across scheduled price refreshes and manual refreshes (across all households) up to **3 attempts** (`MAX_ALERT_DELIVERY_ATTEMPTS`) spaced at least **15 minutes** apart (`ALERT_DELIVERY_RETRY_MIN_SPACING`), showing delivered timestamps or errors (*"Sent on Telegram"* / *"Not delivered: …"*) in the alert list. The Telegram message reports the symbol, price reached and timestamp (with zone name in `APP_DISPLAY_TIMEZONE`), condition, open position quantity, EUR value & unrealised P&L, optional note, and a link to Portfolio.

### Assets (named)

Named things the household owns with a value of their own (property, vehicles, valuables) — distinct from the fungible asset *classes*. They live in an **Assets** tab under the Wealth hub and **add** to net worth.

- Each asset has a name, a type (`property` / `vehicle` / `other`) and an active flag, plus its **own dated value series** (the source of truth): add a value at a date any time; the latest entry is the current value.
- Mark an asset **inactive** (e.g. sold) to drop it from new snapshots; history is kept.
- One editor at a time: item details (name/type/active) and the value-history list are separate, and the summary card always shows the current value + date (never "no value yet" once entries exist).
- Snapshots read each active asset's value at the snapshot date (auto-filled, editable, frozen). Assets and simple liabilities share one layout — an asset **adds**, a liability **subtracts**.
- Full CSV export/import cycle (see [Assets CSV](#assets-csv)).

### Liabilities and amortizable loans

Named debts that **subtract** from net worth, in a **Liabilities** tab under the Wealth hub. A liability is either **simple** or an **amortizable loan**.

- **Simple liability**: name + active flag + its **own dated balance series** (like an asset, but subtracts). Same single-editor card: details vs balance-history list.
- **Amortizable loan** (mark a liability *amortizable* and set a **charge day**, 1–31; required): the balance is **computed by a schedule**, not typed.
  - **Multi-part**: a loan is one or more **parts** (e.g. a Florius mortgage with two parts under a unified instalment); the loan's total balance and instalment are the **sum of the parts**.
  - **Method per part**: French (default, constant instalment), German (constant principal, decreasing instalment), interest-only (bullet), zero-interest.
  - **Flexible part inputs**: principal + rate + **one of** {term in months, end date, instalment}; the other two are computed and shown read-only (term ↔ end date convert; entering the instalment computes the term).
  - **Start mode per part**: *from current balance* (outstanding + balance date → project forward, no past) or *from origin* (original principal + start date → full schedule including past payment history).
  - **Rate revisions** (dated, past dates allowed) recompute the schedule from each.
  - **Re-anchor** (origin mode): set the real outstanding balance at a date and the schedule reprojects from there — a safety valve for drift; earlier history is kept.
  - **Odd-days first period**: a mid-cycle start prorates the whole first instalment (interest and principal) by the fraction of the cycle the loan actually existed.
  - **Prepayments** are a separate action (record / simulate), not part of the definition: **reduce-term** (keep the instalment, finish earlier) or **reduce-instalment** (keep the term, lower the instalment — recomputed per method); *simulate* shows interest saved, new term and new instalment without saving.
  - **Payment history**: a read-only, month-by-month table split into **past (elapsed)** and **upcoming (projection)**, plus a **metrics** summary (principal/interest paid to date, outstanding, interest remaining, total interest over life, progress %). Corrections go only through prepayment / rate revision / re-anchor — rows are never hand-edited.
  - **Monthly job**: a background job advances each amortizable loan on its charge day, persisting the charged instalments (interest / principal / resulting balance) as generated history — **autonomous from transactions** (neither reads nor creates any), idempotent per (part, charge date), sharing the daily recurring-materializer cron.
- Snapshots and the tab show the **name**, never the UUID.
- Full CSV export/import cycle (see [Liabilities CSV](#liabilities-csv) and [Amortization CSV](#amortization-csv)).

Each liability also carries a **type** (*Mortgage* or *Other debt*, defaulting to *Other debt* and shown as a badge next to the name; informational only in this round — it changes no calculation) and a **"Counts toward net worth"** toggle (default on). Turning the toggle off keeps the liability's balance history or amortization schedule intact and still records its balance in new snapshots (shown in snapshot detail marked as *Not counted*), without subtracting it from net worth in new snapshots or in the Home *Current wealth* tile; every snapshot freezes whether each liability counted when it was taken, so changing the option later never alters existing snapshots. Creating a liability without loans requires its current outstanding debt (greater than zero) and an as-of date (default today, not in the future) written atomically alongside the liability so it never starts without a value; when *Contains loans* is on, the balance comes solely from its loan schedules and manual balance entries are disallowed so the two sources never coexist.

### Lending (Prestado)

Tracking-only records of money the household has **lent to other people**. They live in their own sub-tab under *Patrimonio → Prestado*, alongside snapshots, movements and liabilities. They are deliberately kept out of the money path: a lending **never produces a transaction**, does not affect income/expense totals, and is **not included in net worth**. The household uses them purely to remember what it is owed and how repayment is progressing.

- **Lending terms**: borrower name (free text), principal (positive), start date, optional description (≤ 500 chars), and one of three mutually exclusive interest models:
  - **No interest** — a 0 % lending.
  - **Simple interest** — a fixed annual rate applied to the remaining principal.
  - **Compound interest** — a fixed annual rate that capitalizes monthly or yearly.
  - The annual rate is required for simple/compound; the compounding period is required only for compound. A borrower can hold several independent lendings; the system never consolidates them.
- **Outstanding balance**: principal plus accrued interest from the start date (per the chosen model) up to "now", minus all payments applied so far. Interest stops accruing the moment the lending is settled or written off (frozen at its closing date).
- **Payments**: each lending has a list of received payments (date, amount, optional description). Allocation follows the standard banking order — a payment first cancels accrued interest up to its date, and only the remainder reduces principal; if it doesn't even cover the interest, no principal moves and the unpaid interest carries forward. When entering a payment the form shows, in real time, how the amount will split between interest and principal. Payments are soft-deletable and editable; any edit or deletion **recomputes the balance from scratch** over the remaining payments in chronological order.
- **Recurring repayment schedule** (optional, one per lending): frequency (weekly / monthly / yearly), the appropriate day field, an expected amount, and an active/paused flag. A daily background job materializes expected payments into the normal payment list (idempotent via a unique partial index on `lending_payments(schedule_id, payment_date)`); it shares the recurring-transactions cron entrypoint. Materialized payments are ordinary payments — interest-first, editable, deletable. Manual and scheduled payments coexist.
- **Status transitions** (owner-triggered): **settled** (saldado) when fully repaid, **written off** (incobrable) when it clearly won't be repaid. Both stop interest accrual and remove the lending from the active outstanding total, but the lending stays visible (and filterable) in the list. A written-off lending can be reopened.
- **Lending page**: opens with a header stating *"Money you lend to others — tracking only. Not counted toward your Wealth (a deliberate choice) and not linked to transactions."* (localized, disclaimer preserved). Provides a status filter (active / settled / written off / all), a "Prestar dinero" button, a click-through detail drawer (terms, payment history, outstanding balance, schedule, per-lending actions), and two "Export CSV" buttons (one for lendings, one for payments).
- **Home panel**: a compact tile on the Dashboard, rendered only when at least one active lending exists (no empty-state placeholder). Shows the total outstanding across active lendings, the active-lending count, the three largest active lendings by balance, the interest-first / not-in-net-worth reminder, and a "Ver todos" link to the Lending page.

### Analytics

Beyond raw lists, the app provides comparisons and projections.

The Dashboard (landing page) shows the current month and current year at a glance and adds a hero row of up to seven at-a-glance tiles: the two described below plus **Current wealth**, **Portfolio**, **Money lent**, **Cash** and **Pending bank movements**. Those five are data-dependent — they render only when they have something to show (no empty-state placeholder). Independently of that, each user can hide any of the seven tiles from *Settings → Home panels* (see Settings); the monthly/yearly summaries and expenses charts are always shown. The app logo in the header is a link back to this page from anywhere in the app (keyboard-focusable, Enter activates it; clicking it while already on Home does not add a history entry). On the login screen the logo is not a link, since Home is behind authentication.

- **Trailing 12-month savings rate**: primary number is the trailing-12-month rate; below it, the year-to-date and current-month rates. Beside the primary number, a small sparkline plots the trailing-12 rate month by month over the last 24 months so the trend is visible without opening Analytics.
- **Fixed cost of living**: trailing-12-month average of recurring (template-backed) expenses, expressed as €/day (÷30.44) and €/year (×12). A secondary line shows the same metrics including discretionary expenses for comparison. If fewer than 12 months of data exist, the average is taken over the months available and that count is shown.

The **Analytics** section is organized into six tabs — **Daily**, **Explorer**, **Composition**, **Changes**, **Trends** and **Money flow**. Composition, Changes and Trends group related sections on one scrollable page; old per-section URLs redirect to the right tab and anchor.

**Range selector.** Daily's pattern charts, Explorer (both panels), Cost of living and the Heatmap share one range control, with the same options everywhere: **3 months, 6 months, year to date, 1 year, 2 years, all time, or a custom from–to pair**. The same control drives Portfolio and Net-worth *Evolution*. Two granularities:

- **Month-bucketed views** (Explorer, Cost of living, Heatmap) snap a custom range outwards to whole months — a from of 14 March becomes 1 March, a to of 9 February becomes 28 February — and print the snapped span underneath (*"Whole months: Mar 2025 – Feb 2026 · 12 months"*) so the adjustment is never silent.
- **Daily's pattern charts** apply a custom range at day precision, since they bucket by weekday and day-of-month.

**Date format.** Every date the app writes out as text uses one order in every language — **day, named month, year**: `31 Jul 2026 – 2 Aug 2026` in English, `31 jul 2026 – 2 ago 2026` in Spanish. No per-locale reordering, so a range never has to be re-read against a different convention, and the named month is what makes day-first safe where a numeric `31/07` vs `07/31` would not be. The month-level snap hint follows the same order minus the day (`Sep 2025`). Native date *inputs* still show whatever numeric format the browser picks — that's the OS picker, not ours; the app-formatted text is the authoritative one. One formatter (`formatDayMonthYear` in `lib/dates.ts`) backs all of it, and month names come from that same source, so a month reads identically in a range label, a snap hint, a chart axis and a heatmap column.

Each view remembers its own range for the rest of the browser session, so moving between tabs and back doesn't reset it (see *Remembered filters and view preferences*). The Explorer also keeps its state in the URL — `scope`, `range` (+ `from`/`to` for a custom one) and `prior` for the main panel, `stacked` and `stackedRange` (+ `stackedFrom`/`stackedTo`) for the stacked one — so a view can be reloaded or linked; the URL wins over the remembered range, and a hand edit replaces the history entry rather than adding one. A custom range is only queried once both ends are set and correctly ordered; the endpoints reject a reversed pair or a span wider than 20 years. Where a range reaches further back than the household's history, every view uses the data that exists and states how much that was — nothing is padded or extrapolated.

- **Daily** (expenses only): a month calendar where each day is shaded by how much was spent, with a month summary (total, average per spending day, highest day) and prev/next/today navigation. Clicking a day opens a drill-down panel: the day's total, its per-category breakdown, the individual transactions, and how the day compares against the period's daily average and against the average for that same weekday (both labelled with the active range). Below the calendar, pattern charts show average spend by day-of-week and by day-of-month over the selected range.
- **Explorer** (expenses only): a per-category deep dive. Pick one expense category or a whole group to get stat tiles (average and median per month, highest month, lowest non-zero month) and a monthly bar chart with an optional prior-year overlay — always **the same span shifted back one year**, including for year-to-date and custom ranges (absolute and percent deltas in the tooltip); for a single category, a top-descriptions table lists where the money actually went within the range (occurrences, total, average per occurrence). A second, stacked panel charts any set of groups/categories as stacked monthly bars with an optional total line, for side-by-side composition over time. The two panels keep independent ranges.
- **Composition** — how spending is made up:
  - **Allocation**: donut chart of how income for the selected month or calendar year was split across expense groups (Home, Transport, Groceries, Shopping, Outings, Financial, Health, Personal), plus a "Saved" slice for the positive remainder. A ranked table below repeats the figures for exact reading.
  - **Cost of living**: essential vs non-essential monthly averages over the selected range (with the essential share as a percentage), plus per-category breakdown tables for both sides; each row clicks through to the transactions list pre-filtered by that category. The average is per month across the months of the range, and the caption names it — *"Average over Mar 2025 – Feb 2026 · 12 months of data"*. When the household's history is shorter than the range, the divisor is the months that actually have data and the caption's count says so.
  - **Recurring vs discretionary**: share of expenses generated by an active recurring template versus the rest, for a selected scope (current/past month, trailing 12, year-to-date, or any calendar year).
- **Changes** — what moved:
  - **Top movers**: top-5 increases and top-5 decreases in category spending for the selected month against a chosen baseline — same month last year, or trailing 6-month average. Categories absent from the baseline but with spending in the period surface separately as "New activity".
  - **Heatmap**: a category-by-month matrix where each cell's color intensity reflects spending. Colour is scaled per row so categories with very different magnitudes (e.g. Mortgage vs Books) are both readable. Range uses the shared selector; a toggle swaps the matrix to income categories; clicking a cell drills into the transactions list pre-filtered by that category and month.
- **Trends** — the long view:
  - **Year-over-year same-month comparison**: pick a month; compare totals and per-category breakdown across the last N years for which data exists.
  - **Year-by-year comparison**: pick years; show monthly income / expenses / savings as one line per year over a 12-month X axis.
  - **Trailing 12 months**: income, expenses and net savings per month over the last 12 months, plus the savings-rate line.
  - **Forecast**: per category, project the next 1–12 months. Method (the app's single estimator, shared with the Money flow month projection): **recurring + discretionary**. The recurring part is deterministic — every occurrence of the category's active recurring templates plus every **detected recurring expense charge** (shared via `analytics.recurring`, deduplicated against templates, honouring `not_recurring` and `split` decisions, and fingerprint-cached), cadence-aware (weekly, monthly, quarterly, yearly). A single unmatched expense in the same category within `RECURRING_AMOUNT_TOLERANCE` during a gap month is attributed to that charge's footprint (shown locally alongside merged variants in Spending review); a detected monthly charge skips a calendar month only conservatively, when absent in that same calendar month in both of the last two years (at least 24 months of history). The discretionary part is the moving average of the category's remaining **non-template, non-detected** amounts over a configurable window (3 / 6 / 12 complete months before the current one; the running month is never part of the basis, and no transaction is ever counted in both terms), divided by the months the household has data for — the same short-history rule as Cost of living — and never below zero (refunds can't project negative spending). The month projection's per-group mode (below) goes through the same estimator, but over a whole future month both modes expect exactly that average, so the Forecast reads the same whatever the modes are. Cells with a recurring component are highlighted. The window is a per-browser preference shared with the month projection, so both views always estimate a category alike.
- **Money flow** (*Flujo del dinero* — deliberately not "Cash flow", which would collide with Wealth → Flows → Cash): a Sankey diagram of where money came from and where it went in a selected period. Income categories on the left flow into a single "Money flow" hub; the hub flows out to expense **category groups** by default (a toggle switches to leaf categories), plus a **"Saved"** node for the positive remainder — the same `max(income − expenses, 0)` rule as Allocation's Saved slice. When expenses exceed income, a **"Deficit"** node on the left feeds the hub with the shortfall instead (a Sankey cannot draw negative flows; the imbalance is never dropped or clamped). Likewise, an expense group (or category, by category) whose refunds exceed its spending in the period cannot flow out of the hub: it feeds it from the left as a hatched **"Net refunds in <group>"** node for its absolute amount, so both sides always sum to the hub while Expenses and Saved keep their netted values. Nodes below **2 %** of their side's total collapse into a per-side **"Others"** node whose tooltip lists the collapsed members; tooltips show the absolute amount and the share of that side's total. Scope selector: selected month, trailing 12 months, year to date, any calendar year, or a custom from/to range. The backend endpoint reuses the exact aggregation behind Allocation, so for the same period the per-group figures of both tabs match to the cent. Node colors are stable per group/category and shared with Allocation. An empty period shows a friendly message instead of an empty chart; on phones the diagram scrolls horizontally inside its card rather than shrinking below readability. Every amount in the tab (node labels, tooltips, totals line, pinned details, the month projection) is written with cents and thousands grouping even on four digits (`9.132,18 €`, `+9.449,99 €` in Spanish, where plain Intl would print `9132,18 €`); formatting is client-side, so the API responses are unchanged.
  - **Show contributions and withdrawals** (*Mostrar aportaciones y retiradas*, **off by default** for everyone, remembered per browser like the other Money flow preferences; API `movements=true`, response block `movements`): adds the contributions and withdrawals you record as **movements** in Wealth → Flows for the period — never the portfolio, so lot buys/sells in Wealth → Portfolio, price changes and gains or losses are not reflected. The **Breakdown** selector governs movements like it governs expenses: **by group**, contributions are one **"Contributed to wealth"** node on the right and withdrawals one hatched **"Withdrawn from wealth"** node on the left; **by category**, there is one node per asset class (Crypto, ETFs, Funds, Stocks, Pension), withdrawals as hatched **"Withdrawn from <class>"**. Both are drawn in their own indigo token, distinct from income, and both breakdowns give the same hub, the same balancing term and the same totals line. Movements on the Cash class and debt payments are left out. A movement has no counterpart, so every contribution or withdrawal on a non-cash class counts as money moving between cash and that class: moving money from one class to another shows as one withdrawal from the first and one contribution to the second. The balancing term becomes `income + withdrawals − expenses − contributions`: positive is **"Stays in cash"** on the right, negative is **"From cash"** on the left (in place of Deficit), so the diagram balances exactly. Income, expenses, Saved, Deficit and the savings rate keep their definitions everywhere — a withdrawal is not income and a contribution is not an expense; the totals line adds **Contributed** and **Withdrawn** as separate figures (named apart from Portfolio's "Invested", which is cost basis) and ends with **Cash**, the signed balancing term (e.g. "Deficit €800 · Withdrawn €1,200 · Cash +€400"). With the option on, each column keeps the data's order instead of the chart library's own sorting: on the right, expense groups (largest first), then contributions, then "Stays in cash"; on the left, income categories, then net refunds, then withdrawals, then "From cash". By category, a class node's tooltip lists its largest movement descriptions (then "and N more", with undescribed movements grouped into one line), and clicking or tapping it pins those details with a link to Wealth → Flows → Movements filtered to that class, type and period; by group, the tooltip and pinned details list the classes behind the figure with their amounts, largest first, and the link filters by type and period only. Amounts are in the household currency, as movements are recorded. With the option off the request, the response and the diagram are exactly the plain ones (no movements query). The month projection never includes contributions or withdrawals and says so in its footnote while the option is on. A browser that turned the option on under its former name ("Show investments") keeps it on.
  - **Month projection** (only when the scope is the **current month**; past months, ranges and years show nothing — projecting the past means nothing): a second, visibly distinct Sankey below the real one (muted nodes with dashed outlines, faint links, a "Projection" badge) of how the month is expected to end. Per category and side: `projected = actual to date + recurring still due + discretionary term`, where the discretionary term depends on the group's **projection mode** (below). *Actual* is the same whole-month aggregation as the real panel (it matches it to the cent at any instant); *recurring still due* is every occurrence of an active template not yet materialized plus every detected recurring expense charge not yet observed this month (respecting the same conservative 24-month skipped-month mask, deduplicated against templates), at its typical amount; the *discretionary average* is the Forecast's non-template, non-detected moving average, and the month's discretionary spent excludes both template and detected recurring transactions so nothing is ever counted twice. In `ENVELOPE` mode, once the month's discretionary spending passes the average the estimate is zero and the projection equals the actuals, so it converges on its own; in `PRORATE` mode the term shrinks day by day to zero on the last day. Saved / Deficit, the 2 % "Others" rule and the node colors are shared with the real panel; the nodes read "Saved (projected)" / "Deficit (projected)". The panel has its **own Breakdown selector** (by group / by category, always starting at *by group*), independent of the real panel's, so the two can show different breakdowns side by side. The header names the basis ("Based on the last 3 months (Jul–Sep 2026)", or "2 of the last 3" with a short history) next to the window selector shared with the Forecast; each node's tooltip breaks its amount down ("€1,890.12 actual + €350.00 recurring still due + €38.84 discretionary estimate (Jul–Sep 2026 average) = €2,278.96 projected", or for a prorated group "… + €91.96 prorated discretionary (Jul–Sep 2026 average × 5/31 days remaining) = …", or says everything has already happened); an assumptions line gives the day of the month and elapsed share, the months the average covers, the recurring rule and where the projection modes are set; the totals row reads Projected income / Projected expenses / Saved (projected). On day 1 with nothing recorded it still shows the pure projection (recurring + history). **Clicking (or tapping) an income or expense node — its bar, its label or the ribbon flowing to it — or pressing Enter/Space on the focused node switches it to actuals only** — "this one won't move further this month": its recurring still due and discretionary estimate are dropped, the node shrinks to its actual and switches to the solid real-panel look, and its tooltip reads "projection disabled — showing actuals only (€X estimated remainder excluded)"; click again to restore. The totals, hub, Saved and Deficit are recomputed client-side from the per-node components the endpoint returns (flow stays conserved; Saved turns into Deficit if the sign flips); a disabled node never folds into "Others", and one with nothing actual yet stays as a thin outlined sliver so it can always be clicked back. Refunds that pushed a node's actuals below zero draw it as that sliver while the totals keep the exact figure. "Others", the hub, Saved and Deficit are not clickable, and neither are their ribbons. Ribbons are a pointer shortcut only (the node is the single keyboard stop); bar, label and ribbon brighten slightly on hover. While any node is off, the totals row says "projection disabled for N groups/categories" with a **Restore all** button. The node toggles are independent of the modes: a disabled node drops its recurring still due and discretionary term whatever its mode, and Restore all brings back the configured mode. **Configure projections**, a collapsible line between the totals and the assumptions (always collapsed on load, never remembered), explains both modes with this month's numbers ("Prorate remaining days: average × 5/31 days remaining") and lists every expense group with a *Full month average* / *Prorate remaining days* selector: first the groups the diagram draws, in its order, then the rest (no estimate, or folded into "Others") in catalog order; the order is taken when the section opens and stays put while it is open. A change saves immediately, recalculates the panel and shows "Saved" — or an inline error, leaving the stored mode as it was. "Others" is not listed. The real panel stays read-only. The breakdown choice and the disabled nodes are throwaway exploration state: they reset on reload, and the disabled nodes also clear when the projection's breakdown or the window changes. Apart from the projection modes, nothing is persisted.

    **Projection modes.** How the discretionary term is estimated for the month in progress:
    - **Full month average** (`ENVELOPE`, the default): `max(0, discretionary average − discretionary actual to date)` — the group ends the month at its average. Right for groups dominated by a charge that lands late in the month (Home with the mortgage).
    - **Prorate remaining days** (`PRORATE`): `discretionary average × days remaining / days in month`, with `days remaining = days in month − today's day`. Today counts as elapsed, as in the "Day N of M" line, so day 1 already leaves out 1/M and the last day expects nothing more. Right for genuinely variable groups (Groceries, Outings, Transport…), where the envelope over-projects late in the month. Each category's term is rounded to the cent, half even.

    The mode is persisted **per household and expense group** (any member can change it; no stored value means `ENVELOPE`, so adding the setting changed no number). With the breakdown by category each category uses its group's mode; a group's figure is the sum of its categories' (also for the envelope: per category, then summed). Income has no groups and always uses `ENVELOPE`. The 2 % "Others" node has no mode of its own: it is the sum of its members, each projected with its own group's mode. Both terms are computed in one place, the estimator shared with the Forecast. API: `GET /api/households/{id}/projection-modes` lists all eight groups with their mode; `PUT …/projection-modes/{group}` with `{"mode": "PRORATE"}` sets one — an unknown or missing mode is a 400 `INVALID_PARAMETER` naming `mode`, an unknown group one naming `groupCode`.

- **Spending review** (*Revisión del gasto*, `/analytics/review`): always available, with or without AI. Defaults to the **last complete month** with trailing-12-month context; the current month is selectable as an explicit **pace review** (from day `AI_REVIEW_MIN_DAYS_ELAPSED` onward). Empty or stale months (no recent non-template expenses) are not reviewed as a month — the tab offers switching to the **last month with data** or running a **12-month savings-only** review instead.
  - **Deterministic report skeleton & underlying data (no AI required):** `GET /api/households/{id}/analytics/spending-review/candidates` (fingerprint-cached like FIRE history) deterministically selects and orders every section and finding:
    - **Since last month** (top of tab, omitted when empty): pure clock-bound recomputation of the previous complete month (no stored snapshots) reporting stopped recurring charges, newly detected recurring charges, recurring amount changes, and `compared` decisions that expired or resurfaced.
    - **Summary** over expenses, income, net savings and savings rate vs 12-month norms, plus a rule-based diagnosis sentence decided against **median** expenses, **median** income, and **median** savings so exceptional bonus or travel months never distort a typical month's diagnosis, using named in-line thresholds `SUMMARY_IN_LINE_PCT` / `SUMMARY_IN_LINE_ABS_EUR`.
    - **Where the money could be saved** prioritized by cancellable recurring charges and avoidable fees ≥ `SAVINGS_MIN_ANNUAL_EUR` (smaller ones stay in Underlying data and count in **and N more**), negotiable recurring charges with a price increase, frequent non-essential merchants with ≥ 3 purchases, and uneven habitual categories with median > 0 and ≥ `LUMPY_MIN_ACTIVE_MONTHS` active months whose single peak month accounts for < `HABITUAL_PEAK_OUTLIER_MIN_SHARE` (50 %) of the 12-month above-median excess (dominant-peak categories are excluded from Savings and stay in *What changed* and *Underlying data*; zero-median categories never appear in Savings; when at least one habitual category qualifies, one Savings slot is reserved from the merchants ceiling). Cancellable recurring charges wire a deterministic `Simulate in Money flow` scenario reducing that category by the charge's monthly cost delta.
    - **What changed** with the top income category mover (category-only, never payer or employer names) whenever monthly income deviated from its median, top period expense increases and their merchant drivers (linking unlabelled drivers directly to `/transactions?...&unlabelled=true`), price changes on `action = none` and kept recurring charges as plain facts, and zero-median occasional categories.
    - **Budgets** overruns only, reporting how many of the last 12 months the category exceeded its budget alongside its trailing 6-month average, flagging persistently under-sized monthly budgets, noting when a category with a near-zero median and concentrated spending fits an annual budget better, and linking straight to `/budgets` for that period and category.
    - **Coming up** (next `UPCOMING_WINDOW_DAYS` = 60 days, omitted when empty): non-monthly recurring charges only (`quarterly` and `yearly` — no monthly charges and no amount threshold), ordered by expected renewal window with a compare-before-renewal note on negotiable categories.
    - **Decision memory** (`GET`/`POST`/`DELETE /api/households/{id}/analytics/spending-review/decisions`, stored household-wide with stable cross-month keys): any member can mark a finding **I keep this** (permanently hidden from Savings; later price hikes appear under *What changed* as plain facts), **Already compared** (snoozed for `DECISION_COMPARED_SNOOZE_MONTHS` = 12 months, resurfacing early if the charge rises > `DECISION_RESURFACE_PCT` = 5.0 %), **Not recurring** (excluded by `RecurringChargeDetector`), or **These are different things** (splits a merged payee cluster; later-month new variants attach to one matching side or stay unattached without re-merging). Decisions apply before selection so freed slots refill automatically, apply to the AI payload too, and are listed with status (including `inactive`) and Undo under **My decisions** in **Underlying data**.
  - **Optional AI prose writer & follow-up Q&A:** when instance `AI_API_KEY` and household *AI features* are enabled (`GET`/`POST`/`DELETE /api/households/{id}/analytics/ai-review`, `POST …/{runId}/followups`, owner-only `GET …/ai-review/payload-preview`), sends only the pre-selected sanitized findings, summary figures, and sanitized `upcomingCharges` / `sinceLastMonth` entries (with channel-first counterparty classification, P2P/person anonymization, IBAN stripping, and no merged variants, emails, raw descriptions, dates, or IDs). Household owners can expand **Show exactly what will be sent** before any run to inspect the exact JSON bytes built by the same builder. The model only writes titles (no numbers) and 1–2 sentences using `{f1}`…`{fN}` placeholders — it cannot add, drop, or reorder findings. The app formats every figure through its own locale formatters and falls back per finding (or summary) to deterministic localized templates if any item is omitted, drops/contradicts the summary diagnosis, or contains a raw digit or banned jargon term. Follow-up Q&A remains citation-grounded against the persisted payload snapshot. Supports Markdown export.

#### Ask: questions turned into filters

An **Ask** box (*Pregunta*) in the Explorer's header and in the transactions list's header — one component, one endpoint — turns a natural-language question into filters those views already have. The model **only translates**: it never sees a movement or an amount and never answers with figures; the app runs its existing view with the filters and shows what it understood so the member can correct it. Part of the household's *AI features* (see *AI features*); without them the box does not exist.

- **Filters** — one object: direction, the categories or groups asked about (one or several), a range (a preset — 3m, 6m, ytd, 1y, 2y, all — or a from and/or to; none means all time), refunds only, and the Explorer-only prior-year overlay. The model returns those filters and nothing else; it never chooses a view.
- **Which view — the app decides, deterministically.** Asked from the transactions list, the answer always stays on the list. Asked from the Explorer, it stays on the Explorer when the Explorer can show it — expenses of one or more categories or groups over a period with a start — and otherwise opens the transactions list, the line saying why: *income questions*, *refund questions*, *questions without a category or group*, *periods without a start* "open the transactions list". So "how much income so far" lands on the list from either box. On the Explorer one category or group fills the main panel, with the prior-year overlay on when the question compares with the year before; several fill the stacked panel (which has no overlay). The overlay is Explorer's alone: the list ignores it silently, and it is never reported as unsupported. The list filters by one category or group at a time, so with several it applies the rest of the filters and the line says "the list shows one category at a time"; its *Better in Explorer →* link carries the full set.
- **Open-ended periods**: "so far", "to date", "hasta ahora" with no other period mean the *All time* preset ending today, and the line says "all time"; "so far this year" is *Year to date*. On the transactions list a preset becomes the same whole months the Explorer shows, ending today, and the line shows those dates rather than the preset's name ("1 Jan 2026 – 28 Oct 2026", "all time until 28 Oct 2026").
- **Applying** — the app navigates to the view through **the same URL parameters the manual controls write** (a test asserts the URL and the backend request are identical either way), and shows an **"Understood as:"** line in words — *Explorer · Outings → Restaurants & bars · Jun 2025 – Aug 2025 · no prior year* — with a **Clear** button (it takes the question's filters off again while they are still the ones on screen; hand edits made since are kept). Every filter stays editable by hand.
- **Cross-link** — built from the same filter object with each view's own URL serialiser: on the transactions list, when the Explorer can show the filters, **"Better in Explorer →"** (*Mejor en Explorador →*); on the Explorer, always, **"See transactions →"** (*Ver movimientos →*) — with several categories the list then shows them all and says it shows one at a time. The link carries the filters only, and the "Understood as" line follows to the other view.
- **What cannot be applied is said, never approximated**: there is no filter by member, account, merchant/free text or amount; the model is told so and reports such parts, which the line names ("Can't filter by member or city"). If everything asked for is unsupported, nothing changes.
- **Not understood** — an unreadable answer, an unknown category or group, a category of the wrong direction (the Explorer is expenses only), a reversed range, a range starting after today or ending after the current month, or a confidence below 0.85 — shows "I didn't understand the question"; nothing is applied and the manual filters stay as they were.
- **Relative dates** ("this month", "last summer", "since the year started") are resolved by the model from the date the app sends; a range may end on the last day of the current month, so "this month" is valid as naturally answered.
- **What leaves the instance**, per question: the question text, today's date, the UI language, the category catalogue (code, name, group, direction) and the filter schema. **Never** amounts, movements, account, member or household identifiers.
- **One question at a time per member** (the box is disabled while it runs; a second request answers `409 QUESTION_IN_PROGRESS`). Nothing is stored — no run table; the "Understood as" line lives in the browser's memory until a reload. The question text is **never logged**, in any environment: one `ai_question` line per question records household, user, the view asked from, the view chosen (and why, when it differs), valid or not (and why), the *kinds* of unsupported filters, the question's length, tokens and latency. A provider that does not answer after one retry is a `502 QUESTION_PROVIDER_ERROR`, shown as its own "AI is unavailable right now" message — never as "I didn't understand" — with nothing applied.
- **Placeholder**: an example question naming the household's expense category with the most confirmed (non-refund) transactions in the last 12 months, or the first expense category in catalogue order when there are none. One query (`GET /api/households/{id}/questions/example-category`, gated like the rest), cached in the browser with the catalogue and refreshed with it.
- **Endpoint**: `POST /api/households/{id}/questions` `{question (≤ 300 chars), language: en|es, askedFrom: explorer|transactions}` → `{understood, target, reason, expressibleIn[], filters, unsupported[]}` (any member).

### FIRE projection

Long-term wealth projection toward financial independence, derived from the household's actual data (spending, savings, movements, snapshots) with manual overrides always available.

- **Frame contract:** everything simulated is **nominal**; every amount a member types (spending overrides, manual contributions, custom tier target, cash-flow events including one-time lump sums) or the app derives from data is **in today's money** and is inflated exactly once to the year it is used; *"Today's buying power"* is a display transform that divides by inflation exactly once from the snapshot year (historical points before the snapshot year stay in their recorded own-year euros, and drawdown buying-power percentiles are deflated per trial by `(1+i)^(h+k)` on the backend before percentiles are taken).
- **2026-11-13 correctness fix:** a regression since `669a369` (2026-10-28) caused spending tiers to be tested against un-inflated `targetToday` and double-taxed drawdown withdrawals; fixing this (and indexing custom targets and lump sums from today's money, plus aligning year-1 drawdown withdrawals to hit-year money `× (1+i)^h`) shifts hit years later and lowers odds to their true inflated values.
- **Asset-mix suggestion:** *Suggest from asset mix* produces a weighted **nominal** annual return and volatility estimate from the latest qualifying snapshot.

- **The photo (first-visit explainer, headline and four numbers):** an optional three-sentence explainer above the headline introduces what FIRE means, what the estimated year represents, and that every figure comes from the household's own data (remembered as closed per browser once dismissed). The **headline** instantiates a plain-language summary against the household's persisted **reference plan** (a reference tier, default FIRE, and a reference return scenario, default the middle-mean scenario). Directly below it sit four numbers: current coverage (`%`), estimated year, monthly contribution (with its source: manual, from savings, or from movements), and savings rate.
- **What-if sandbox:** a *What-if* button next to the headline opens the six ephemeral sandbox controls (monthly contribution, monthly spending, horizon, SWR, one-time lump sum, and returns shifted by ± points a year) directly under the headline, along with two one-tap question buttons (*"What if we save €100 more a month?"* and *"What if we spend 5% less?"*) — the same values as the first two levers below. *Spend less* cuts both spending bases (the essentials base is shown under the spending field), so it also moves *Essentials only*. The preview API also accepts `monthlyEssentialSpending`, `returnShiftPct`, a replacement `cashFlowEvents` list and a whole unsaved `settings` form (projected in place of the saved settings, nothing persisted, and refused with exactly the 400s Save returns — same validator, including `FIRE_LUMP_SUM_NOT_SIMULATED`); a return shift cannot be applied to the plan, the rest can. While active, the headline carries a *what-if* badge, every changed figure across the photo, tier strip and matrix shows its `saved → what-if` delta, and *Back to my plan* closes and discards the preview. Nothing is persisted unless an owner explicitly applies it.
- **Estimated year:** the estimated year of a tier under a scenario is the first year by which **at least half of all Monte Carlo trials** have reached that tier (a trial counts from the first year it reaches its target, even if it later dips back below). When fewer than half reach it within the horizon there is **no year**: the photo, tier strip and matrix show *Beyond {horizon}*, the headline switches to "you will most likely not get there before {horizon} (N% chance)" plus, when the reverse solver has a positive answer, "With €X more a month you would", and the settings show the `+10 years` horizon hint. A year therefore exists exactly when the odds are at least 50 %. Drawdown survival is always phrased as conditional on getting there. The API carries it as `estimatedYear` / `coastEstimatedYear`; the median among only the reaching trials stays available as `medianYearAmongReaching` / `coastMedianYearAmongReaching` but is not displayed. Because a trial counts from the first time it reaches the target even if it later falls back below, the estimated year is never later than where the chart's median line crosses the drawn target and can be one or two years earlier, more so the more the scenario swings. The chart marks it with a vertical line (*half of the simulations have got there*) for the reference tier under the reference scenario only, in both money modes; there is no marker when there is no year or in the drawdown view.
- **One percentage format:** every percentage on the FIRE page goes through one formatter with the locale's spacing (*"65%"* in English, *"65 %"* in Spanish), headline included, so two styles never meet in one sentence; every date is written day, month name, year (*1 Dec 2025* / *1 dic 2025*), never ISO. Spanish copy speaks to the reader as *tú*, enforced by a test over the `fire.*` keys. The chart's history line is *Qualifying investments, history* / *Histórico de inversiones elegibles*. The estimated year's secondary label reads *half of the simulations*, like the chart marker, and the three new sections' technical names (coverage over time, attribution, sensitivity) appear only inside their *"How is this calculated?"*.
- **Reproducible results:** each projection draws its Monte Carlo returns from fresh random streams seeded with a fixed constant plus the scenario index (accumulation, drawdown and Coast each on their own stream), so the same inputs always give the same odds and years, and every what-if, lever and historical point sees the same market paths as the photo. Differences between them therefore come from the change alone, not from simulation noise.
- **Tier strip:** a single row showing Lean FIRE (*Essentials only*), FIRE (*Your current spending*), Fat FIRE (*Spending × multiplier*), and optionally *Own target*, with the reference tier highlighted. Each item displays its target amount, coverage bar, and estimated year and probability under the reference scenario. Coast target/share, estimated annual tax, and the question-first *"How is this calculated?"* explanation live inside a collapsed disclosure per tier, followed by a single combined footnote for tax and snapshot date.
- **Scenarios × targets matrix:** one table with scenarios by **name** (Conservative `4.0% ±5.0%` / Base `6.5% ±10.0%` / Optimistic `8.5% ±15.0%` by default for new households — history-anchored nominal arithmetic means with a modest haircut, matched to bonds-heavy, 60/40, and all-equity volatilities; existing households keep their stored scenarios untouched). A scenario the household never renamed stores no name and is shown with the localized default in the viewer's language (Conservative/Base/Optimistic — Conservador/Base/Optimista — by ascending mean, *Scenario N* / *Escenario N* beyond three); *Restore defaults* and new households write no name, and a stored name equal to a default in either language counts as unnamed and is cleared on the next save (no data migration) as rows and enabled tiers as columns, highlighting the reference cell. A toggle switches between *Reach* (estimated year · probability, plus a second line `needs +€X/month` whenever a monthly shortfall exists), *If reached, lasts N years* (post-retirement drawdown survival among the trials that reach the tier), and *If we stop contributing today* (Coast FIRE target and probability).
- **Chart and assumptions:** defaults to three series — historical qualifying wealth, the reference scenario (`p50` line with `p10–p90` band), and the reference tier's target curve — with toggle groups to overlay other scenarios (and their bands), other targets, or cumulative net contributions, plus Future money / Today's buying power and Accumulation / Drawdown switches. The actual money-weighted annualized return (XIRR) and any uncovered-months caveat sit inside the chart's *"How is this calculated?"* block. Beside the chart, the **Assumptions** panel summarizes starting wealth, contribution, savings rate, spending bases, SWR/inflation, and tax treatment.
- **How you have done (coverage over time):** a section under the tier strip with an always-visible line, *"A year ago: 14% · 2049. Today: 17% · 2046."* (the earlier point is named by its date when the closest one is not about a year back). Each point is the photo **as if looked at on that day**: the qualifying wealth of that snapshot, the spending base with today's window and method but ending at that date's month, and **today's** settings (SWR, inflation, tax, scenarios, events, contribution source), so points compare with each other. A derived contribution is taken as of each date; a manual one uses today's amount at every point, and the explanation says so. Points are the last snapshot of each past quarter plus today's photo (at most 39 past points, ten years); a past point whose derived spending window is not full is left out, and the section says how many were left out and why. Expanded, it shows coverage as a line with each point's estimated year and chance in the tooltip, and as a compact table on phones. With no point it shows a plain message; with a single snapshot, a sentence and no chart. The current point is by construction identical to the photo (an invariant in the suite). Cost: one Monte Carlo run of the reference scenario per past point (no percentiles, Coast or drawdown), e.g. 13 runs for a household with 13 quarters of full spending history; it is fetched after the photo has rendered and cached (see below). API: `GET /api/households/{id}/fire/history`.
- **Where the change came from (attribution):** today's coverage of the reference tier against the point closest to 12 months earlier (the date used is shown; a selector offers the other points, `GET …/fire/history/attribution?from=YYYY-MM-DD`). The change in coverage `C = W / T` is split into **what you put in** (`N`, net movements into qualifying classes after the earlier snapshot up to today's), **what the market did** (the rest of the change in qualifying wealth, `ΔW − N`) and **change in what you need** (the target moving with the spending base, which carries the price rises actually lived, and — with capital-gains tax on — with the taxable share of a withdrawal). The method is the two-factor Shapley (midpoint) split, so the order the causes are measured in does not matter and the cross term is shared half and half: wealth part `= ΔW × ½(1/T₀ + 1/T₁)`, split linearly into `N` and `ΔW − N`; need part `= ½(W₀ + W₁) × (1/T₁ − 1/T₀)`. They add up exactly to `C₁ − C₀`; shown parts are rounded to tenths by largest remainder so they also add up to the shown total. There is no "other" bucket. When no qualifying movement was recorded between the two dates, or recording began after the earlier one, contributions and market are shown merged as *change in your wealth* with a notice. Presented as one sentence (*"You gained 3.0 points: +2.1 from what you put in, +1.4 from the market, −0.5 because you need more."*), a waterfall, and the same breakdown in euros. No extra simulations.
- **What moves your year most (levers):** a collapsed section whose table runs six what-ifs through the sandbox on the reference tier and scenario: put in €100 more a month; spend 5% less (both bases); a one-off €10,000 today; withdraw your SWR − 0.5 points (*"Withdraw 3.5% instead of 4%"*, more prudent, so it delays); returns one point higher / lower (marked *not in your hands*). The values are named constants (`FireLeverValues`). Each row shows the estimated year (and how many years sooner or later) and the change in the chance of getting there in percentage points; rows are ordered by that change, because the year moves in whole steps, and rows that delay stay visible in red. Spending levers do not apply to an own target and say so. Opening a row loads exactly its values into the what-if. The collapsed header shows the result, not the mechanism: *"Biggest lever: spend 5% less (+8 points)"* (the lever in your hands that most raises the chance; until the levers arrive, *"Six possible changes and how much each one moves your year"*). Cost: six reference-scenario runs, fetched in the background once the photo has rendered and cached like the history. API: `GET /api/households/{id}/fire/levers`.
- **Section cache:** history and levers are cached in memory (64 entries, least recently used) under a key made of the household, the full settings, today's date and a fingerprint of the household's snapshots and their values, qualifying movements, transactions and category essential flags. Any change to one of those is a different key, so nothing has to remember to evict; the photo itself is not cached. Hits and misses are counted in `sl_fire_section_cache_total{section,outcome}`.
- **Life-event templates:** Advanced → Cash-flow events has *Add from template*, which asks in plain language and creates ordinary events (no new kind, no engine change): *The mortgage ends* (a spending decrease from a year, prefilled with the monthly average of the Mortgage category over the current window, blank without data — `GET …/fire/templates/suggestions`), *The state pension starts* (a decrease in the spending to cover from a year, blank, with a line on where to get an estimate), *Part-time income* (a decrease from one year and the matching increase from another), *A big one-off expense* and *A one-off inflow* (a lump sum taken out or put in). Every template says its amount is in today's money and previews its effect through the sandbox — estimated year and chance, before → after — before it is added; saved events keep the template they came from (`template`, display only), so the section summary reads *"Mortgage until 2038 · pension from 2052"*.
- **One-off amounts that would do nothing:** the engine adds lump sums from the year after the latest snapshot's year. A `lump_sum` dated in or before that year is rejected — inline in the events form and by the API (`400 FIRE_LUMP_SUM_NOT_SIMULATED`) — and one dated after the horizon is flagged as counting only once the horizon reaches it.
- **Stale spending notice:** when the last `STALE_SPENDING_MONTHS` (2) complete months of a derived spending window have no expense at all, the photo and the attribution sentence say *"No spending recorded since August 2026 — the target is probably understated."* (API: `spending.noSpendingSince`); the calculation is unchanged.
- **Settings — Plan and Advanced:** **Plan** (always visible) groups the everyday questions: horizon (default for new settings: `currentYear + 25` rounded to the nearest multiple of 5, with distance help text and a `+10 years` action when `< 10` years remain or the reference target is not reached), SWR, inflation, monthly contribution and source, reference tier, reference scenario, and which tiers to show. **Advanced** holds six collapsed sections with live one-line summaries: spending bases (lookback window, mean/median, partial-month exclusion, and inline *Override* links for essential/total spending), return scenarios (plain-language intro, section-level `default` badge when the full set matches the current seeds, per-row `ⓘ` showing nominal mean, exact typical compound growth `exp(μ_ln) − 1`, and real equivalent, plus a *Restore defaults* action with confirmation that resets the set to the current seeds and selects the middle scenario), drawdown years & Fat multiplier, what counts as investment (qualifying asset classes), capital-gains tax (editable Spanish Ley 7/2024 brackets and gain-share fallback), and cash-flow events & life phases. Saving is owner-only; derived values are never persisted. Every derived figure in the settings — the essential/total spending bases (with the stale-spending notice), the section summaries, the SWR, inflation, Fat-multiplier and tax effect lines, the contribution sources and the gain share — follows the form, not the last save: while the form differs from what is saved, the card asks the preview for the whole unsaved form (`settings`, debounced, only once the form would pass Save's validation) and reads each figure and the text describing it from that one answer, so they never disagree. Until the answer for the current form arrives, the previous figures stay on screen dimmed together with the texts that describe them, and each section with changes carries a *Not saved yet* badge until Save.
- **Natural-language What-If bar (AI):** shown inside the What-If sandbox when *AI features* are on (`POST /api/households/{id}/fire/question`). Sends only the user's question, today's date, UI language and event template names — never balances, spending or FIRE figures — and translates relative/absolute changes and future cash-flow events straight into the What-If controls.
- **AI Plan Review tab:** shown on `/fire` when *AI features* are on (`GET`/`POST`/`DELETE /api/households/{id}/fire/ai-analysis`, `POST …/{runId}/followups`). Persists per-household diagnostic runs (`fire_ai_analysis_runs` / `fire_ai_analysis_followups`) over pre-computed FIRE summary metrics (projection headline, tiers, scenarios, assumptions vs history, XIRR, attribution and levers — never raw transactions, counterparties, IBANs or IDs), verifies every cited `{path, value}` against the snapshot, compares progress since the previous completed run, lets members export Markdown or ask follow-up questions, and wires sanitized `suggestedWhatIfs` directly into **Preview in What-If**.

### Remembered filters and view preferences

Filters and view choices survive moving between tabs, so coming back to a view finds it as it was left. Everything is kept in the browser, per household (one household's selected holding never shows up in another), and nothing is sent to the server. Two lifetimes, on purpose:

- **For the browser session** (`sessionStorage`, gone once the browser closes): what is being read — date ranges, periods (year/month/scope), the asset type and holding in Wealth → Evolution, the benchmarks compared and the "same flows" overlay, the asset-type filter in Portfolio, the class zoom in Allocation, the status filter in Lent, the tax year in Taxes, the Money flow period and breakdown, the Allocation / Recurring / Top movers / Year-over-year / Year-by-year / Daily / Heatmap selections, the Spending review month and the filters of the pending bank inbox and of the rules page. A session lifetime keeps a stale month or range from quietly sticking around weeks later.
- **For good in this browser** (`localStorage`): how a view is liked to be seen — *Show trades*, *Show closed* and the column sort in Portfolio, the legend series hidden in the snapshot evolution chart, the Top movers baseline, the Explorer's *Show total*, the rules-page sort, and the FIRE chart's nominal/real, accumulation/drawdown view, extra targets, contributions overlay and the scenario table's mode.

A remembered value is checked when read back: one that no longer fits (a deleted holding or bank connection, an asset type no longer held, a renamed option) falls back to the view's default instead of breaking it. Views that already keep their state in the URL (Transactions, Budgets, Flows, the Explorer) keep doing so, and the URL wins over anything remembered.

### Internationalization

- English and Spanish supported throughout the UI.
- Server-side messages (validation errors, auth errors, generic API errors) are also localized.
- Spanish withdrawing money is always **retirada** / **retiradas** (Movements type and form, filter banner, Wealth → Flows, FIRE, Money flow, import errors, Telegram); **retiro** is kept only where it means retirement in FIRE (years of retirement, the drawdown view). `fireRegister.test.ts` (whole bundle and manual, with an allowlist of those retirement keys) and `SpanishWithdrawalWordingTest` (backend messages) keep it that way. Movement CSVs store the type code (`withdrawal`), never the label, so files exported before the change import unchanged.
- Locale resolution order: `Accept-Language` header → authenticated user's preferred locale → English.
- Currency, date and number formatting reflect the active locale and the household currency.
- **Third-party UI terms are never translated.** Where instructions send you to an external console —
  Enable Banking's Control Panel, whose pages are English-only — the prose is localized but every string
  you have to *find on screen* (tab, button, option, field label: “API applications”, “Add a new
  application”, “Register”, “Restricted Production”, …) stays verbatim in English and quoted, so it reads
  as *look for exactly this*. Our own labels are the opposite: always the translated ones.
- Language toggle in the header persists per user.
- **Theme**: light / dark / OLED / system toggle in the header menu. `system` follows the OS preference and updates live, resolving to light or dark only — never OLED. OLED is a pure-black variant for OLED phone screens (black pixels switch off, so it saves battery and maximizes contrast); like light and dark, choosing it explicitly fixes the theme and stops it following the OS. Stored per browser, not per user.
- **In-app user manual** (`/manual`): accessible from the avatar menu and footer (*Help* / *Ayuda*), offering a searchable, chapter-by-chapter guide to all current features in both English and Spanish.

### Settings

- Change language (per user).
- Change password.
- **Home panels** (per user): show/hide each of the seven top Dashboard tiles — Savings rate, Cost of living, Current wealth, Portfolio, Money lent, Cash, Pending bank movements. Stored server-side per user, so it survives new devices and never affects other members of the household. The toggle can only *hide* a tile: data-dependent tiles (marked with an info hint in Settings) still appear only once they have data, even when switched on. The month/year summaries and the expenses chart are always shown and not listed here.
- **Households**: list every household the user belongs to, mark one as default, switch the active household, create a new household, or hard-delete an owned household (subject to the default-household restriction described above).
- Household name, currency and default locale (owners only).
- Custom categories: create, rename, change essential flag, move between groups, or hard-delete with cascade (owners only). Members see the list read-only.
- **Auto-snapshot** (owners only): enable scheduled net-worth snapshot creation and pick the frequency — daily, weekly or monthly. Off by default; a daily background job creates the snapshot when one is due.
- Members & invitations: every member sees the member list (role, joined date); owners issue, resend, and revoke invitations, see pending ones, and change any member's role (see *Households*).
- FIRE settings are edited on the FIRE page itself (saving is owner-only); assets, liabilities and their amortization schedules are managed in the Wealth hub tabs, not in Settings.
- **Banks** (any member): link your own bank, and manage the connections you linked. See *Bank ingestion* for who can manage what.
- **Notifications** (owners only): configure the per-household Telegram integration (see below).
- **AI features** (owners only, shown only when the instance has `AI_API_KEY`): one toggle, off by
  default, governing every AI feature — *Suggest with AI* in the pending inbox, *Suggest generalised
  rules* on the rules page, the *Ask* box, *FIRE What-If*, *FIRE AI Plan Review* and *Analytics Spending Review*. Its help text names the model and the provider host and
  says, one line per feature, what that feature sends. See *AI features*.
- **Danger zone — Delete all data** (owners only): a confirmation-gated action (type `delete`) that permanently wipes *every* piece of the household's financial data while keeping the household itself and its membership/invitations. It hard-deletes (including soft-deleted rows) transactions, budgets, recurring templates, net-worth snapshots and movements, cash adjustments, assets, liabilities and lendings (with their value/balance/amortization/schedule/payment history), the investment portfolio (holdings, lots, valuations and price alerts), bank connections (with their accounts, sync runs, pending movements — and the AI suggestions stored on them — and categorization rules, and the household's background sync times), the AI suggestion, rule-generalisation, FIRE AI plan-review and Analytics AI spending-review run records (including follow-ups) and spending-review decisions, and the FIRE (including its tax-bracket table), Telegram, auto-snapshot, cash-estimate and AI-suggestion settings. Global reference data (categories, asset classes, FX rates, price history) is never touched.

### AI features

Optional, on demand, and governed together: the instance turns them on with `AI_API_KEY` (§5), and each household's owner with the one *AI features* setting (off by default). Without the key every AI endpoint answers **404** and nothing AI is rendered or requested; with the setting off every feature answers **409 `AI_FEATURES_DISABLED`**. Where they appear follows the inbox's visibility rule (see the end of *Bank ingestion*). What each sends, and only when a member uses it:

| Feature | Where | What leaves the instance |
|---|---|---|
| *Suggest with AI* | Pending inbox | Per pending movement without a suggestion: counterparty, bank description, direction, booking month; the category catalogue and up to 150 rules as examples. IBANs replaced, no amounts. See *Bank ingestion → AI category suggestions*. |
| *Suggest generalised rules* | Rules page | Counterparty and description rules (value with IBANs replaced, field, match type, direction, category) and the catalogue. No amount rules, movements or amounts. See *Bank ingestion → AI-proposed generalised rules*. |
| *Ask* | Explorer and transactions list | The question, today's date, the UI language, the category catalogue and the filter schema. No amounts or movements. See *Analytics → Ask*. |
| *FIRE What-If* | FIRE page (What-If bar) | Only the what-if question, today's date, UI language and fixed event template names. No balances, spending or FIRE figures. See *FIRE projection*. |
| *FIRE AI Plan Review* | FIRE page (AI Plan Review tab) | Pre-computed FIRE summary metrics (net worth, target, savings rate, probabilities, assumptions, history summary and lever impacts). No raw transactions, counterparties, IBANs or IDs. See *FIRE projection*. |
| *Analytics Spending Review* | Analytics page (Spending review tab) | Only the deterministically selected summary figures and ordered findings (cancellable recurring charges, negotiable price increases, frequent non-essential merchants with ≥ 3 purchases, habitual uneven categories, top period increases with sanitized merchant drivers, non-actionable price changes, occasional zero-median categories, and budget overruns) plus compact sanitized aggregates for follow-up Q&A. IBAN-shaped tokens are stripped and person-to-person counterparties (Bizum, Tikkie, payment requests, person-like credit transfers) are anonymized to category-only labels. No raw transactions, descriptions, merged variant lists, purchase dates, accounts or IDs. See *Analytics → Spending review*. |

### Notifications (Telegram)

Each household can optionally push a Telegram message to a chosen chat whenever significant
data changes. Configured per household, owner-only, under **Settings → Notifications**.

- **Setup**: paste a bot token (from @BotFather) and a chat ID. The token is stored encrypted
  and never shown again — the form only reports whether one is configured. A **Test notification**
  button sends a fixed message and shows Telegram's immediate response inline. A collapsible help
  section walks through obtaining the token and chat ID.
- **Master toggle** pauses all notifications without losing the configuration, plus a **per-entity
  toggle** each (covering create/update/delete) for: transactions, snapshots, movements, lending
  payments, portfolio trades (buy/sell lots), recurring-transaction execution,
  recurring-lending-schedule execution, **bank movements** (new movements to review, confirm / split /
  merge summaries) and **bank connection expiry** (the once-per-cycle consent notice).
- **What fires**: a member's create/update/delete on those entities, and the daily scheduler
  materializing recurring transactions / lending-schedule payments (sent as one aggregated summary
  per run). Amortizable-liability events reuse the existing toggles (no new subsystem): the **monthly
  instalment run** rides the recurring-lending toggle, and a **recorded prepayment** (with the new
  balance) rides the lending-payments toggle. **CSV imports never notify**, regardless of toggles, to
  avoid floods on bulk loads.
- **Message content**: a localized header (household locale), the same fields shown on that
  entity's mobile card (with category-group emoji), and an author line — the member's email, or
  "Recurring schedule (created by <owner>)" for scheduled runs. Light Telegram Markdown.
- **Delivery failures** are out of scope of the app: every dispatch attempt (and the Telegram API
  response) is written to the structured log pipeline; the app does not retry or surface failures
  in the UI. If a household sees nothing, the owner uses the Test button to verify configuration.

Consent-expiry notices and batch-confirm summaries for bank ingestion (below) flow through this same
system, gated by the last two toggles above (bank movements, bank connection expiry).

### Password reset, email change & invitations by email (SMTP, optional)

Used for self-service password reset, the confirmation half of an email change, and optional household
invitation delivery. Like Telegram and bank ingestion it is an optional integration: with no
SMTP configured the app behaves exactly as before — **no link on the login page, the reset endpoints
answer 404, and an email change applies directly instead of being confirmed**. Enabled by the env group in §5 (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`,
`SMTP_STARTTLS`, `MAIL_FROM`) plus `APP_PUBLIC_URL`. A *partial* group counts as not configured: the feature
stays hidden and the backend logs one structured `smtp_partially_configured` warning at startup naming the
missing variables, so there is never a state where the link shows but the mail cannot go out.

- **Flow**: *Forgot your password?* → a form asking only for the email → the page always says the same thing
  ("if an account exists for that address, an email is on its way"), whether or not the address is known.
  The lookup, the token and the SMTP round-trip all happen off the request thread, so the answer is
  identical in body and timing either way (no user enumeration). If the account exists, the user receives a
  localized (EN/ES, per their stored preference) plain-text mail with a link to
  `<APP_PUBLIC_URL>/reset-password?token=…` on a line of its own. The link is built from `APP_PUBLIC_URL`,
  never from request headers, so a forged `Origin`/`Host` cannot poison it.
- **Token**: 256 random bits, sent once, only its SHA-256 hash stored (same pattern as invitations), **valid
  60 minutes**, **single-use**, and requesting a new link invalidates any previous unused one. The reset
  page validates the token first; expired, used and unknown all show one neutral "this link is not valid or
  has expired" page with a *Request a new link* button — never which of the three it was.
- **Completion**: new password (with confirmation, same 8-character floor as the password change) → stored
  as Argon2id, token marked used, and **every active session of the user is deleted** (the `SPRING_SESSION`
  rows), so a session opened by whoever prompted the reset does not survive it. The user logs in fresh.
- **Rate limits** (Bucket4j, in-memory, both consumed before any lookup so a 429 reveals nothing): 3 requests
  per target email per hour, 10 per source IP per hour. `app.password-reset.*` in `application.yml`.
- **Delivery** follows the Telegram philosophy: fire, log one structured `password_reset_mail` line per
  attempt (outcome, SMTP response on failure, user id, a hash prefix — never the token), no retry queue, and
  a failed send never fails the request. Counters `sl_password_resets_requested_total{outcome}` and
  `sl_password_resets_completed_total`.
- **Out of scope**: email verification on registration, an admin "send reset for another user" action, any
  other mail. The bootstrap admin path is unchanged.

#### Changing the account email

`/settings` → *Email address* → the new address plus **the current password** (a stolen session cookie must
not be enough to move the account's recovery channel). The address is normalized to lowercase; a wrong
password is `400 PASSWORD_MISMATCH`, an address already registered `409 EMAIL_ALREADY_REGISTERED`, and the
current one `400 EMAIL_UNCHANGED` — the password is checked first, so those two only ever reach someone who
already holds the credentials. Rate limit: 3 requests per user per hour (`app.email-change.*`).

- **With SMTP** the response is `202 {"status":"pending"}` and *nothing changes yet*. Two mails in the
  account's stored language go out off the request thread: a link to
  `<APP_PUBLIC_URL>/confirm-email?token=…` for the address being claimed, and a notice to the address losing
  the account — deliberately without the link or the new address, since it may no longer be in the right
  hands. The token is 256 random bits, stored only as a SHA-256 hash, **valid 60 minutes, single-use**;
  asking again drops the previous unused one, and so does **any password change** (the reset flow
  included), so a request cannot outlive the credentials that started it. Opening the link needs no
  session; if someone registered the address in the meantime it is `409`, and unknown/expired/used all
  answer one neutral `EMAIL_CHANGE_TOKEN_INVALID`.
- **Without SMTP** there is no channel to verify with — and no reset flow to protect — so the change applies
  at once (`200 {"status":"applied"}`) and the caller's session is rebuilt under the new address.
- **Either way** every `SPRING_SESSION` row of the user is deleted (they are indexed by the old login
  email), so other devices land back on the login page and the account is reachable only through the
  address just proven. Counter `sl_email_changes_total{outcome=requested|applied|confirmed|rejected}`.

**Gmail as the SMTP relay.** Google rejects regular account passwords over SMTP; the account needs
**2-Step Verification** and an **App Password** (Google Account → Security → 2-Step Verification → App
passwords; the 16-character value is `SMTP_PASSWORD`). Then `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`,
`SMTP_STARTTLS=true`, `SMTP_USERNAME=<the Gmail address>`, and `MAIL_FROM` **must be that same address**
(or a *Send mail as* alias verified in Gmail settings) — Google rewrites anything else. Gmail caps sending
at roughly 500 messages a day, irrelevant for a household reset flow.

### Bank ingestion (open banking / PSD2)

Connect real bank accounts through **Enable Banking** (a licensed PSD2 aggregator, read-only
account information — AIS) and sync movements into a **review inbox**. Nothing enters the ledger
automatically: confirming a pending movement is what generates a normal transaction (or, for
capital reallocations, a net-worth movement — see the review inbox below). This is a
connector abstraction (Enable Banking is the primary provider; Yapily is a documented alternative;
Wise could be added via its own API) with the always-available CSV import as the fallback.

- **Credentials are per household, configured in the app** (Settings → Banks → *Enable Banking
  credentials*, owner-only). Each household creates its own API application in the
  [Enable Banking Control Panel](https://enablebanking.com), activates **Restricted Production**
  (real data, free, only for linked accounts — no eIDAS/TPP licence needed), and pastes the
  application id + RSA private key into the card. The key is validated on save (PKCS#8; a PKCS#1
  paste is rejected with the conversion command), stored AES-GCM encrypted with
  `ENABLE_BANKING_SECRET_KEY`, and **never shown again** — same write-only contract as the Telegram
  bot token. A *Validate credentials* button makes a harmless authenticated call so a wrong
  application id or mismatched key surfaces at save time, not at the first sync. There is **no
  instance-wide fallback**: a household without credentials sees only that card, and the rest of the
  feature (link form, pending inbox, nav badge, Home card) stays hidden.
  - The card also shows the **redirect URL to register** in that application, with a copy button.
    That URL is *instance* configuration, not per household — `ENABLE_BANKING_REDIRECT_URL` (§5) —
    so every household registers the same value in its own EB application. It must match exactly or
    every link is rejected. If the variable is unset the app derives the URL from the request
    (`Origin` / `Referer`, falling back to the proxied `Host`), which keeps local development
    working; set it explicitly in production so the value can't shift with how the app is reached.
  - **Sync identity.** Every connection records the application id it was authorized under, because
    the bank ties its consent to that application. Sync uses only the credentials saved here: enter
    the same application id and key your connections were created with and they keep working; a
    different application marks them *credentials changed — re-link needed* rather than silently
    failing or re-routing them. Saving credentials with a different application id warns first
    ("N existing connection(s) … will need re-linking") and needs a confirmation.
  - **Setup instructions in three ordered phases** (the card's collapsible *How do I get these?*), because
    the order is what people get wrong: **A** — create the EB application (with the exact navigation path:
    account menu → *API applications*, plus a direct link to `enablebanking.com/cp/applications`), register
    the redirect URL, fill
    the fields the form calls optional but rejects when empty (description, data-protection email, and
    privacy/terms URLs — the last two offered as copy buttons on this instance's public base URL, taken from
    the same source as the redirect URL), then save the credentials here and press *Validate credentials*
    (gate: don't continue until validation succeeds). Pressing *Register* is spelled out as the two things
    that happen at once, because both are missed in practice: the private key file **downloads by itself**
    (only copy, never shown again) and the application id is **the UUID in parentheses after the application
    name in the API Applications list** (shown as a `name(uuid)` example), **not inside that file**; **B** — whitelist every account in the Control Panel, with the *why* stated first, the
    per-account walkthrough ("Activate by linking accounts", the holder passes their own SCA, repeat for
    each bank and each holder), and a visually prominent closing gate: *don't link any bank in SharedLedger
    until every account appears as linked to the application*; **C** — only now link the banks in the Banks
    section, plus the symptom→fix line for a connection that shows `active` with 0 accounts. The
    Restricted-Production warning below sits inside phase B, where the action happens.
  > **Restricted Production caveat — whitelist each account.** In this mode Enable Banking only
  > returns accounts you have explicitly linked to the *application* in the Control Panel
  > ("Activate by linking accounts"). A holder can pass SCA at *any* bank, but if that specific
  > account isn't whitelisted, the API silently strips it and returns an **empty account list**: the
  > connection links and shows `active`, yet every sync fetches zero movements with no error
  > (`bank_sync_accounts … accounts=0`). Symptom seen in practice: Wise synced but ING didn't,
  > because only Wise had been linked to the application. **Fix:** link each account you intend to
  > use (per bank) in the Control Panel, then re-link the connection in the app. This whitelist step
  > is Control-Panel-only — there is **no API** to do it from the app. Applying for **full
  > production** removes the restriction so any authorised account is returned automatically.
- **Linking (from Settings → Banks) is open to every member, not just owners**: the app first
  explains what will happen (redirect to the bank for SCA, only movements are read, the permission
  expires in 90–180 days and needs re-linking, only linked accounts are accessible, data stays
  self-hosted). The bank picker is the provider's ASPSP catalogue filtered by country (not a fixed
  list). Choosing a bank redirects the account holder to authenticate; on return the account is
  associated with the household.
  - **First-link checkpoint.** Because the whitelist mistake is invisible afterwards, the household's
    *first* link (no connections yet — once per **household**, not per member) shows a small interstitial
    before the redirect: "Have you whitelisted this account in your Enable Banking application? Non-
    whitelisted accounts link fine but sync nothing", with *Yes, continue* and *Review instructions* (jumps
    to phase B of the credentials card; shown to owners, the only ones who see that card). Dismissible, and
    never shown for later links or re-links.
- **Who can manage a connection.** Every member sees every connection in the household (and the
  movements it brings in — bank data is household data). *Managing* one — sync now, re-link, rename,
  pause it or any of its accounts, delete — belongs to the member who linked it, plus any owner; for anyone else
  those actions are hidden in the UI and refused by the API (`NOT_CONNECTION_MANAGER`). Connections
  created before per-member linking have no recorded linker and stay owner-only. The SCA callback
  must be finished by the same member who started it.
- **Two moments**: the account holder passes SCA at their own bank (a person, never the server);
  the app then manages the ongoing consent session and prompts for re-link before it expires
  (see *Consent expiry* below).
  Relatives each link their own account with their own SCA — credentials are never shared.
- **Multiple connections** per household, including several to the same bank (e.g. two Wise
  accounts), each with its own label, holder, consent, sync cursor, status, and call budget.
- **Accounts within a connection.** One consent can grant several accounts (Bankinter returns every
  IBAN the holder whitelisted). The connection card lists each one — name, masked IBAN, currency —
  with a *Syncing* / *Paused* label, and a manager can **pause or resume a single account**
  alongside the connection-level *Pause sync*, which still wins over everything below it.
  - A paused account is **skipped before any call to the bank**, so it costs none of the consent's
    ~4 daily unattended calls (which the accounts of one consent share). Its incremental window is
    its own — the latest stored booking date *of that account* — so skipping it never shifts a
    sibling's.
  - **Every account paused** behaves like a paused connection: the run stops before even the consent
    check, with no sync-run record and no calls spent. (A consent that granted *no* accounts is not
    "paused" and still runs, to surface the whitelist problem above.)
  - **Resuming fills the gap.** The next sync fetches the account from its latest stored booking
    date minus the overlap, clamped to the **90-day** unattended window (`ENABLE_BANKING_BACKFILL_DAYS`),
    and dedup drops what is already stored — so a pause shorter than ~3 months heals completely, and
    *Sync now* fetches it immediately. Anything older than that window is not fetched again. An account
    paused **before its first full-history sync** therefore only ever gets those 90 days back, never
    its full history.
  - Accounts a later re-link adds start **active**; re-linking keeps existing accounts' pause state.
    Movements already in the inbox are untouched by a pause.
  - Enable Banking issues a new account `uid` for each session, so a re-link recognises an account by
    its `identification_hash`. Accounts stored before the hash was kept are matched on masked IBAN +
    currency + name. The matched row keeps its id and pause state and takes the new `uid`. Copies
    left by earlier re-links are merged into the oldest row (migration V039).
- **Account balances (daily).** On each account's **first successful sync of the day** (initial,
  manual or scheduled) the app also reads its balance (`/accounts/{uid}/balances`) — one call per
  account per day, outside the transactions call budget; later syncs that day don't read it again.
  Out of the balances the bank returns it keeps the closing booked one (`CLBD`), else interim booked,
  expected, closing available, interim available, else the first; it is dated at the bank's
  reference date (a closing balance without one counts as yesterday's close) and converted to EUR at
  that day's ECB rate. A balance the bank refuses is logged and skipped — it never fails the sync.
  These balances feed linked-bank cash (see [Cash](#cash-adjustment-series--flow-based-estimate)).
- **Sync** follows Enable Banking's fetch rules and comes in two shapes:
  - **Initial (on link)** — a **full-history** sync using `strategy=longest` (the provider finds the
    earliest available transaction and pulls everything forward). It runs asynchronously right after
    linking but **interactively** (the holder's PSU headers are sent), so it is *not* a background
    fetch and is *not* gated by the per-day budget — it pages through all history.
  - **When background sync runs — per household.** Owners pick **one or two daily times** in
    Settings → Banks (*Background sync times*), each on a quarter hour and at least **2 hours apart**,
    in their **own time zone** (the browser's, stored with the times — so 07:00 stays 07:00 across a
    DST change). A household that never set them uses the default **07:00 & 19:00 UTC**; *Reset to
    default* returns to it. The cap of two is the ~4 unattended calls/consent/day budget: each run
    spends one session check plus a call per account page. A scheduler tick every 15 minutes syncs the
    connections whose household has a time in that slot; a time missed while the instance was down is
    skipped, not caught up. Members see the times ("syncs daily at …", in their own zone); only owners
    change them.
  - **Background (scheduled, 1–2×/day, never live)** — an **incremental** sync using
    `strategy=default` from the **last sync point minus a small overlap** (a few days, to catch
    late-booked items) up to **today**. Both window bounds are **inclusive** and the upper one is
    never a future date, and the lower one is **clamped to the ~90-day unattended history window**:
    strict banks (Bankinter) reject an out-of-range or future window outright with a bare
    `ASPSP_ERROR` instead of trimming it. Unattended fetches are limited by the bank to **~4 per
    consent per day**; on `ASPSP_RATE_LIMIT_EXCEEDED` the connection **backs off ~6h** and retries,
    surfacing the status. "Sync now" from the UI is interactive (PSU) and incremental — some banks
    only serve transactions while the holder is online, so it is also the workaround when background
    fetches keep failing.
  - **Pagination**: every fetch pages via `continuation_key`; the **only** stop condition is a
    response with **no** continuation key — an empty (or short) page may still carry one, so paging
    continues until it's absent. Page size varies by bank. If the bank breaks **mid-pagination**, the
    pages already delivered are still stored (dedup makes it idempotent) — a bank that dies on page 2
    still yields page 1 instead of nothing — while the run is recorded as failed so it is retried.
    The exception is a **closed session** (`CLOSED_SESSION` / `EXPIRED_SESSION`: consent revoked at the
    bank, or replaced by a newer link): the delivered pages are kept, the remaining accounts are not
    attempted, and the connection is marked *expired* so it stops retrying and asks for a re-link.
  - **Dedup / idempotency**: movements are keyed by **(connection + bank movement id)**, where the id
    is `entry_reference` when present, else `transaction_id`, else a stable composite — because
    `entry_reference` can be missing or duplicated. The overlap re-read therefore never duplicates.
  - Each connection syncs independently — one expired, backing-off, or failing connection never blocks
    the others — and every run is audited (success/error + code + new-movement count).
  - **Credential states are parked, not failed.** Before anything else, each run resolves the
    household's credentials: none configured → the connection shows *credentials required*; a
    different application id than it was linked under → *credentials changed — re-link needed*.
    Either way the run stops there with no sync-run record, no notification and no error metric, so
    background sync stays quiet. Both states are re-checked every run and clear themselves as soon
    as the credentials line up again — no manual nudge needed.
- **Consent expiry.** Judged from the stored consent expiry alone (no bank call), so a paused
  connection is covered too; a connection a sync found *expired* counts as expired even before its
  stored date (a bank can revoke early). The credential states are left out — re-linking doesn't fix them.
  - **Telegram — once per consent cycle**: the daily 08:00 job sends one message when a consent expires
    within **1 day** (`CONSENT_TELEGRAM_NOTICE_DAYS`) or, if that window was missed (instance down), on
    the first run after it expired — "expires tomorrow" / "has expired, syncing stopped", plus where to
    re-link. Several connections due in the same run share one message. A per-connection marker
    (`expiry_notified_at`) stops repeats and is cleared by a re-link, so the next cycle notifies again.
    Uses the *bank connections* toggle; skipped while the household has no Enable Banking credentials.
  - **Header banner**: from **7 days** out (`CONSENT_BANNER_WARNING_DAYS`) a slim amber strip under the
    header on every page, for every member — "Your *label* bank connection expires in N days", or
    "N bank connections expire soon"; red with "has expired — syncing stopped" once expired. Its
    *Re-link* link opens Settings → Banks. Dismissing it is **per user** and remembers the exact
    (connection, expiry date) pairs, so it comes back for a new connection entering the window or a
    re-linked connection's next cycle.
  - **Connection card**: the consent line gets the same treatment (amber "expires in N days", red
    "expired — re-link needed"), and *Re-link* is offered as soon as the consent is in that window,
    not only once it has stopped working.
- **Review inbox** (a **Pending (N)** sub-view inside Transactions, plus a nav badge and a Home
  card, all at household level): per-movement **confirm / reject** and **batch** actions.
  Each row is edited inline before confirming — direction, category (confirm stays disabled until
  one is chosen) and description, the last as a plain text input prefilled with the bank's own
  wording (counterparty – description, exactly what a confirm would store on its own) — and the
  bulk bar can assign a category to the whole selection at once, or **merge** it into a single
  transaction (described below). All three edits are **local until
  the row is resolved**: they are saved when you press Confirm (or complete a Replace or Split that
  inherits them), reject discards them, and navigating away discards them. Nothing is written per
  keystroke. Batch confirm uses whatever each row's inputs hold at that moment. Confirming reuses
  the normal transaction-creation logic; single confirms notify normally, batch confirms send one
  aggregated notification. A **possible-duplicate warning**
  flags manual transactions that look like an incoming movement (warns only, never auto-discards);
  those rows get a third action, **Replace**, described below. Replace and **Split** are alternative
  resolutions for a flagged row — both stay available on it.
  Rejected items don't reappear in the pending list; they stay visible under a "rejected" filter,
  from which they can be **restored** back to pending (individually or in batch). Confirmed items
  are final — they already produced a transaction or movement. The list also filters by
  connection, free-text search, categorisation state (suggested / unsuggested — or, with AI suggestions
  on, suggested by rule / suggested by AI / unsuggested), and
  duplicates-only, can be grouped by connection or category, and all filters are clearable in one
  click.
- **Mark as movement** (per item, under "More"): instead of a transaction, a pending item can be
  confirmed as a **net-worth movement** — for capital reallocations (a transfer to savings, a debt
  principal payment) that shouldn't land in the income/expense ledger. A small dialog collects the
  movement **type** (preselected from the item's direction — income → withdrawal, expense →
  contribution, switchable to debt payment) and **target** (asset class, or liability for debt
  payments); the item's date and amount carry over. It reuses `MovementService` (same target
  validation as the manual Movements tab), records the produced movement via `created_movement_id`,
  and marks the item `confirmed` like any other — no category or learned rule is involved. This is a
  single-item action; batch confirm stays transaction-only.
- **Mark as refund** (per item, under "More", on **income-direction rows only**): a credit that is really
  money coming back for a past purchase. Instead of income, it is confirmed as a **negative expense** on the
  item's own date and amount, netting the category it left from (see *Transactions → Refunds*). The dialog
  optionally searches earlier expenses to link the original and prefills its category; the category is
  required either way. Linked through the join table like any confirm, and **no rule is learned** — a
  refund's counterparty says nothing about what the household usually spends there. Single-item only.
- **Replace a possible duplicate** (per item, only on rows carrying the duplicate flag): the third
  outcome for a movement you already entered by hand. Confirming it would leave two rows in the
  ledger and rejecting it would throw the bank data away, so Replace instead **reconciles** the two.
  A dialog compares the **existing transaction** and the **incoming movement** side by side (date,
  amount, direction, category, description, source; stacked on phones), highlighting exactly what
  would change. Confirming **updates the existing transaction in place** — no delete-and-recreate: it
  takes the movement's **date, amount and description**, and becomes the item's
  `created_transaction_id`, the same linkage a normal confirm produces, so the pair is never flagged
  again. The **category is kept** (the human-chosen one is usually the right one) but can be re-picked
  in the dialog, with the same category/direction consistency check as every other write path; the
  description is prefilled with the bank's and can be reverted to the manual one in one click. Because
  it *is* a transaction update, it reuses `TransactionService.update` — so `updated_by` is the
  confirming member, the per-entity Telegram notification fires as an **update** (not a creation), and
  any **recurring-template link is preserved**, never silently detached or reattached. The item is
  marked `confirmed` with the usual audit fields and leaves the pending list; cancelling writes
  nothing. Scope guards: it only ever targets a transaction that actually matches the movement (same
  direction and amount within the duplicate window), a **candidate must be picked explicitly when more
  than one matches**, a transaction that already resolves another movement can't be replaced (it's
  shown with the reason instead), and if nothing replaceable is left — the match was deleted or
  already linked — the dialog says so and offers a normal Confirm. Single-item only; it is excluded
  from batch operations, like "Mark as movement".
- **Split a movement** (per item, under "More"): when one bank charge covers several categories — a
  €120 supermarket bill that was €90 groceries and €30 household goods — it can be divided into **two
  or more transactions** instead of landing as one. The dialog starts with two parts, each with an
  **amount, a percentage, a category and a description**; parts can be added and removed down to a
  minimum of two (one part is just an ordinary Confirm). Category and description are prefilled from
  the row (the category it currently has selected, the description as edited in the inbox) and are
  editable **per part**. **Direction is not** — a single bank movement cannot be part income and part
  expense, so every part inherits the row's direction, and the category picker is filtered to it.
  - **Amount and percentage are two views of one value.** Editing either updates the other; the euro
    amount is authoritative and every percentage shown is derived from `amount / total`, so percent
    input never compounds its own rounding (a part stored as €3.33 of €10.00 reads back as 33.30 %).
  - **With exactly two parts the other one auto-balances** to the remainder, so the pair always
    matches to the cent. With **three or more** there is no non-arbitrary part to absorb a change, so
    nothing auto-balances: a live remainder line reports "€X left to assign" / "€X over the total"
    and Save stays disabled until the sum matches exactly. A cent left over by percentage entry
    (33.33 % three times over €10.00 is €9.99) surfaces there rather than being silently absorbed.
  - **Validation before saving**: every part needs an amount greater than 0 with at most two decimals
    and a category (the same rule as Confirm), and the parts must sum to the movement's total exactly.
    The error is reported on the part that is actually wrong — including the two-part case where
    entering more than the total leaves the other part with nothing.
  - Saving creates **one transaction per part**, all on the movement's booking date, and marks the item
    `confirmed` and associated with **every** created transaction. Cancelling writes nothing.
  - **No rule is learned from a split**: one counterparty mapping to several categories is exactly the
    ambiguity a learned rule cannot represent.
  - Telegram gets **one aggregated notification** ("1 movement split into N transactions" with the
    movement total), not one creation message per part.
  - Single-item only; excluded from batch operations, like "Mark as movement".
  - **Data model**: a `pending_movement_transactions` join table records every transaction a pending
    item produced — for splits and for ordinary confirms alike — so "does this transaction already
    resolve a bank movement?" (the Replace guard, and the "already linked" flag on a replace candidate)
    has one place to look and covers split-created transactions too. `created_transaction_id` keeps its
    original meaning, the single transaction an ordinary confirm or a Replace produced, and is left null
    for a split, where no single transaction represents the item.
- **Merge movements** (bulk bar, with 2+ items selected): the inverse of Split — when several movements are
  really **one purchase** (a bill split across two cards, a tip charged separately, a charge and its
  partial refund), they can be confirmed as a **single transaction** instead of cluttering the ledger with
  one row each. Enabled for **any 2+ still-pending items**, and movements from **different connections may
  be merged** — that is precisely the split-across-cards case.
  - **Income and expense net against each other.** The resulting amount is the **signed net** of the
    selection (incomes add, expenses subtract) and the resulting **direction is the sign of that net**: a
    €9.03 charge with a €7.78 refund is an **expense of €1.25**, not a €16.81 sum. Both are read-only and
    derived — a merge never invents or drops money, and adjusting amounts is Split's job, not Merge's.
    Each item's own direction decides its sign, so flipping a row's direction in the inbox (a refund the
    bank booked as a charge) is respected.
  - The dialog lists the selected items (date, counterparty, description, source) each with its **signed
    contribution**, and spells the arithmetic out — "−€9.03 + €7.78 = −€1.25" — so the netting is visible
    rather than asserted.
  - **Date** defaults to the **earliest** item's date and is editable (any date, via the picker).
    **Category** is required, picked once, and its options are filtered to the **netted** direction (a net
    expense offers expense categories), validated server-side like every other write path. It is
    **prefilled with the one category the selection points at** — items with no category don't count
    against it, so a categorised charge merged with an unsuggested refund opens ready to save; two
    *different* categories leave it empty. **Description**
    is prefilled by joining the items' descriptions ("A + B"), in the same order the items are merged, and
    is editable with the inbox's conventions.
  - **When the selection nets to exactly zero** there is nothing to record — a charge and a full refund
    cancel out. The dialog detects it, drops the transaction fields, and offers to **mark all of them as
    rejected** instead. They become ordinary rejected items: no transaction, no links, and **restorable**
    from the rejected filter like any other rejection. The server refuses to merge a zero net and refuses
    to "cancel out" a selection that doesn't actually cancel, so neither outcome can be reached by mistake.
  - Confirming creates **one transaction** and marks **all** selected items `confirmed`, each associated
    with it. It is a **single atomic operation**: an item confirmed by someone else in the meantime or a
    category that contradicts the netted direction aborts the whole merge and leaves every item pending —
    unlike batch confirm, nothing is silently skipped. The zero-net rejection is atomic in the same way.
  - If any selected item carries the **possible-duplicate** flag the dialog says so; the flag is
    informational and merging is a legitimate way to resolve it. Afterwards the items are confirmed, so
    they can no longer be duplicate-resolution targets.
  - **No rule is learned from a merge**, for the same reason as a split: the counterparty → category
    mapping is ambiguous when several counterparties fund one purchase.
  - Telegram gets **one aggregated notification** ("N movements merged into 1 transaction" with the netted
    total), on the same bank-movements toggle as the confirm and split summaries. The zero-net rejection is
    silent, like every other reject.
  - **Data model**: a merge is the one case where a transaction backs *several* movements, so `V033`
    relaxed the unique index `pending_movement_transactions` carried on `transaction_id`; the
    `(pending_movement_id, transaction_id)` uniqueness stays. Replace's "a transaction that already
    resolves another movement can't be claimed" guard is unaffected — it was always the explicit
    join-table check, which the index merely backstopped, and the target transaction is now row-locked so
    two simultaneous replaces can't both pass it. As with a split, `created_transaction_id` stays null on
    the merged items; the join table records the shared transaction.
- **Categorisation**: configurable rules (counterparty / description / amount → category +
  direction) applied during sync, and learning from corrections — confirming with a category
  remembers "this counterparty → this category" for next time, but **only when no existing rule
  (manual or learned) already matches the movement**: a confirmation that differs from a matching
  rule's suggestion is treated as a one-off exception, not a new rule. Rules involve no ML; the optional AI layer below is separate and on demand. An **Apply rules**
  action re-runs the rules over the uncategorized pending items on demand (useful after adding
  rules). Rules are managed on their **own page** (Settings → Categorisation rules, also linked as *Manage rules* from the pending inbox toolbar) **by any member**
  — they are shared household categorisation logic, at the same level as the transactions and pending
  movements they act on — with free-text search over the matched value, combinable filters (match
  field, direction, category, manual/learned origin), sorting (creation date, value, category),
  pagination, in-place editing, and multi-select bulk delete — handy for pruning piled-up learned rules.
  Every suggestion records its **origin** (`rule` or `ai`); Apply rules fills items with no suggestion
  *or only an AI one*, so a rule always outranks the model.
  - **AI category suggestions (optional, on demand).** Rules stay the first and only automatic layer;
    the model only ever sees what they leave. A **Suggest with AI** button next to *Apply rules* (any
    member) sends every pending item that has **no suggestion of any origin** — regardless of the inbox
    filters — in sequential batches of 25, and stores a suggestion only when the model's confidence is
    **≥ 0.85**. It prefills the row exactly like a rule suggestion, with an **AI** badge (confidence in
    its tooltip); **nothing is ever confirmed automatically**. Confirming it — as suggested or after
    changing the category — learns the usual counterparty → category rule under the usual condition
    (no rule matched), so the next movement from that counterparty is covered by a rule and never goes
    to the model again. Items that already have an AI suggestion are not re-sent; clearing a row's
    category is local like every inbox edit, so it does not make the item a candidate again. A later
    *Apply rules* replaces an AI suggestion when a rule covers the item; saving a rule does not re-run
    anything by itself.
    - **What leaves the instance**: per movement only the counterparty, the bank description, the
      direction and the booking month (plus a per-batch id `m1…m25`), and once per run the category
      catalogue and up to 150 of the household's rules as vocabulary examples (sampled evenly across
      categories, amount rules left out). **Never** amounts, account or household identifiers. Every
      IBAN-shaped token is replaced by `[IBAN]` in all of that text — the app keeps only the last four
      digits of the household's own accounts, so it removes them all rather than guessing which are
      yours. A bank description can still contain a person's name (a Bizum or transfer line); that is
      inherent to the data.
    - **Progress**: the run happens server-side; the button is disabled while it runs (for every
      member — one run per household at a time, a second press answers `409 AI_SUGGESTION_RUN_IN_PROGRESS`)
      and when nothing is left to send. The inbox shows "batch n of N", then one result line: suggestions
      made, items below the threshold or without a valid answer, and failed batches. A failed batch
      (timeout or 5xx after one retry, or a 4xx) is counted and logged; the other batches still run.
    - **Measured** on this household's real movements before building it: at ≥ 0.85 the model suggests
      for roughly a third of new counterparties (9 of 28) with no errors among them, and nothing is
      auto-confirmed. Sending the amount did not help and made the model overconfident, so it is not sent.
    - **Configuration**: instance-wide `AI_API_KEY` (any OpenAI-compatible chat-completions provider;
      see §5), then per household the owner-only setting *AI features* (one toggle for every AI
      feature), **off by default**, whose help text names the model and the provider host.
  - **AI-proposed generalised rules (optional, on demand).** Rules pile up one per branch or wording
    (`counterparty equals "Albert Heijn 8591"`, `"AH 8591"`, …), so a new branch of the same chain is
    not covered. **Suggest generalised rules** on the rules page (any member; same setting and
    visibility as *Suggest with AI*, no second toggle) asks the model to group rules of one field —
    counterparty or description, `equals` or `contains`, learned or manual — that belong to the same
    merchant, brand, employer, institution or recurring payee and share direction and category, and to
    propose one `<field> contains <pattern>` rule per group. The member accepts, edits or dismisses each
    proposal; there is no accept-all. Amount rules are never sent or replaced.
    - **The model proposes, the app decides.** Every proposal — on arrival, on every refresh, after every
      edit of its pattern (through the server, never re-implemented in the browser) and again on accept —
      is checked with the engine's own matching (trimmed, case-insensitive substring). It must replace at
      least two rules of its own field, direction and category and appear in every one of their values
      (inside a `contains` value, so it matches everything that rule matched); be at least 3 characters;
      and not be a legal suffix or payment-processor prefix (B.V., S.L.U., N.V., S.L., S.A., GmbH, Ltd,
      CCV*, BCK*, Zettle, SumUp, iZ*, PayPal, Adyen, Mollie, Stripe, Tikkie, Bizum). Below the AI confidence
      threshold (0.85) or failing those, it is discarded. It is shown but **cannot be accepted** while it
      has a **collision** — it also matches another rule's value or a text of that field confirmed in the
      last 12 months, of the same direction and a different category (count plus up to three examples) —
      or while accepting would **change a known movement's category**.
    - **Precedence.** The engine takes the first matching rule of the movement's direction in priority
      order (lower first; `contains` and `equals` have no specificity between them, and equal priorities
      have no defined order). An accepted rule is written as a *manual* rule with priority one above every
      rule of its direction, so no movement another rule wins today can change hands. What can change is
      who wins where a replaced rule used to — a later rule of another field, say, once an early
      description rule is gone. So the server **replays the engine before and after** over every movement
      the household knows — the whole inbox, everything confirmed in the last 12 months, and every rule
      value as a synthetic movement (amount rules sit out of those, which carry no amount) — and blocks
      the proposal if any category would change, listing up to three. The guarantee is therefore
      "nothing you have seen changes", not every conceivable text. Accepting creates the new rule and
      deletes the replaced ones in one transaction; on any failure nothing changes.
    - **What leaves the instance**: one call per run with the household's counterparty and description
      rules (value with IBANs replaced by `[IBAN]`, field, match type, direction, category; rule ids
      replaced by `r1…rN`), at most the 300 most recent (the result says when more exist), plus the
      category catalogue. **Never** amount rules, movements, amounts, account or household identifiers.
    - **Ephemeral proposals**: they are held in the backend's memory for 30 minutes, keyed by run, and
      shown only in the page that started the run — dismissing or reloading drops them. Only the run
      record is stored (rules sent, proposals returned, discarded, shown and accepted; tokens are logged,
      never returned). This assumes a **single backend instance**, as the rest of the app does. Needs at
      least 2 counterparty or description rules; one run per household at a time (`409
      RULE_GENERALISATION_RUN_IN_PROGRESS`). Endpoints: `GET`/`POST
      /api/households/{id}/banks/rules/generalisations` (status and proposals / start, 202),
      `POST …/validate` (the verdict for an edited pattern, always 200) and `POST …/accept` (400
      `VALIDATION_FAILED` naming `pattern`, `field`, `categoryCode` or `absorbedRuleIds`; 409
      `RULE_GENERALISATION_COLLISION`, `RULE_GENERALISATION_PRECEDENCE` (a known movement would change
      category) or `RULE_GENERALISATION_STALE`).
- **Multi-currency** (e.g. Wise): non-EUR movements are converted to EUR at the ECB rate of the
  booking date, keeping the original amount/currency on the pending item.
- **Read-only**: only account/movement information is ever requested; there is no payment
  initiation and no way to move money.

The bank-ingestion Settings section, the Pending sub-view, the badge, and the Home card follow a
three-level visibility rule: no credentials configured → nothing appears; credentials but no bank
linked → Settings appears (to link) but the inbox/badge/card do not; at least one bank linked →
everything appears.

AI category suggestions follow the same pattern, inside the inbox: no `AI_API_KEY` on the instance →
nothing exists (no setting, no button, no badge, no filter option; the frontend does not even request
them, and every AI endpoint answers **404**, as the password-reset endpoints do without SMTP); key set
but the household setting off → only the owner's setting appears in Settings; setting on → the button,
the AI badge and the *suggested by rule / by AI* filter options appear in the inbox, *Suggest
generalised rules* appears on the rules page, and *Ask* appears in the Explorer and the transactions
list. The instance flag (`ai`)
comes from the authenticated `GET /api/features`, never from the public `/auth/features`.

---

## 2. Non-functional behavior

### Security

- Cookie-based session authentication: `HttpOnly`, `Secure` (toggleable for non-HTTPS local dev via `APP_COOKIE_SECURE`), `SameSite=Lax`.
- CSRF protection enforced on every state-changing request. The frontend seeds the `XSRF-TOKEN` cookie via `GET /api/auth/csrf` on app load and forwards it as `X-XSRF-TOKEN` automatically.
- All state-changing endpoints require authentication; all household-scoped reads enforce membership.
- Passwords hashed with **Argon2id** via Spring Security's `Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8()`.
- Login attempts rate-limited per source IP via Bucket4j (in-memory).
- Password reset (when SMTP is configured): hashed single-use tokens with a 60-minute life, one previous link
  invalidated by the next, identical response and timing for known and unknown addresses, mailed link built
  from `APP_PUBLIC_URL` only, per-email and per-IP rate limits, and all of the user's sessions deleted on
  completion.
- Email change: the current password on every request, the same hashed single-use token when SMTP is
  configured (cancelled by any password change), a notice to the address losing the account, and all of the
  user's sessions deleted whether it was confirmed or applied directly.
- CSV/data imports rate-limited per user (10/hour by default, configurable) across all import endpoints.
- No secrets in source. All credentials, admin bootstrap values, and runtime config come from environment variables.

### Data integrity

- All monetary values use exact decimal types end to end: `NUMERIC(15,2)` in Postgres, `BigDecimal` on the JVM, JSON strings on the wire, `decimal.js` on the frontend. No binary floats in the money path.
- Day-precision dates use `DATE` columns, not `TIMESTAMP`.
- Soft delete is observed transparently. Any aggregation or list of "transactions" means non-deleted unless explicitly stated.
- Database constraints back up application-level validation: foreign keys, check constraints, partial unique indexes for soft-delete-aware uniqueness, and SQL triggers for cross-table invariants (e.g. category direction).

### API conventions

- **Null means absent.** In a JSON request body, an explicit `null` and an omitted field are the same thing: "not stating it". A field with a default (e.g. a transaction's `isRefund` → `false`, a recurring template's `active` → `true`, login's `rememberMe` → `true`) takes that default either way; an optional field with no default is simply empty. This holds for every request body, not per endpoint.
- **Required fields** (no default) that are missing or `null` are a **400 `INVALID_PARAMETER`** naming the field: `args` holds its path (e.g. `occurrenceDate`, or `items[0].year` inside a list) and `fields` maps that path to "This field is required". A value of the wrong type or format (e.g. `"amount": "abc"`) gets the same shape with "Invalid value". Rules beyond shape (lengths, ranges, patterns) answer **400 `VALIDATION_FAILED`** with per-field messages. Business rules a service checks on a well-formed body (e.g. a generalised rule's pattern too short, or not found in a rule it replaces) answer the same **400 `VALIDATION_FAILED`** shape, `fields` mapping the offending field to the reason. A request that clashes with the current state instead (a collision, a stale id, a run in progress) is a **409** with its own code.
- A body that isn't valid JSON is a **400 `MALFORMED_BODY`**.
- **AI features** share one gate: without `AI_API_KEY` every AI endpoint is a **404**, as if it did not exist; with the household's *AI features* setting off, every AI feature answers **409 `AI_FEATURES_DISABLED`** — one code for all of them.
- **500 `INTERNAL_ERROR`** is reserved for server faults, never for anything a client sent; every one is logged at ERROR with its stack trace.

### Observability

- **Structured JSON logs** to stdout, with `timestamp`, `level`, `logger`, `thread`, `message`, and MDC fields: `requestId`, `userId`, `householdId`, `templateId` (scheduler), `clientIp`.
- **Prometheus metrics** at `/actuator/prometheus` on a separate management port (9090), reachable only on the internal Docker network (not published to host).
- **Standard metrics**: JVM (heap, GC, threads), HTTP requests (rate, latency, errors), HikariCP (active/idle/wait), Spring Security login events.
- **Custom business metrics**:
  - `sl_transactions_created_total{direction, category_group}`
  - `sl_movements_created_total{movement_type, target_class, target_liability_id}`
  - `sl_snapshots_created_total`
  - `sl_recurring_materialized_total{template_id}` and `sl_recurring_materialization_failures_total{template_id}`
  - `sl_portfolio_prices_refreshed_total{provider}` and `sl_portfolio_price_refresh_failures_total{provider}`
  - `sl_portfolio_manual_refresh_total{outcome=started|already_running|cooldown}`
  - `sl_benchmark_prices_refreshed_total{benchmark}` and `sl_benchmark_price_refresh_failures_total{benchmark}`
  - `sl_bank_movements_ingested_total` and `sl_bank_sync_failures_total`
  - `sl_login_attempts_total{outcome=success|failure|rate_limited}`
  - `sl_active_sessions` (gauge)
  - `sl_registrations_total{mode, outcome}`
  - `sl_invitations_issued_total{role}`, `sl_invitations_accepted_total{role}`
  - `sl_password_resets_requested_total{outcome=accepted|rate_limited}`, `sl_password_resets_completed_total`
  - `sl_email_changes_total{outcome=requested|applied|confirmed|rejected}`
  - `sl_analytics_request_seconds{endpoint}` (timers for month, year, year-over-year, year-by-year, forecast, dashboard_extras, allocation, money_flow, money_flow_projection, top_movers, recurring_share, heatmap, daily, cost_of_living, explorer, contribution_series, portfolio_benchmarks, and FIRE projection)
- **Health probes**: `/actuator/health/liveness` and `/readiness`.
- **Telegram dispatch** is logged per attempt as structured `telegram_notify` lines (`household`, `entity`, `action`, `ok`, and the Telegram `description` on failure) — the only place delivery outcomes are observed; there is no in-app failure surfacing or retry.
- **Outbound mail** (password reset, email change & invitations) is logged the same way:
  `password_reset_requested`, `password_reset_mail` (`ok`, SMTP `description` on failure),
  `password_reset_completed`, `email_change_requested` / `_confirmed` / `_applied` / `_cancelled`,
  `email_change_mail` (`kind=confirmation|notice`, `ok`, `description`), and `invitation_mail`
  (`recipient`, `tokenHashPrefix`, `ok`, `description`), all carrying `requestId` and a token *hash
  prefix* — the token itself is never logged. A partially configured SMTP group logs
  `smtp_partially_configured missing=…` once at startup.
- Grafana/Prometheus/Loki stack is **not** part of this repo. The app exposes the data; the operator wires up their own monitoring against the endpoints.

### Operations

- A background scheduler runs daily; failures are isolated per template, logged with `templateId` MDC, and counted in failure metrics. The app does not crash.
- All container logs use the `json-file` driver with rotation (10MB × 5).

#### Scheduled jobs and when they run

All scheduled jobs fire in `app.scheduler.timezone` (env `SCHEDULER_TIMEZONE`), which **defaults to UTC**. The table shows the default UTC time and the equivalent local time for a Central-European operator (CET = UTC+1 in winter, CEST = UTC+2 in summer):

| Job | UTC (default) | CET (winter) | CEST (summer) |
| --- | --- | --- | --- |
| FX rate refresh | 00:30 | 01:30 | 02:30 |
| Equity price refresh | 01:00 | 02:00 | 03:00 |
| Equity intraday refresh (Yahoo only) | hourly at :10, Mon–Fri | hourly at :10, Mon–Fri | hourly at :10, Mon–Fri |
| Benchmark series refresh | 01:15 | 02:15 | 03:15 |
| Recurring / lending / amortization materialize | 02:00 | 03:00 | 04:00 |
| Auto-snapshot due-check | 06:00 | 07:00 | 08:00 |
| Bank sync (incremental) — tick every 15 min; each household's own times, default below | 07:00 & 19:00 | 08:00 & 20:00 | 09:00 & 21:00 |
| Consent-expiry notice | 08:00 | 09:00 | 10:00 |
| Crypto price refresh | hourly at :05 | hourly at :05 | hourly at :05 |

The ordering matters: **FX refresh runs before equity refresh** so non-EUR equity valuations convert with the day's rate. **Leave `SCHEDULER_TIMEZONE` at UTC.** Business dates are stamped in UTC (`LocalDate.now()`), so pointing the scheduler at a non-UTC zone would run the early-morning jobs on the *previous* UTC calendar day and break that FX→equity ordering. If you want the jobs to run at a different wall-clock time, shift the cron expressions rather than the timezone. Bank sync times are the exception: households set them in their own zone (Settings → Banks), independent of `SCHEDULER_TIMEZONE`.

---

## 3. Prerequisites

- Docker Engine with Compose v2 (`docker compose ...`, no `version:` key).
- A running Postgres reachable on a shared Docker network.
- The shared Docker network already exists (`docker network create infra_shared`, or whatever name you choose).

For local development outside Docker:

- JDK 25 (Eclipse Temurin recommended) and Gradle 9.6.1+
- Node.js 24+
- A reachable Postgres instance

---

## 4. Prepare the database (one-time, on the external Postgres)

Connect to Postgres as a superuser, then run:

```sql
CREATE USER sharedledger WITH PASSWORD 'choose-a-strong-password';
CREATE DATABASE sharedledger OWNER sharedledger;
GRANT ALL PRIVILEGES ON DATABASE sharedledger TO sharedledger;

\c sharedledger
GRANT ALL ON SCHEMA public TO sharedledger;
```

The application owns its schema via Flyway and creates the `pgcrypto` extension on first migration, so the user needs schema privileges (which the above provides).

Ensure the Postgres container is attached to the same Docker network the backend will join, and that it is reachable by the hostname configured in `DB_HOST` (e.g. as a service name or container alias).

---

## 5. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set at minimum:

| Variable | Notes |
| --- | --- |
| `SHARED_NETWORK_NAME` | External Docker network where Postgres lives. |
| `FRONTEND_PORT` | Host port to publish on `127.0.0.1` (operator's nginx fronts this). |
| `DB_*` | Match what was created in step 4. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First-run bootstrap admin. Used only if the users table is empty. |
| `BOOTSTRAP_HOUSEHOLD_*` | First household details. |
| `REGISTRATION_MODE` | `open`, `invite-only` (recommended), or `closed`. |
| `APP_COOKIE_SECURE` | `true` in production. Set to `false` only when running on plain HTTP for local dev. |
| `APP_PUBLIC_URL` | This instance's public frontend origin, e.g. `https://ledger.example.com` (no trailing slash). Required for password-reset and email-change mail — the links are built from it, never from request headers — and used as the fallback origin for the Enable Banking redirect URL when `ENABLE_BANKING_REDIRECT_URL` is blank. |
| Email (SMTP) | All optional, **as a group**: `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_STARTTLS` (default `true`), `MAIL_FROM` (the From address; with Gmail it must be the authenticated account or a verified alias) — plus `APP_PUBLIC_URL`. With none set, nothing changes: no *Forgot your password?* link, reset endpoints 404, an email change applies directly instead of being confirmed, and invitations fall back to raw links. With only some set the feature stays hidden too and the backend logs one startup warning naming the missing ones. The app uses SMTP for password reset links, email-change confirmations and invitation emails. See *Password reset, email change & invitations by email* in §1 for the Gmail specifics (2-Step Verification + App Password). |
| `TELEGRAM_TOKEN_KEY` | Base64 AES key (16/24/32 bytes) used to encrypt stored Telegram bot tokens at rest. Generate with `openssl rand -base64 32`. Required only if a household saves a bot token; keep it stable (rotating it makes stored tokens undecryptable). Optional: `TELEGRAM_API_BASE_URL`, `TELEGRAM_TIMEOUT_MS`. |
| Portfolio pricing | All optional — holdings work unpriced without them. `EQUITY_PRICE_PROVIDER` (`yahoo` default, or `eodhd` / `twelve_data`), `COINGECKO_API_KEY` (Demo key for crypto), `EODHD_API_KEY` / `TWELVEDATA_API_KEY` (only for those providers). FX (Frankfurter) and Yahoo need no key. Base-URL overrides exist for each provider; see `.env.example`. |
| Bank ingestion | All optional. The application id and private key are **not** env vars — each household pastes its own in Settings → Banks. What stays here: `ENABLE_BANKING_SECRET_KEY` (base64 AES key, `openssl rand -base64 32`; encrypts the stored credentials and bank sessions at rest — keep it stable, rotating it makes them undecryptable) and `ENABLE_BANKING_REDIRECT_URL` (your public frontend URL + `/settings/banks/callback`; it identifies the instance, so every household registers the same value in its own EB application — left blank the app derives it from the request, fine for local dev). `ENABLE_BANKING_APP_ID` is read **once at startup**, on the first boot after `V030`, to stamp connections created before credentials were per household (see §Upgrading below); drop it afterwards — a fresh install never needs it. Optional overrides: `ENABLE_BANKING_BASE_URL`, `ENABLE_BANKING_CONSENT_VALID_DAYS`, `ENABLE_BANKING_BACKFILL_DAYS`, `ENABLE_BANKING_TIMEOUT_MS`, `ENABLE_BANKING_MAX_CALLS_PER_DAY` (keep at 4 in production — the PSD2 unattended-access cap). |
| AI features (category suggestions, generalised rules, Ask, FIRE What-If & Plan Review) | All optional, **as a group**. `AI_API_KEY` turns the feature on for the instance (each household owner still opts in). `AI_BASE_URL` (default `https://opencode.ai/zen/go/v1`) is any OpenAI-compatible chat-completions base; `AI_MODEL` (default `deepseek-v4.1-flash` — `deepseek-v4-flash` answers HTTP 410 deprecated); `AI_TIMEOUT_MS` per call (default `120000`). No key → the feature does not exist. A key with a blank `AI_BASE_URL`/`AI_MODEL`, or a changed URL/model without a key, keeps it hidden and logs one `ai_partially_configured missing=…` warning at startup. Requests identify as `User-Agent: shared-ledger/<version>` and carry an `x-opencode-session: <uuid per run>` header, which OpenCode needs for routing and other providers ignore; switching provider is env only. OpenCode Go states it is designed for coding-agent traffic: check that your provider's terms cover this use. |
| `FIRE_MONTE_CARLO_TRIALS` | Trials per scenario for the FIRE Monte Carlo simulation. Default `10000`. |

The `.env` file is git-ignored. `docker compose` reads it implicitly and the backend reads variables from it (via `env_file`).

---

## 6. Start the application

```bash
docker compose pull
docker compose up -d
```

This runs the images CI published for the latest `main` (see the `images` job below). The packages are
private unless made public, so the host needs a one-time `docker login ghcr.io` with a GitHub token that
has `read:packages`.

To build from the checked-out source instead, under the same image names:

```bash
docker compose up -d --build
```

The backend image builds through BuildKit cache mounts holding Gradle's dependency cache and its
incremental-compile state, so a rebuild after a code change recompiles only what changed instead of the
whole module. The first build on a machine has nothing to reuse and takes the full time.

That state surviving between builds is the whole point, and also the thing to distrust when a build
behaves oddly. To rebuild from nothing — empty caches, no reused layers:

```bash
docker compose build --no-cache backend
```

The `images` CI job builds the same way on a runner whose cache mounts always start empty, so the
from-scratch Gradle path is exercised on every push. `docker builder prune` also empties the mounts, along
with everything else.

On pull requests the `images` job only builds the backend and frontend images. On a push to `main`, once
the backend and frontend jobs pass, it publishes them to GitHub Container Registry as
`ghcr.io/sephiman/shared-ledger-backend` and `ghcr.io/sephiman/shared-ledger-frontend`, tagged `latest`
and `sha-<short commit>`.

What happens on first boot:

1. Flyway applies all migrations against the configured database.
2. The Spring Session JDBC schema (`SPRING_SESSION`, `SPRING_SESSION_ATTRIBUTES`) is created alongside the application's own tables.
3. The bootstrap runner sees an empty `users` table and creates the admin user + initial household from `ADMIN_*` and `BOOTSTRAP_HOUSEHOLD_*`.
4. Backend exposes the application on the internal network at `backend:8080`, and Prometheus metrics at `backend:9090/actuator/prometheus` — the management port is **not** published to the host.
5. Frontend nginx serves the SPA and reverse-proxies `/api` to the backend.

Open `http://<host>:${FRONTEND_PORT}` (defaults to port `8087`) and log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

### Putting Nginx Proxy Manager (or any reverse proxy) in front

Both services attach to the single shared external network (`${SHARED_NETWORK_NAME}`), and the frontend publishes its HTTP port on the host. Two ways to point NPM at it — pick whichever fits your setup:

**Path A — over the Docker network (recommended if NPM is in a container on this host).** Attach NPM to the same `${SHARED_NETWORK_NAME}` network. Then in NPM's Proxy Host config, set the **Forward Hostname / IP** to `shared-ledger-frontend` and **Forward Port** to `80`. No host port needs to be reachable from outside; you can set `FRONTEND_BIND_ADDR=127.0.0.1` in `.env` to keep the host port loopback-only as defense in depth.

**Path B — over the host's published port (use this if NPM lives on the host or on a different machine).** Leave `FRONTEND_BIND_ADDR=0.0.0.0` in `.env` so the published port answers on all host interfaces. In NPM set **Forward Hostname / IP** to the host's IP (or `host.docker.internal` if NPM runs in Docker on the same host) and **Forward Port** to `${FRONTEND_PORT}`. Lock the port down at the OS firewall so only NPM (and your own admin IPs) can reach it.

In both paths, NPM terminates TLS and forwards `X-Forwarded-For`, `X-Forwarded-Proto`, and `Host`. The backend trusts these headers via Tomcat's `RemoteIpValve` (`server.forward-headers-strategy=native`), so the session cookie's `Secure` flag and the rate limiter's per-IP keying work correctly behind the proxy. Keep `APP_COOKIE_SECURE=true` in `.env` for external access.

`RemoteIpValve` trusts only **private-range** proxies by default (10/8, 172.16/12, 192.168/16, 127/8) and derives the real client IP from the right of the `X-Forwarded-For` chain — so a client can't spoof `X-Forwarded-For` to dodge the login rate limiter. If your reverse proxy sits on a **public** IP (e.g. NPM on a separate host reached over the internet), add that IP to the trusted set with `SERVER_TOMCAT_REMOTEIP_INTERNAL_PROXIES` (a regex), or the limiter will key every request on the proxy's single IP.

---

## 7. First-time verification recipe

After step 6:

1. **Log in** as the bootstrap admin. The dashboard renders empty.
2. **Add a transaction**: `/transactions` → *Quick add* → expense, today's date, an amount, a category. Confirm it appears in the list.
3. **Create a recurring template**: `/recurring` → *New template* → monthly rent on day 1. Hit *Materialize now*. Confirm the corresponding transactions for the months that already passed appear in `/transactions`. Click *Materialize now* again — the count must not change (idempotency).
4. **Set a budget**: `/budgets` → edit the "Groceries" row for the current month, save, then verify the *Month summary* table shows it.
5. **Take a net-worth snapshot**: `/networth` → *Snapshots* → *New snapshot* → values for every asset class, save. View *Evolution* and *Allocation*.
6. **Record a net-worth movement**: `/networth` → *Flows* → *Movements* → *Create* → contribution to ETFs. Then open *Flows* → *Cash*, add an adjustment, and confirm the estimated balance reflects flows dated after it.
7. **Add a portfolio holding**: `/networth` → *Portfolio* → *New holding* → a crypto (e.g. BTC), link it via the search box, add a BUY lot. Prices backfill into `price_history`; confirm the holding shows a current value and P&L. Take a new snapshot and confirm the crypto class is prefilled as *computed*.
8. **Track a lending**: `/networth` → *Prestado* → *Prestar dinero* → a borrower, a principal, simple interest. Open it, register a payment, and confirm the interest/principal split shows. The Dashboard should now display the money-lent tile.
9. **Configure FIRE**: `/fire` → with the transactions, snapshots and movement from the previous steps, the Lean/FIRE/Fat tiers, coverage and projection derive automatically; tweak SWR, inflation, contribution source, scenarios or the tax brackets in the on-page settings and confirm targets move coherently across chart, tiers and table.
10. **Invite a partner** (owners only): `/settings` → *Members & invitations* → *Issue invitation*. If an email is supplied and SMTP is configured, an invitation email is dispatched (and can be resent via *Resend*); otherwise copy the link `…/register?invite=<token>` and open it in another browser session.
11. **Reset a password** (only if the SMTP group is configured): log out, click *Forgot your password?* on the login page, enter the admin email, open the mailed link, choose a new password. The old password must be refused and every other signed-in device must be back at the login page. Without SMTP configured the link must be absent.
12. **Change the account email**: `/settings` → *Email address* → a new address plus the current password. With SMTP configured the page says a confirmation link is on its way, the old address gets a notice, and nothing changes until the link is opened; without it the change applies immediately and the current tab keeps working. Afterwards only the new address logs in, and every other signed-in device must be back at the login page.
13. **Check observability**:
   - `docker compose logs -f backend` shows JSON logs with `requestId`, `userId`, `householdId` populated.
   - From a container on `${SHARED_NETWORK_NAME}`: `curl http://shared-ledger-backend:9090/actuator/prometheus` returns metrics, including `sl_transactions_created_total`, `sl_snapshots_created_total`, `sl_login_attempts_total`, `sl_active_sessions`, `sl_recurring_materialized_total`.
14. **Switch language**: top-right language picker → ES. Server validation messages localize on subsequent requests via `Accept-Language`.

---

## 8. Operating notes

- **Daily scheduler.** The recurring materializer runs daily at 02:00 UTC (configurable via `app.scheduler.recurring-cron`). The unique partial index on `transactions(recurring_template_id, occurrence_date)` enforces idempotency; reruns never duplicate. Failures don't crash the app — they're logged with `templateId` MDC and counted in `sl_recurring_materialization_failures_total`.
- **Portfolio price refresh.** Background jobs keep `price_history` current: crypto intraday, FX just after midnight, and equities early morning; a fourth keeps the `benchmark_price` series (indices/commodities/crypto) current just after equities and tops up its own FX (all cron-configurable under `app.portfolio.*`). Each is gap-filling and idempotent, isolates failures per symbol/benchmark, and self-heals on the next run; the benchmark series also bootstraps its full history on first start. An optional per-household **auto-snapshot** job can also create scheduled net-worth snapshots (off by default; daily/weekly/monthly).
- **Sessions.** 30-day sliding sessions stored in `SPRING_SESSION`. Cookie `SESSION`, `HttpOnly`, `SameSite=Lax`, `Secure` controlled by `APP_COOKIE_SECURE`. Active session count is exposed as `sl_active_sessions`. A completed password reset deletes all of that user's rows, and so does an email change (the rows are indexed by the login email).
- **CSRF.** The frontend reads the `XSRF-TOKEN` cookie and sends `X-XSRF-TOKEN` on every state-changing request. The frontend hits `/api/auth/csrf` to seed the cookie on app load and on logout.
- **Rate limiting.** Login attempts are limited per source IP via Bucket4j in-memory (5/min, 20/hour by default); password-reset requests per target email (3/hour) and per source IP (10/hour); email-change requests per user (3/hour). State resets on restart — acceptable for a self-hosted single replica.
- **Logs.** JSON to stdout, rotated by Docker (`json-file`, 10MB × 5).
- **Backups.** Postgres is the only durable state; back up the `sharedledger` database with your usual tooling.

### Upgrading: Enable Banking credentials become per household

Applies only to instances that already had bank connections linked through the old instance-wide
env vars. Existing connections survive with **zero re-linking**, provided the env vars are still in
place at deploy time:

1. **Deploy with `ENABLE_BANKING_APP_ID` still set.** Migration `V030` adds
   `bank_connections.app_id`, and on the first boot after it the app stamps every existing
   connection that has none with that env var's value — the application it was actually authorized
   under. This is the bridge — without it the connections cannot be attributed and would need
   re-linking.
2. **An owner opens Settings → Banks and pastes the *same* application id and private key** into
   the credentials card (the key is the same file that was in `ENABLE_BANKING_PRIVATE_KEY`; both the
   full PEM and a bare base64 line are accepted). The ids match, so every connection keeps syncing
   untouched. Between steps 1 and 2 the connections show *credentials required* and background sync
   skips them quietly — an expected, brief gap; the status text says exactly what to do.
3. **Remove `ENABLE_BANKING_APP_ID` and `ENABLE_BANKING_PRIVATE_KEY`** — both now live in the
   household credentials. **Keep `ENABLE_BANKING_SECRET_KEY`** (it encrypts the stored credentials
   and sessions at rest; losing it makes both undecryptable) **and `ENABLE_BANKING_REDIRECT_URL`**
   (unchanged — it is instance configuration and is what the credentials card tells each household
   to register).

Multi-household instances repeat step 2 per household; each one may use its own EB application.

---

## 9. Preparing CSV files for bulk import

The Transactions, Snapshots, Movements, Portfolio, Lendings and Lending-payments importers each accept a UTF-8 CSV with a fixed header row, reachable from *Settings → Data import & export*. The importer parses the file, shows a preview (rows that would be inserted, skipped as duplicates, or rejected with row-level errors), and only writes after explicit confirmation. The same screen offers a single **Export all** ZIP that bundles one CSV per dataset (transactions, recurring templates, movements, snapshots, portfolio, lendings, lending payments); those files re-import cleanly.

The feeds capture different things:

- **Transactions** — day-to-day **income and expenses** (salary, rent, groceries, restaurants). This is the operational ledger used for budgets, savings rate, and the year-over-year analytics.
- **Snapshots** — periodic **net-worth recordings**: how much you currently hold in each asset class and what each liability still owes. This tracks **savings/wealth state** at a point in time.
- **Movements** — capital **moved into or out of** an asset class, or principal paid down on a liability. This tracks **what gets sent to (or taken from) savings**, separately from market gains.
- **Portfolio** — individual **investment holdings** as BUY/SELL lots (crypto, ETFs, stocks, funds). This drives per-holding valuation, P&L, and the snapshot prefill for market asset classes.
- **Lendings** and **Lending payments** — money lent to other people and the repayments received against it. Tracking-only; never touches transactions or net worth.
- **Assets** — named things you own (property, vehicles, valuables) with their dated value history; they add to net worth.
- **Liabilities** — named debts with their balance history and the amortizable flag/charge day; they subtract from net worth.
- **Amortization** — the schedule of each amortizable liability: its parts, rate revisions, prepayments, and generated instalments. Paired one-to-one with the Liabilities feed (import liabilities first, then amortization).

> **Tip — converting bank statements.** Banks rarely export in the shape these importers need. The fastest path is: download the statement (CSV, OFX, PDF), open ChatGPT, Claude, or any other LLM, paste the file, and ask it to rewrite it into one of the formats below — share the column list and an example row from this section.
>
> **Always review the converted file before importing.** Open the CSV in a spreadsheet and spot-check at least the `category_code` column for transactions: LLMs frequently miscategorize merchants (gas stations bucketed as groceries, streaming charges sent to utilities, refunds flipped to expenses). Even with the importer's preview step, mis-categorized rows that pass validation will silently distort your budgets and analytics. The same review applies to `type` / target columns for movements and `kind` / `key` for snapshots.

### Transactions CSV

Header (exact column names, any order): `date,direction,category_code,amount,description,created_at,updated_at,is_refund,refund_of_key`.

| Column | Required | Values |
| --- | --- | --- |
| `date` | yes | ISO date, `YYYY-MM-DD`. Must not be more than one year in the future. |
| `direction` | yes | `income` or `expense`. Must match the category's kind. |
| `category_code` | yes | Stable category code (see list below). Custom categories use codes of the form `{group}.{slug}` (or `income.{slug}`) as created in *Settings → Custom categories*. |
| `amount` | yes | Decimal with up to two decimals (e.g. `1234.56`), positive — except on a refund row, where it is negative. Comma decimal separators are also accepted. |
| `description` | no | Free text, up to 500 characters. May be empty. |
| `created_at` | no | ISO-8601 instant (e.g. `2026-01-15T08:30:00Z`). Leave blank to use the current time. |
| `updated_at` | no | ISO-8601 instant. Leave blank to use the current time. |
| `is_refund` | no | `true` or `false` (blank means `false`). A refund is money coming back for a past purchase: `direction` must be `expense` and the amount negative. |
| `refund_of_key` | no | Only on a refund row: the purchase it nets, named as `date\|direction\|category_code\|amount\|description`. |

**Files exported before refunds existed** — the seven-column header without `is_refund` and
`refund_of_key` — are still accepted, and every row in them is read as an ordinary transaction.

Because ids are not exported, a refund names its original by that natural key (the amount inside the key
uses a dot: it is an identifier, not a displayed number). On import the link is resolved against the
purchases in the same file first — originals are inserted before refunds, so row order doesn't matter — and
then against the household's existing transactions. If the purchase can't be found, or the key is stale
because the original was edited after the export, the refund is **imported without the link** and the
preview reports how many; it is never a row error.

Global `category_code` values:

- **Income** (flat): `income.salary`, `income.pension`, `income.reimbursements`, `income.benefits`, `income.financial`, `income.other`, `income.transfers`.
- **Home**: `home.rent`, `home.mortgage`, `home.utilities`, `home.insurance_fees`, `home.services`, `home.taxes`, `home.repairs`, `home.furniture`, `home.other`.
- **Transport**: `transport.fuel`, `transport.public`, `transport.airfare`, `transport.car_maintenance`, `transport.parking`, `transport.other`.
- **Groceries**: `groceries.groceries`.
- **Shopping**: `shopping.clothing`, `shopping.electronics`, `shopping.gifts`, `shopping.other`.
- **Outings**: `outings.restaurants`, `outings.travel`, `outings.subscriptions`, `outings.hobbies`, `outings.lottery`.
- **Financial**: `financial.fees`.
- **Health**: `health.medical`, `health.pharmacy`.
- **Personal**: `personal.personal_care`, `personal.education`, `personal.other`.

Rows that match an existing transaction on `(date, direction, category_code, amount, description)` are skipped automatically — re-importing the same file is safe. When the same file contains the same row more than once, every copy is imported with ` (2)`, ` (3)`, … appended to the description so each transaction stays unique, and the preview lists every renamed row before you confirm.

> **Trade-off.** Because the dedup key includes the description, the importer can't tell whether two rows that look identical are actually two separate transactions or one transaction listed twice — so once a row exists in the DB, every later upload of an identical row is skipped, including rows that appear twice in the *same* upload alongside the DB copy. To add a genuine second copy, give it a distinct description (or delete the existing row first).

Example:

```csv
date,direction,category_code,amount,description,created_at,updated_at,is_refund,refund_of_key
2026-01-31,income,income.salary,2850.00,January payroll,,,false,
2026-02-03,expense,groceries.groceries,42.17,Mercadona,,,false,
2026-02-05,expense,outings.restaurants,28.50,Sushi,,,false,
2026-02-19,expense,groceries.groceries,-12.00,Mercadona return,,,true,2026-02-03|expense|groceries.groceries|42.17|Mercadona
```

### Snapshots CSV

Header (exact column names, any order): `date,note,kind,key,value`.

A snapshot is a group of rows sharing the same `date` (and `note`, if set). Each row carries one asset-class value or one liability balance. **Every asset class and every active liability must appear for each date** — partial snapshots are rejected.

| Column | Required | Values |
| --- | --- | --- |
| `date` | yes | ISO date. The grouping key. |
| `note` | no | Optional note for the snapshot. Must be identical across every row sharing a `date`. |
| `kind` | yes | `asset` or `liability`. |
| `key` | yes | For `asset`: one of `cash`, `fund`, `etfs`, `stocks`, `crypto`, `pension`. For `liability`: the liability's name as configured in *Settings → Liabilities* (must currently be active). |
| `value` | yes | Non-negative decimal with up to two decimals; `0` is allowed for an empty class or paid-off liability. |

When a snapshot already exists for one of the imported dates, you pick the policy on the Import dialog: `skip` (keep what's there), `replace` (delete and re-create), or `abort` (refuse the import).

Example (two snapshots, one liability called "Archena mortgage"):

```csv
date,note,kind,key,value
2026-01-31,,asset,cash,4200.00
2026-01-31,,asset,fund,18000.00
2026-01-31,,asset,etfs,9500.00
2026-01-31,,asset,stocks,2100.00
2026-01-31,,asset,crypto,300.00
2026-01-31,,asset,pension,11000.00
2026-01-31,,liability,Archena mortgage,142300.00
2026-02-28,Bonus paid in,asset,cash,5100.00
2026-02-28,Bonus paid in,asset,fund,18750.00
2026-02-28,Bonus paid in,asset,etfs,9600.00
2026-02-28,Bonus paid in,asset,stocks,2050.00
2026-02-28,Bonus paid in,asset,crypto,280.00
2026-02-28,Bonus paid in,asset,pension,11200.00
2026-02-28,Bonus paid in,liability,Archena mortgage,141950.00
```

### Movements CSV

Header (exact column names, any order): `date,type,asset_class_code,liability_name,amount,description,created_at`.

| Column | Required | Values |
| --- | --- | --- |
| `date` | yes | ISO date. Must not be more than one year in the future. |
| `type` | yes | `contribution`, `withdrawal`, or `debt_payment`. |
| `asset_class_code` | conditional | Required when `type` is `contribution` or `withdrawal`; must be empty otherwise. One of `cash`, `fund`, `etfs`, `stocks`, `crypto`, `pension`. |
| `liability_name` | conditional | Required when `type` is `debt_payment`; must be empty otherwise. Must match a liability configured for the household. |
| `amount` | yes | Positive decimal with up to two decimals. |
| `description` | no | Free text, up to 500 characters. |
| `created_at` | no | ISO-8601 instant. Leave blank to use the current time. |

Rows that match an existing movement on `(date, type, target, amount, description)` are skipped automatically. When the same file contains the same row more than once, every copy is imported with ` (2)`, ` (3)`, … appended to the description so each movement stays unique, and the preview lists every renamed row before you confirm.

> **Trade-off.** Same caveat as transactions: the dedup key includes the description, so once a row exists in the DB, every later upload of an identical row is skipped. To add a genuine second copy, give it a distinct description (or delete the existing row first).

Example:

```csv
date,type,asset_class_code,liability_name,amount,description,created_at
2026-01-05,contribution,etfs,,500.00,DCA — VWCE,
2026-01-15,contribution,fund,,300.00,DCA — world index,
2026-02-01,debt_payment,,Archena mortgage,650.00,February principal,
2026-03-10,withdrawal,stocks,,1200.00,Sold AAPL,
```

### Portfolio CSV

Uses the **European-CSV dialect**: UTF-8, **semicolon (`;`) column separator**, **comma (`,`) decimal**, ISO dates. One row per lot; rows sharing `(asset_class, symbol)` group into one holding, created on demand. This is exactly what *Portfolio → Export CSV* produces.

Header: `type;asset_class;symbol;label;native_currency;isin;provider;provider_symbol;traded_on;quantity;unit_price;cost_currency;fee;note`.

| Column | Required | Values |
| --- | --- | --- |
| `type` | no | `BUY` or `SELL`. Empty defaults to `BUY`. |
| `asset_class` | yes | `crypto`, `etf`, `stock`, or `fund`. |
| `symbol` | yes | Your identifier for the holding (e.g. `BTC`, `WEBN`, `AAPL`); uppercased. |
| `label` | no | Display name; taken from the first row of the holding. |
| `native_currency` | no | ISO 4217 currency the instrument trades in. Defaults to EUR. |
| `isin` | no | 12-char ISIN; used to auto-link stocks/ETFs on import when no provider is given. |
| `provider` | no | `coingecko`, `yahoo`, `eodhd`, or `twelvedata`. Optional way to link the price source directly. |
| `provider_symbol` | conditional | The holding's exact identifier at that provider (e.g. `bitcoin`, `WEBN.DE`). Required whenever `provider` is set; both must be given together or both left empty. |
| `traded_on` | yes | Trade date, `YYYY-MM-DD`. |
| `quantity` | yes | Positive, comma decimal, up to 12 decimals. |
| `unit_price` | yes | Price per unit in `cost_currency` (purchase price for BUY, sale price for SELL). |
| `cost_currency` | no | Currency of `unit_price`/`fee`. Defaults to `native_currency`. |
| `fee` | no | Optional trade fee in `cost_currency`. |
| `note` | no | Free text (≤ 500 chars). Not part of the duplicate check. |

Provider columns are the round-trip mechanism for keeping links across export/import. For everyday use it's easiest to leave them blank and link each holding from the app's search after importing — that resolves the exact provider symbol for you. Sells must be covered by earlier buys (an oversell is a row error at preview). Rows matching an existing lot on `(type, asset_class, symbol, traded_on, quantity, unit_price, currency)` are skipped, so re-importing an export is safe.

Example:

```csv
type;asset_class;symbol;label;native_currency;isin;provider;provider_symbol;traded_on;quantity;unit_price;cost_currency;fee;note
BUY;crypto;BTC;Bitcoin;EUR;;coingecko;bitcoin;2025-11-15;0,05;62000,00;EUR;5,00;DCA
BUY;etf;WEBN;Amundi Prime All Country;EUR;IE0009OA6R05;yahoo;WEBN.DE;2026-01-10;120;9,87;EUR;1,50;
SELL;etf;WEBN;Amundi Prime All Country;EUR;IE0009OA6R05;yahoo;WEBN.DE;2026-05-10;50;11,05;EUR;1,50;Rebalancing
BUY;fund;MSCIW;World index fund;EUR;;;;2026-01-31;15,5;95,20;EUR;;
```

### Lendings CSV

Lendings and their payments use the **European-CSV dialect**: UTF-8, **semicolon (`;`) column separator**, **comma (`,`) decimal**, RFC-4180 quoting, ISO dates, positive amounts only. The first row is the literal header. This is exactly what *Prestado → Export lendings CSV* produces.

Header: `borrower_name;principal_amount;start_date;interest_type;annual_interest_rate;compounding_period;description;status`.

| Column | Required | Values |
| --- | --- | --- |
| `borrower_name` | yes | Free text (≤ 120 chars). The person you lent to. |
| `principal_amount` | yes | Positive decimal, comma decimal (e.g. `1000,00`). |
| `start_date` | yes | ISO date, `YYYY-MM-DD`. Date the money was lent. |
| `interest_type` | yes | `none`, `simple`, or `compound` (lowercase). |
| `annual_interest_rate` | conditional | Percentage points (e.g. `5,00` = 5 %). Required when `interest_type` is `simple` or `compound`; must be empty for `none`. |
| `compounding_period` | conditional | `monthly` or `yearly`. Required when `interest_type=compound`; must be empty otherwise. |
| `description` | no | Free text up to 500 characters. |
| `status` | no | `active`, `settled`, or `written_off`. Defaults to `active`. |

Rows whose `(borrower_name, start_date, principal_amount)` match an existing lending are skipped automatically.

Example:

```csv
borrower_name;principal_amount;start_date;interest_type;annual_interest_rate;compounding_period;description;status
Alice;1000,00;2025-01-01;none;;;Lending for car repair;active
Bob;5000,00;2024-06-15;simple;5,00;;;active
Carol;3000,00;2024-03-01;compound;4,50;monthly;Renovation lending;active
```

### Lending payments CSV

Header: `borrower_name;lending_start_date;payment_date;amount;description`.

| Column | Required | Values |
| --- | --- | --- |
| `borrower_name` | yes | Must match an existing lending's `borrower_name`. |
| `lending_start_date` | yes | Must match that lending's `start_date`; together with the borrower it locates the lending. |
| `payment_date` | yes | ISO date of the payment received. |
| `amount` | yes | Positive decimal, comma decimal. |
| `description` | no | Free text. |

If a row matches no lending it is rejected (`IMPORT_LENDING_UNKNOWN`); if the `(borrower_name, lending_start_date)` pair matches more than one lending the row is rejected as ambiguous (`IMPORT_LENDING_AMBIGUOUS`). Rows whose `(borrower_name, lending_start_date, payment_date, amount, description)` match an existing payment are skipped automatically.

Example:

```csv
borrower_name;lending_start_date;payment_date;amount;description
Alice;2025-01-01;2025-02-01;200,00;First repayment
Bob;2024-06-15;2024-07-15;500,00;
```

### Assets CSV

Header: `name;type;active;value_date;value`. One row per dated value; repeat the name across an asset's rows. Leave `value_date`/`value` empty to import an asset with no history yet.

| Column | Required | Values |
| --- | --- | --- |
| `name` | yes | Asset name; identifies the asset (reused if it already exists). |
| `type` | yes | `property`, `vehicle` or `other`. |
| `active` | yes | `true` / `false`. Inactive assets are excluded from new snapshots. |
| `value_date` | no | ISO date of a value observation. |
| `value` | if `value_date` set | Value on that date; comma decimal. |

An asset is matched by name; a value row already present (same date and value) is skipped, so re-importing an export is safe.

```csv
name;type;active;value_date;value
House;property;true;2026-01-15;450000,00
House;property;true;2026-06-20;500000,00
Car;vehicle;true;2026-01-01;18000,00
```

### Liabilities CSV

Header: `name;type;active;counts_toward_net_worth;amortizable;charge_day;balance_date;balance` (older 6-column files without `type` or `counts_toward_net_worth` are still accepted, defaulting to `other_debt` and `true`). One row per dated balance. Amortizable loans carry their schedule via the [Amortization CSV](#amortization-csv) and usually leave the balance columns empty here.

| Column | Required | Values |
| --- | --- | --- |
| `name` | yes | Liability name; identifies it (reused if it exists). |
| `type` | no | `mortgage` / `other_debt` (defaults to `other_debt`). |
| `active` | yes | `true` / `false`. |
| `counts_toward_net_worth` | no | `true` / `false` (defaults to `true`). |
| `amortizable` | yes | `true` when the balance is computed by a schedule. |
| `charge_day` | if `amortizable` | Day of month (1–31) the instalment is charged. |
| `balance_date` | no | ISO date of a manual balance (empty for amortizable). |
| `balance` | if `balance_date` set | Balance on that date; comma decimal. |

Matched by name; a balance row already present (same date and value) is skipped. **Import Liabilities before the Amortization feed** (the amortization rows reference existing liabilities).

```csv
name;type;active;counts_toward_net_worth;amortizable;charge_day;balance_date;balance
Credit card;other_debt;true;true;false;;2026-03-31;1200,00
Mortgage;mortgage;true;true;true;28;;
```

### Amortization CSV

The schedule of each amortizable liability — one record per row, discriminated by `record_type`. Header:

`liability_name;part_label;record_type;date;method;principal;annual_rate;term_months;instalment;amount;mode;interest;resulting_balance;start_mode;anchor_date;anchor_balance`

- The referenced **liability must already exist** (import Liabilities first).
- `record_type` is one of `part`, `revision`, `prepayment`, `entry`; a part's row must come **before** its revisions/prepayments/entries. `part_label` ties a part's rows together within its liability.
- Columns used per record type: **part** → `method`, `principal`, `annual_rate`, `term_months`, `instalment`, `start_mode`, `anchor_date`, `anchor_balance`; **revision** → `annual_rate`; **prepayment** → `amount`, `mode`; **entry** (a generated instalment) → `principal`, `interest`, `resulting_balance`.
- Valid values: `method` = `french` / `german` / `interest_only` / `zero`; `mode` = `reduce_term` / `reduce_instalment`; `start_mode` = `current_balance` / `origin`.

Existing parts (matched by start date, principal and method), revisions, prepayments and entries are skipped, so re-importing an export is safe.

```csv
liability_name;part_label;record_type;date;method;principal;annual_rate;term_months;instalment;amount;mode;interest;resulting_balance;start_mode;anchor_date;anchor_balance
Mortgage;Part A;part;2026-01-01;french;200000,00;3,5000;300;;;;;;current_balance;;
Mortgage;Part A;revision;2027-01-01;;;4,0000;;;;;;;;;
Mortgage;Part A;prepayment;2026-06-01;;;;;;10000,00;reduce_term;;;;;
Mortgage;Part A;entry;2026-02-01;;299,55;;;;;;583,33;199700,45;;;
```

---

## 10. Local development (no Docker)

Backend:

```bash
cd backend
# Ensure DB_* env vars point to a real Postgres
APP_COOKIE_SECURE=false ADMIN_EMAIL=dev@example.com ADMIN_PASSWORD=devdevdev \
  ./gradlew bootRun
```

Password reset by email stays hidden unless the SMTP group **and** `APP_PUBLIC_URL` are set (for the Vite
dev server that is `APP_PUBLIC_URL=http://localhost:5173`); any local SMTP sink works for `SMTP_HOST`. The
same group decides whether an email change is confirmed by a mailed link or applied on the spot.

Frontend:

```bash
cd frontend
npm install
npm run dev
# Visit http://localhost:5173 — Vite proxies /api to http://localhost:8080
```

Tests:

```bash
cd backend && ./gradlew test    # Testcontainers spins up Postgres
cd frontend && npm test
```

The backend suite boots one Spring context and runs its test classes four at a time against it
(`backend/src/test/resources/junit-platform.properties`). Classes that seed a shared stub bean, or that
write to a table keyed globally rather than per household — asset prices, fx rates, benchmark series —
must carry a matching `@ResourceLock`, otherwise they collide with whatever runs alongside them.

To keep the Postgres container alive between runs instead of starting a fresh one each time:

```bash
echo 'testcontainers.reuse.enable=true' >> ~/.testcontainers.properties
```

The suite cleans and re-migrates the schema at startup, so a reused container still starts empty. The
container stays running afterwards; `docker rm -f` it when you want it gone. CI leaves this off and gets
a throwaway container.

---

## 11. Project layout

```
shared-ledger/
├── backend/
│   ├── build.gradle.kts
│   ├── Dockerfile
│   └── src/main/{kotlin,resources}/...
├── frontend/
│   ├── package.json
│   ├── Dockerfile
│   ├── nginx.conf
│   └── src/...
├── docker-compose.yml
├── .env.example
└── README.md
```

## License

Copyright © 2026 Sephilabs.

This project is licensed under the **GNU Affero General Public License v3.0** (AGPL-3.0-only). See [LICENSE](LICENSE) for the full text.

The AGPL extends the GPL with a network-use clause: if you run a modified version of this software as a network service, you must make the complete corresponding source code of your modified version available to its users. Use, study, and modification are otherwise free under the terms of the license.
