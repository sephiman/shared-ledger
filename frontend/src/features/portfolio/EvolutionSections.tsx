import { Fragment, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useMonthlyReturns, type HoldingAssetClass, type HoldingSummary } from "@/api/portfolio";
import { formatCompactMoney, formatMoney, formatPercent } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { drawdowns, monthlyFlows } from "./performanceStats";
import { returnColor } from "./allocationCharts";

const DRAWDOWN_COLOR = "#ef4444";
const CLASS_COLORS: Record<HoldingAssetClass, string> = {
  etf: "#0ea5e9",
  crypto: "#f97316",
  stock: "#a855f7",
  fund: "#14b8a6",
};
const CLASSES: HoldingAssetClass[] = ["etf", "stock", "fund", "crypto"];

function SectionHeader({ title, description }: { title: string; description: string }) {
  return (
    <>
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{description}</p>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  const cls =
    tone == null || tone === 0
      ? "text-gray-900 dark:text-gray-100"
      : tone > 0
        ? "text-green-600 dark:text-green-400"
        : "text-red-600 dark:text-red-400";
  return (
    <div className="rounded-md border border-border p-2.5">
      <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`mt-1 text-base font-semibold tabular-nums ${cls}`}>{value}</p>
    </div>
  );
}

/** Underwater curve of the TWR line: how far below its previous high the portfolio sat on each day. */
export function DrawdownSection({
  data,
  xAxisProps,
  syncId,
  axisWidth,
}: {
  data: { date: string; twr: number }[];
  xAxisProps: Record<string, unknown>;
  syncId: string;
  axisWidth: number;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const stats = useMemo(() => drawdowns(data), [data]);
  const pct = (v: number) => formatPercent(v, lang, 1);
  return (
    <div className="border-t border-border pt-4">
      <SectionHeader title={t("portfolio.drawdown")} description={t("portfolio.drawdown_description")} />
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label={t("portfolio.drawdown_max")}
          value={`${pct(stats.max)}${stats.maxDate ? ` · ${formatDate(stats.maxDate, lang, "d MMM yy")}` : ""}`}
          tone={stats.max}
        />
        <Stat label={t("portfolio.drawdown_current")} value={pct(stats.current)} tone={stats.current} />
        <Stat
          label={stats.longestRecovered ? t("portfolio.drawdown_longest") : t("portfolio.drawdown_longest_open")}
          value={t("portfolio.drawdown_days", { count: stats.longestDays })}
        />
      </div>
      <div className="mt-3 h-40">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={stats.points} syncId={syncId} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis {...xAxisProps} />
            <YAxis width={axisWidth} tickFormatter={(v: number) => formatPercent(v, lang, 0)} tick={{ fontSize: 12 }} domain={["auto", 0]} />
            <Tooltip
              content={(props) => (
                <ChartTooltip
                  {...props}
                  label={typeof props.label === "string" ? formatDate(props.label, lang) : props.label}
                  formatValue={(v) => pct(Number(v))}
                />
              )}
            />
            <Area
              type="monotone"
              dataKey="drawdown"
              stroke={DRAWDOWN_COLOR}
              fill={DRAWDOWN_COLOR}
              fillOpacity={0.25}
              isAnimationActive={false}
              name={t("portfolio.drawdown")}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Net money put in per month (buys − sales), stacked by asset class, so contribution rhythm is visible. */
export function MonthlyFlowsSection({
  rows,
  from,
  to,
  currency,
  axisWidth,
}: {
  rows: HoldingSummary[];
  from: string;
  to: string;
  currency: string;
  axisWidth: number;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const flows = useMemo(() => monthlyFlows(rows, from, to), [rows, from, to]);
  const present = CLASSES.filter((c) => flows.some((f) => (f.byClass[c] ?? 0) !== 0));
  const chartData = flows.map((f) => ({ ...f, ...Object.fromEntries(present.map((c) => [c, f.byClass[c] ?? 0])) }));
  const totals = flows.reduce((acc, f) => ({ buys: acc.buys + f.buys, sells: acc.sells + f.sells }), { buys: 0, sells: 0 });
  const activeMonths = flows.filter((f) => f.buys > 0).length;
  const money = (v: number) => formatMoney(v, currency, lang);
  if (totals.buys === 0 && totals.sells === 0) return null;
  return (
    <div className="border-t border-border pt-4">
      <SectionHeader title={t("portfolio.monthly_flows")} description={t("portfolio.monthly_flows_description")} />
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("portfolio.trade_buys")} value={money(totals.buys)} />
        <Stat label={t("portfolio.trade_sells")} value={money(totals.sells)} />
        <Stat label={t("portfolio.monthly_flows_net")} value={money(totals.buys - totals.sells)} tone={totals.buys - totals.sells} />
        <Stat
          label={t("portfolio.monthly_flows_active")}
          value={t("portfolio.monthly_flows_active_value", { active: activeMonths, total: flows.length })}
        />
      </div>
      <div className="mt-3 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} stackOffset="sign" margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="month"
              tickFormatter={(m: string) => formatDate(`${m}-01`, lang, "MMM yy")}
              tick={{ fontSize: 12 }}
              tickMargin={8}
              minTickGap={24}
            />
            <YAxis width={axisWidth} tickFormatter={(v: number) => formatCompactMoney(v, currency, lang)} tick={{ fontSize: 12 }} />
            <ReferenceLine y={0} stroke="#9ca3af" />
            <Tooltip
              cursor={{ fillOpacity: 0.08 }}
              content={({ active, payload, label }) => {
                const f = payload?.[0]?.payload as (typeof flows)[number] | undefined;
                if (!active || !f) return null;
                return (
                  <div className="rounded-md border border-border-strong bg-overlay p-2 text-xs text-gray-900 shadow-sm dark:text-gray-100">
                    <p className="mb-1 font-medium">{formatDate(`${String(label)}-01`, lang, "MMMM yyyy")}</p>
                    {present.map((c) => (
                      <p key={c} className="tabular-nums">
                        <span style={{ color: CLASS_COLORS[c] }} className="mr-1">●</span>
                        <span className="text-gray-600 dark:text-gray-400">{t(`portfolio.class.${c}`)}: </span>
                        {money(f.byClass[c] ?? 0)}
                      </p>
                    ))}
                    <p className="mt-1 border-t border-border pt-1 tabular-nums text-gray-600 dark:text-gray-300">
                      {t("portfolio.trade_buys")} {money(f.buys)} · {t("portfolio.trade_sells")} {money(f.sells)}
                    </p>
                  </div>
                );
              }}
            />
            <Legend />
            {present.map((c) => (
              <Bar key={c} dataKey={c} stackId="flow" fill={CLASS_COLORS[c]} name={t(`portfolio.class.${c}`)} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** Calendar of monthly TWR over the whole history (the range filter does not apply), with each year's total. */
export function MonthlyReturnsSection({
  householdId,
  assetClass,
  holdingId,
}: {
  householdId: string;
  assetClass?: HoldingAssetClass;
  holdingId?: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { data } = useMonthlyReturns(householdId, { assetClass, holdingId });
  const grid = useMemo(() => {
    const byYear = new Map<number, Map<number, number | null>>();
    for (const m of data?.months ?? []) {
      if (!byYear.has(m.year)) byYear.set(m.year, new Map());
      byYear.get(m.year)!.set(m.month, m.returnPct == null ? null : Number(m.returnPct) * 100);
    }
    const yearTotal = new Map((data?.years ?? []).map((y) => [y.year, y.returnPct == null ? null : Number(y.returnPct) * 100]));
    return [...byYear.keys()].sort((a, b) => b - a).map((year) => ({ year, months: byYear.get(year)!, total: yearTotal.get(year) ?? null }));
  }, [data]);
  if (grid.length === 0) return null;
  const cell = (v: number | null | undefined, bold = false) => {
    if (v == null) return <td className="px-1 py-1.5 text-center text-gray-400 dark:text-gray-600">·</td>;
    return (
      <td
        className={`px-1 py-1.5 text-center tabular-nums text-white ${bold ? "font-semibold" : ""}`}
        style={{ backgroundColor: returnColor(v, 10) }}
      >
        {`${v > 0 ? "+" : ""}${formatPercent(v, lang, 1)}`}
      </td>
    );
  };
  return (
    <div className="border-t border-border pt-4">
      <SectionHeader title={t("portfolio.monthly_returns")} description={t("portfolio.monthly_returns_description")} />
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0.5 text-xs">
          <thead className="text-gray-500 dark:text-gray-400">
            <tr>
              <th className="px-1 py-1 text-left font-normal" />
              {MONTHS.map((m) => (
                <th key={m} className="px-1 py-1 font-normal capitalize">
                  {formatDate(`2026-${String(m).padStart(2, "0")}-01`, lang, "MMM")}
                </th>
              ))}
              <th className="px-1 py-1 font-medium">{t("portfolio.monthly_returns_year")}</th>
            </tr>
          </thead>
          <tbody>
            {grid.map((row) => (
              <tr key={row.year}>
                <th className="px-1 py-1 text-left font-medium text-gray-700 dark:text-gray-300">{row.year}</th>
                {MONTHS.map((m) => (
                  <Fragment key={m}>{cell(row.months.get(m))}</Fragment>
                ))}
                {cell(row.total, true)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
