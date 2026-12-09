import { useEffect, useMemo, useState, type ReactNode } from "react";
import { restoreInteger, usePersistedState } from "@/lib/usePersistedState";
import { useTranslation } from "react-i18next";
import { useActiveHousehold } from "@/auth/AuthContext";
import { useSaveTaxSettings, useTaxOverview, type EsTax, type NlTax, type TaxCountry, type TaxOverview, type TaxSettingsInput } from "@/api/taxes";
import { useRealizedGains, usePortfolioSummary, useSetLotTaxInclusion, type HoldingSummary, type Lot } from "@/api/portfolio";
import { useLiabilities, useUpsertLiability } from "@/api/networth";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, CardBody, CardHeader, Chip, Input, Label, Select } from "@/components/ui/primitives";
import { InfoTip } from "@/components/ui/InfoTip";
import { Ticker } from "@/components/ui/Ticker";
import { formatDate } from "@/lib/dates";
import { formatMoney, formatPercent, formatPrice, formatQuantity } from "@/lib/money";
import { RealizedGainsSection } from "../portfolio/RealizedGainsSection";
import { tradeYears } from "../portfolio/performanceStats";

export const ES_REGIONS = [
  "an", "ar", "as", "ib", "cn", "cb", "cm", "cl", "ct", "ex", "ga", "md", "mc", "ri", "vc", "ce", "ml",
  "pv_al", "pv_bi", "pv_gi", "nc",
] as const;

/** Capital and wealth taxes of a fiscal year, followed by that year's realized gains and fees. */
export function TaxesTab() {
  const household = useActiveHousehold();
  const [year, setYear] = usePersistedState<number | null>("taxes.year", null, restoreInteger);
  const [taxYears, setTaxYears] = useState<number[]>([]);
  // Years without tax tables only show gains and fees, so the overview is not asked for them.
  const { data } = useTaxOverview(household.householdId, year != null && taxYears.includes(year) ? year : null);
  useEffect(() => {
    if (data) setTaxYears(data.years);
  }, [data]);
  const { data: gains } = useRealizedGains(household.householdId, null);
  const { data: summary } = usePortfolioSummary(household.householdId);
  const shownYear = year ?? data?.year ?? null;
  // Tax years plus any year with tax-included trades, so gains and fees of older years stay reachable.
  const holdings = useMemo(() => summary?.holdings ?? [], [summary]);
  const years = useMemo(
    () =>
      [...new Set([...(data?.years ?? []), ...(gains?.years ?? []), ...tradeYears(holdings, true)])].sort(
        (a, b) => b - a,
      ),
    [data, gains, holdings],
  );
  const hasTaxes = shownYear != null && (data?.years ?? []).includes(shownYear);
  return (
    <div className="space-y-4">
      {hasTaxes && data && data.year === shownYear ? (
        <TaxCard data={data} holdings={holdings} years={years} onYear={setYear} />
      ) : (
        <Card>
          <CardBody className="space-y-4">
            <YearSelect years={years} value={shownYear} onChange={setYear} />
            {shownYear != null && data && !hasTaxes && <NoParams year={shownYear} />}
            <CryptoLotsBox holdings={holdings} />
          </CardBody>
        </Card>
      )}
      {shownYear != null && <RealizedGainsSection year={shownYear} />}
    </div>
  );
}

function NoParams({ year }: { year: number }) {
  const { t } = useTranslation();
  return <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">{t("taxes.no_params", { year })}</p>;
}

function YearSelect({ years, value, onChange }: { years: number[]; value: number | null; onChange: (y: number) => void }) {
  const { t } = useTranslation();
  return (
    <div className="w-28">
      <Label>{t("portfolio.gains_year")}</Label>
      <Select value={String(value ?? "")} onChange={(e) => onChange(Number(e.target.value))}>
        {years.map((y) => (
          <option key={y} value={y}>{y}</option>
        ))}
      </Select>
    </div>
  );
}

function TaxCard({
  data,
  holdings,
  years,
  onYear,
}: {
  data: TaxOverview;
  holdings: HoldingSummary[];
  years: number[];
  onYear: (y: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const household = useActiveHousehold();
  const save = useSaveTaxSettings(household.householdId, data.year);
  const s = data.settings;
  const [draft, setDraft] = useState<TaxSettingsInput>(s);
  useEffect(() => setDraft(data.settings), [data.settings]);
  const commit = (patch: Partial<TaxSettingsInput>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    save.mutate(next);
  };
  const money = (v: string | number) => formatMoney(v, household.currency, lang);
  const country = draft.country;
  const result = country === "NL" ? data.nl : data.es;
  const other = country === "NL" ? data.es : data.nl;
  const otherCountry: TaxCountry = country === "NL" ? "ES" : "NL";
  const provisional = country === "NL" ? (data.nl?.params.provisional.length ?? 0) > 0 : data.es?.provisional;

  return (
    <Card>
      <CardHeader>
        <p className="font-medium">{t("taxes.title")}</p>
        <p className="mt-1 max-w-3xl text-sm text-gray-500 dark:text-gray-400">{t("taxes.description")}</p>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <YearSelect years={years} value={data.year} onChange={onYear} />
          {data.countries.length > 1 && (
            <div>
              <Label>{t("taxes.residence")}</Label>
              <div className="flex gap-2">
                {data.countries.map((c) => (
                  <Chip key={c} active={country === c} onClick={() => commit({ country: c })}>
                    {t(`taxes.country.${c}`)}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <div>
            <Label className="flex items-center gap-1">
              {t("taxes.owners")}
              <InfoTip label={t("taxes.owners")}>{t("taxes.owners_help")}</InfoTip>
            </Label>
            <div className="flex items-center gap-3 text-sm">
              {[false, true].map((p) => (
                <label key={String(p)} className="flex items-center gap-1.5">
                  <input type="radio" checked={draft.partner === p} onChange={() => commit({ partner: p })} />
                  {t(p ? "taxes.owners_partner" : "taxes.owners_single")}
                </label>
              ))}
            </div>
          </div>
          {draft.partner && (
            <div className="w-36">
              <Label>{t("taxes.first_share")}</Label>
              <NumberField
                value={draft.firstSharePct}
                min={0}
                max={100}
                suffix="%"
                onCommit={(v) => commit({ firstSharePct: v })}
              />
            </div>
          )}
          {country === "ES" && (
            <div className="w-56">
              <Label>{t("taxes.region")}</Label>
              <Select value={draft.esRegion ?? "average"} onChange={(e) => commit({ esRegion: e.target.value })}>
                <option value="average">{t("taxes.region_average")}</option>
                {ES_REGIONS.filter((r) => data.es?.wealth.regions.some((x) => x.region === r)).map((r) => (
                  <option key={r} value={r}>{t(`taxes.regions.${r}`)}</option>
                ))}
              </Select>
            </div>
          )}
          <div className="w-44">
            <Label className="flex items-center gap-1">
              {t("taxes.other_income")}
              <InfoTip label={t("taxes.other_income")}>{t("taxes.other_income_help")}</InfoTip>
            </Label>
            <NumberField value={draft.otherIncome} min={0} onCommit={(v) => commit({ otherIncome: v })} />
          </div>
          {country === "NL" && (
            <div className="w-44">
              <Label className="flex items-center gap-1">
                {t("taxes.debt_interest")}
                <InfoTip label={t("taxes.debt_interest")}>{t("taxes.debt_interest_help")}</InfoTip>
              </Label>
              <NumberField value={draft.debtInterest} min={0} onCommit={(v) => commit({ debtInterest: v })} />
            </div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge tone="sky">{t("taxes.params_year", { year: country === "NL" ? data.nl?.paramsYear : data.es?.paramsYear })}</Badge>
          {data.inProgress && <Badge tone="amber">{t("taxes.in_progress")}</Badge>}
          {provisional && <Badge tone="amber">{t(country === "NL" ? "taxes.provisional" : "taxes.approximate")}</Badge>}
          {!s.saved && <Badge>{t("taxes.not_saved")}</Badge>}
        </div>
      </CardHeader>
      <CardBody className="space-y-5">
        {result == null ? (
          <NoParams year={data.year} />
        ) : (
          <>
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t("taxes.total")}</p>
                <p className="text-2xl font-semibold tabular-nums">{money(result.tax)}</p>
              </div>
              {draft.partner && country === "NL" && data.nl && (
                <PersonSplit persons={data.nl.persons.map((p) => p.tax)} money={money} />
              )}
              {draft.partner && country === "ES" && data.es && (
                <PersonSplit
                  persons={data.es.income.persons.map((p, i) => Number(p.tax) + Number(data.es!.wealth.persons[i]?.tax ?? 0))}
                  money={money}
                />
              )}
              {other && (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t("taxes.other_country", { country: t(`taxes.country.${otherCountry}`), value: money(other.tax) })}
                </p>
              )}
            </div>
            {country === "NL" && data.nl && <NlDetail nl={data.nl} money={money} />}
            {country === "ES" && data.es && <EsDetail es={data.es} money={money} />}
            <CryptoLotsBox holdings={holdings} />
            <p className="text-xs text-gray-500 dark:text-gray-400">{t(country === "NL" ? "taxes.nl_disclaimer" : "taxes.es_disclaimer")}</p>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** "−1.234 €" for a deduction, but a plain "0,00 €" when there is nothing to deduct. */
function minus(money: (v: string | number) => string, v: string | number): string {
  return Number(v) === 0 ? money(0) : `−${money(v)}`;
}

function PersonSplit({ persons, money }: { persons: (string | number)[]; money: (v: string | number) => string }) {
  const { t } = useTranslation();
  return (
    <p className="text-sm tabular-nums text-gray-600 dark:text-gray-300">
      {persons.map((p, i) => `${t("taxes.person", { n: i + 1 })}: ${money(p)}`).join(" · ")}
    </p>
  );
}

/** Text input for an amount or percentage that saves on blur/Enter, not on every keystroke. */
function NumberField({
  value,
  onCommit,
  min,
  max,
  suffix,
}: {
  value: string;
  onCommit: (v: string) => void;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const flush = () => {
    const n = Number(text.replace(",", "."));
    if (!Number.isFinite(n) || (min != null && n < min) || (max != null && n > max)) {
      setText(value);
      return;
    }
    if (n !== Number(value)) onCommit(String(n));
  };
  return (
    <div className="flex items-center gap-1">
      <Input
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={flush}
        onKeyDown={(e) => e.key === "Enter" && flush()}
        className="tabular-nums"
      />
      {suffix && <span className="text-sm text-gray-500">{suffix}</span>}
    </div>
  );
}

function Rows({ rows }: { rows: { label: ReactNode; value: string; strong?: boolean; muted?: boolean }[] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className={`border-b border-border last:border-0 ${r.strong ? "font-semibold" : ""}`}>
            <td className={`py-1.5 pr-2 ${r.muted ? "text-gray-500 dark:text-gray-400" : ""}`}>{r.label}</td>
            <td className="py-1.5 text-right font-mono tabular-nums">{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Panel({ title, children, active, badge }: { title: string; children: ReactNode; active?: boolean; badge?: string }) {
  return (
    <div className={`rounded-md border p-3 ${active ? "border-primary" : "border-border"}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-medium">{title}</p>
        {badge && <Badge tone={active ? "green" : "neutral"}>{badge}</Badge>}
      </div>
      {children}
    </div>
  );
}

function NlDetail({ nl, money }: { nl: NlTax; money: (v: string | number) => string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const pct = (v: string, digits = 2) => formatPercent(Number(v) * 100, lang, digits);
  const d = nl.deemed;
  const persons = Math.round(Number(d.exempt) / Number(nl.params.exemptPerPerson)) || 1;
  const a = nl.actual;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title={t("taxes.nl_deemed")}
          active={!nl.actualApplies}
          badge={!nl.actualApplies ? t("taxes.applies") : money(d.tax)}
        >
          <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
            {t("taxes.nl_deemed_help", { date: formatDate(nl.peildatum, lang) })}
          </p>
          <Rows
            rows={[
              { label: `${t("taxes.nl_savings")} × ${pct(nl.params.rateSavings)}`, value: money(d.savings) },
              { label: `${t("taxes.nl_other")} × ${pct(nl.params.rateOther)}`, value: money(d.otherAssets) },
              {
                label: `${t("taxes.nl_debts")} (${t("taxes.nl_threshold", { value: money(Number(nl.params.debtThresholdPerPerson) * persons) })}) × ${pct(nl.params.rateDebts)}`,
                value: minus(money, d.debtsCounted),
              },
              { label: t("taxes.nl_return"), value: money(d.deemedReturn), strong: true },
              { label: t("taxes.nl_base"), value: money(d.base), muted: true },
              { label: t("taxes.nl_exempt"), value: minus(money, d.exempt), muted: true },
              { label: t("taxes.nl_taxable"), value: money(d.taxableBase), muted: true },
              { label: t("taxes.nl_share", { value: pct(d.taxableShare) }), value: money(d.benefit), strong: true },
              { label: t("taxes.nl_tax", { rate: pct(nl.params.taxRate, 0) }), value: money(d.tax), strong: true },
            ]}
          />
        </Panel>
        {a ? (
          <Panel
            title={t("taxes.nl_actual")}
            active={nl.actualApplies}
            badge={nl.actualApplies ? t("taxes.applies") : money(a.tax)}
          >
            <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
              {t(a.complete ? "taxes.nl_actual_help" : "taxes.nl_actual_help_ytd", {
                from: formatDate(a.from, lang),
                to: formatDate(a.to, lang),
              })}
            </p>
            <Rows
              rows={[
                { label: t("taxes.nl_actual_portfolio"), value: money(a.portfolioReturn) },
                { label: t("taxes.nl_actual_lent"), value: money(a.lendingInterest) },
                { label: t("taxes.nl_actual_other"), value: money(a.otherAssetsChange) },
                { label: t("taxes.other_income"), value: money(a.otherIncome) },
                { label: t("taxes.debt_interest"), value: minus(money, a.debtInterest) },
                { label: t("taxes.nl_actual_total"), value: money(a.total), strong: true },
                { label: t("taxes.nl_tax", { rate: pct(nl.params.taxRate, 0) }), value: money(a.tax), strong: true },
              ]}
            />
          </Panel>
        ) : (
          <Panel title={t("taxes.nl_actual")}>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t("taxes.nl_actual_none")}</p>
          </Panel>
        )}
      </div>
      <DebtsBox wealth={nl.wealth} money={money} country="NL" />
      <WealthUsed wealth={nl.wealth} money={money} country="NL" />
    </div>
  );
}

function EsDetail({ es, money }: { es: EsTax; money: (v: string | number) => string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const inc = es.income;
  const w = es.wealth;
  const sum = (pick: (p: (typeof w.persons)[number]) => string) => w.persons.reduce((acc, p) => acc + Number(pick(p)), 0);
  const regionName = (r: string) => (r === "average" ? t("taxes.region_average") : t(`taxes.regions.${r}`));
  const sortedRegions = [...w.regions].sort((x, y) => Number(x.tax) - Number(y.tax));
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t("taxes.es_income")} badge={money(inc.tax)}>
          <Rows
            rows={[
              { label: t("taxes.es_gains"), value: money(inc.gains) },
              { label: t("taxes.other_income"), value: money(inc.otherIncome) },
              ...(Number(inc.lossesCarriedIn) > 0
                ? [{ label: t("taxes.es_losses_in"), value: money(inc.lossesCarriedIn), muted: true }]
                : []),
              ...(Number(inc.lossesUsed) + Number(inc.lossesOffsetAgainstIncome) > 0
                ? [{ label: t("taxes.es_losses_used"), value: minus(money, Number(inc.lossesUsed) + Number(inc.lossesOffsetAgainstIncome)) }]
                : []),
              { label: t("taxes.es_base"), value: money(inc.base), strong: true },
              { label: t("taxes.es_income_tax"), value: money(inc.tax), strong: true },
              ...(Number(inc.lossesLeft) > 0
                ? [{ label: t("taxes.es_losses_left"), value: money(inc.lossesLeft), muted: true }]
                : []),
            ]}
          />
        </Panel>
        <Panel title={t("taxes.es_wealth", { date: formatDate(w.date, lang) })} badge={money(w.tax)}>
          {w.persons.length > 0 ? (
            <Rows
              rows={[
                { label: t("taxes.es_net"), value: money(sum((p) => p.net)) },
                { label: t("taxes.es_home_exempt"), value: minus(money, sum((p) => p.homeExempt)), muted: true },
                { label: t("taxes.es_wealth_base"), value: money(sum((p) => p.base)), strong: true },
                { label: t("taxes.es_quota"), value: money(sum((p) => p.quota)) },
                { label: t("taxes.es_rebate"), value: minus(money, sum((p) => p.rebate)), muted: true },
                ...(sum((p) => p.solidarity) > 0 ? [{ label: t("taxes.es_solidarity"), value: money(sum((p) => p.solidarity)) }] : []),
                { label: t("taxes.es_wealth_tax"), value: money(w.tax), strong: true },
              ]}
            />
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t("taxes.es_average_help", { count: w.regions.length })}</p>
          )}
        </Panel>
      </div>
      <details className="rounded-md border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">{t("taxes.es_regions")}</summary>
        <table className="mt-2 w-full text-sm">
          <thead className="text-left text-gray-500 dark:text-gray-400">
            <tr className="border-b border-border">
              <th className="py-1.5 pr-2 font-normal">{t("taxes.region")}</th>
              <th className="px-1 py-1.5 text-right font-normal">{t("taxes.es_exempt")}</th>
              <th className="px-1 py-1.5 text-right font-normal">{t("taxes.es_rebate_pct")}</th>
              <th className="py-1.5 pl-1 text-right font-normal">{t("taxes.es_wealth_tax")}</th>
            </tr>
          </thead>
          <tbody>
            {sortedRegions.map((r) => (
              <tr key={r.region} className={`border-b border-border last:border-0 ${r.region === w.region ? "font-semibold" : ""}`}>
                <td className="py-1.5 pr-2">
                  {regionName(r.region)}
                  {r.approximate && <span className="ml-1 text-amber-600 dark:text-amber-400" title={t("taxes.approximate")}>≈</span>}
                </td>
                <td className="px-1 text-right font-mono tabular-nums">{money(r.exempt)}</td>
                <td className="px-1 text-right font-mono tabular-nums">{formatPercent(Number(r.rebate) * 100, lang, 0)}</td>
                <td className="pl-1 text-right font-mono tabular-nums">{money(r.tax)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <DebtsBox wealth={w.wealth} money={money} country="ES" />
      <WealthUsed wealth={w.wealth} money={money} country="ES" />
    </div>
  );
}

/** Each debt with a "mortgage on my home" check: it sets the liability's own type, which both countries read
 *  (NL leaves it out of box 3, ES nets it against the main home). */
function DebtsBox({ wealth, money, country }: { wealth: NlTax["wealth"]; money: (v: string | number) => string; country: TaxCountry }) {
  const { t } = useTranslation();
  const household = useActiveHousehold();
  const qc = useQueryClient();
  const { data: liabilities } = useLiabilities(household.householdId);
  const upsert = useUpsertLiability(household.householdId);
  if (wealth.debts.length === 0) return null;
  const toggle = (id: string, mortgage: boolean) => {
    const l = liabilities?.find((x) => x.id === id);
    if (!l) return;
    upsert.mutate(
      { ...l, type: mortgage ? "mortgage" : "other_debt" },
      { onSuccess: () => void qc.invalidateQueries({ queryKey: ["taxes", household.householdId] }) },
    );
  };
  return (
    <div className="rounded-md border border-border p-3">
      <p className="font-medium">{t("taxes.debts_title")}</p>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t(country === "NL" ? "taxes.debts_help_nl" : "taxes.debts_help_es")}</p>
      <div className="mt-2">
        {wealth.debts.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-1.5 text-sm last:border-0">
            <span>{d.name}</span>
            <span className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                <input
                  type="checkbox"
                  checked={d.type === "mortgage"}
                  disabled={!liabilities || upsert.isPending}
                  onChange={(e) => toggle(d.id, e.target.checked)}
                />
                {t("taxes.debts_mortgage")}
              </label>
              <span className="w-32 text-right font-mono tabular-nums">{money(d.balance)}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Per-lot toggle for crypto holdings so lots not reported to the tax office can be hidden from every
 *  tax calculation (wealth, actual return, realized gains, carried losses, fees) without affecting Net Worth. */
function CryptoLotsBox({ holdings }: { holdings: HoldingSummary[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const household = useActiveHousehold();
  const setTaxInclusion = useSetLotTaxInclusion(household.householdId);
  const [busyHoldingId, setBusyHoldingId] = useState<string | null>(null);

  const cryptoHoldings = useMemo(
    () => holdings.filter((h) => h.holding.assetClass === "crypto" && h.holding.lots.length > 0),
    [holdings],
  );
  if (cryptoHoldings.length === 0) return null;

  const totalLots = cryptoHoldings.reduce((acc, h) => acc + h.holding.lots.length, 0);
  const excludedLots = cryptoHoldings.reduce(
    (acc, h) => acc + h.holding.lots.filter((l) => !l.includeInTaxes).length,
    0,
  );
  const money = (v: string | number) => formatMoney(v, household.currency, lang);

  const toggleAllForHolding = async (holdingId: string, lots: Lot[], includeInTaxes: boolean) => {
    const toChange = lots.filter((l) => l.includeInTaxes !== includeInTaxes);
    if (toChange.length === 0) return;
    setBusyHoldingId(holdingId);
    try {
      await Promise.all(
        toChange.map((l) => setTaxInclusion.mutateAsync({ holdingId, lotId: l.id, includeInTaxes })),
      );
    } finally {
      setBusyHoldingId(null);
    }
  };

  return (
    <details className="rounded-md border border-border p-3">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-medium">
        <span>{t("taxes.crypto_lots_title")}</span>
        <Badge tone={excludedLots > 0 ? "amber" : "neutral"}>
          {excludedLots > 0
            ? t("taxes.crypto_lots_excluded_count", { excluded: excludedLots, total: totalLots })
            : t("taxes.crypto_lots_all_included")}
        </Badge>
      </summary>
      <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{t("taxes.crypto_lots_help")}</p>
      <div className="mt-3 space-y-3">
        {cryptoHoldings.map(({ holding }) => {
          const allIncluded = holding.lots.every((l) => l.includeInTaxes);
          const oversold = hasTaxOversell(holding.lots);
          const busy = busyHoldingId === holding.id || setTaxInclusion.isPending;
          const sortedLots = [...holding.lots].sort((a, b) => b.tradedOn.localeCompare(a.tradedOn));
          return (
            <div key={holding.id} className="rounded border border-border p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-medium">
                  <Ticker>{holding.symbol}</Ticker>
                  {holding.label && (
                    <span className="ml-1.5 font-normal text-gray-500 dark:text-gray-400">{holding.label}</span>
                  )}
                </div>
                <Button
                  variant="ghost"
                  className="px-2 py-0.5 text-xs"
                  disabled={busy}
                  onClick={() => void toggleAllForHolding(holding.id, holding.lots, !allIncluded)}
                >
                  {allIncluded ? t("taxes.crypto_lots_exclude_all") : t("taxes.crypto_lots_include_all")}
                </Button>
              </div>
              {oversold && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{t("taxes.crypto_lots_oversell")}</p>
              )}
              <div className="mt-1.5 divide-y divide-border">
                {sortedLots.map((lot) => (
                  <label
                    key={lot.id}
                    className={`flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs ${
                      lot.includeInTaxes ? "" : "text-gray-400 dark:text-gray-500"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={lot.includeInTaxes}
                        disabled={busy}
                        onChange={(e) =>
                          setTaxInclusion.mutate({
                            holdingId: holding.id,
                            lotId: lot.id,
                            includeInTaxes: e.target.checked,
                          })
                        }
                      />
                      <span
                        className={
                          lot.type === "BUY"
                            ? "rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-700 dark:bg-sky-900/40 dark:text-sky-300"
                            : "rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                        }
                      >
                        {t(`portfolio.lot_type.${lot.type}`)}
                      </span>
                      <span>
                        {formatDate(lot.tradedOn, lang)} · {formatQuantity(lot.quantity, lang)} ×{" "}
                        {formatPrice(lot.unitPrice, lot.currency, lang)}
                        {lot.note && ` · ${lot.note}`}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums">{money(lot.amountBase)}</span>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </details>
  );
}

/** True when replaying only tax-included lots hits a sale larger than the tax-included buys before it. */
function hasTaxOversell(lots: Lot[]): boolean {
  const included = lots
    .filter((l) => l.includeInTaxes)
    .sort((a, b) => a.tradedOn.localeCompare(b.tradedOn) || (a.type === b.type ? 0 : a.type === "BUY" ? -1 : 1));
  let qty = 0;
  for (const l of included) {
    qty += l.type === "BUY" ? Number(l.quantity) : -Number(l.quantity);
    if (qty < -1e-9) return true;
  }
  return false;
}

/** What the estimate read from the ledger, and which items each country leaves out. */
function WealthUsed({ wealth, money, country }: { wealth: NlTax["wealth"]; money: (v: string | number) => string; country: TaxCountry }) {
  const { t, i18n } = useTranslation();
  const excluded = (key: string) =>
    key === "excludedInvestments" ||
    (country === "NL" ? ["property", "mortgage", "vehicles", "pension"].includes(key) : key === "pension");
  const items = [
    ["cash", wealth.cash],
    ["investments", wealth.investments],
    ["excludedInvestments", wealth.excludedInvestments],
    ["lent", wealth.lent],
    ["property", wealth.property],
    ["vehicles", wealth.vehicles],
    ["otherAssets", wealth.otherAssets],
    ["pension", wealth.pension],
    ["mortgage", wealth.mortgage],
    ["otherDebts", wealth.otherDebts],
  ].filter(([, v]) => Number(v) !== 0);
  return (
    <details className="rounded-md border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {t("taxes.wealth_used", { date: formatDate(wealth.date, i18n.language) })}
      </summary>
      <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
        {items.map(([key, v]) => (
          <div key={key} className="flex justify-between border-b border-border py-1.5 text-sm last:border-0">
            <span className={excluded(key) ? "text-gray-400 line-through dark:text-gray-500" : ""}>{t(`taxes.wealth.${key}`)}</span>
            <span className="font-mono tabular-nums">{money(v)}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{t(country === "NL" ? "taxes.nl_excluded" : "taxes.es_excluded")}</p>
    </details>
  );
}
