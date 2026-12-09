import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useActiveHousehold } from "@/auth/AuthContext";
import {
  useBenchmarks,
  useBenchmarkSeries,
  usePortfolioEvolution,
  usePortfolioSummary,
  useBenchmarkWhatIf,
  type HoldingAssetClass,
} from "@/api/portfolio";
import { Card, CardBody, CardHeader, Label, Select, Toggle } from "@/components/ui/primitives";
import { RangeSelector } from "@/components/ui/RangeSelector";
import { resolveRange } from "@/lib/range";
import { useRangeState } from "@/lib/useRangeState";
import { restoreBoolean, restoreOneOf, restoreString, restoreStringArray, usePersistedState } from "@/lib/usePersistedState";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
  type LegendPayload,
} from "recharts";
import { formatCompactMoney, formatMoney, formatPercent, formatPrice, formatQuantity } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { parseISO } from "date-fns";
import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { benchmarkColors, benchmarkColumnsByDate } from "./benchmarkOverlay";
import { averagePrice, bucketTrades, monthTicks, sideAmount, tradesInRange, type TradeMarker } from "./tradeMarkers";
import { BUY_COLOR, SELL_COLOR, TradesTooltip, tradeDot } from "./TradesTooltip";
import { Ticker } from "@/components/ui/Ticker";
import { DrawdownSection, MonthlyFlowsSection, MonthlyReturnsSection } from "./EvolutionSections";

const VALUE_COLOR = "#0ea5e9";
const INVESTED_COLOR = "#6b7280";
const REALIZED_COLOR = "#22c55e";
const UNREALIZED_COLOR = "#a855f7";
const TWR_COLOR = "#d946ef";
const ZERO_LINE_COLOR = "#9ca3af";
const PRICE_COLOR = "#0ea5e9";
const AVG_COST_COLOR = "#f59e0b";

// Both stacked panels share one synced cursor and align their plot areas by using the
// same left axis width, so their X axes line up under a single tick/format policy.
const SYNC_ID = "portfolio-evolution";
const AXIS_WIDTH = 56;

const NO_TRADES = new Map<string, never[]>();

const ASSET_CLASSES: HoldingAssetClass[] = ["crypto", "etf", "stock", "fund"];

function toneClass(v: number): string {
  if (v > 0) return "text-green-600 dark:text-green-400";
  if (v < 0) return "text-red-600 dark:text-red-400";
  return "text-gray-500 dark:text-gray-400";
}

function StatCard({
  label,
  color,
  endText,
  startLabel,
  startText,
  deltaText,
  deltaTone,
}: {
  label: string;
  color: string;
  endText: string;
  startLabel: string;
  startText: string;
  deltaText: string;
  deltaTone: number;
}) {
  return (
    <div className="rounded-md border border-border p-2.5">
      <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        <span className="truncate">{label}</span>
      </div>
      <p className="mt-1 text-base font-semibold tabular-nums text-gray-900 dark:text-gray-100">{endText}</p>
      <p className={`mt-0.5 text-xs font-medium tabular-nums ${toneClass(deltaTone)}`}>{deltaText}</p>
      <p className="mt-0.5 text-xs tabular-nums text-gray-400 dark:text-gray-500">
        {startLabel}: {startText}
      </p>
    </div>
  );
}

export function PortfolioEvolutionTab() {
  const { t, i18n } = useTranslation();
  const household = useActiveHousehold();
  const { data: summary } = usePortfolioSummary(household.householdId);

  const [assetClass, setAssetClass] = usePersistedState<HoldingAssetClass | "">(
    "portfolio.evolution.assetClass",
    "",
    restoreOneOf(["", ...ASSET_CLASSES]),
  );
  const [storedHoldingId, setHoldingId] = usePersistedState("portfolio.evolution.holdingId", "", restoreString);
  const [range, setRange] = useRangeState("portfolio.evolution", "1y");
  // Off by default: the chart is identical to today until the user opts a benchmark in.
  const [selectedBenchmarks, setSelectedBenchmarks] = usePersistedState<string[]>(
    "portfolio.evolution.benchmarks",
    [],
    restoreStringArray,
  );
  const [showTrades, setShowTrades] = usePersistedState("portfolio.evolution.showTrades", true, restoreBoolean, "local");
  // Benchmark whose "same flows" value line overlays the value chart; "" = none.
  const [whatIfKey, setWhatIfKey] = usePersistedState("portfolio.evolution.whatIf", "", restoreString);

  const holdingOptions = useMemo(
    () =>
      (summary?.holdings ?? [])
        .map((row) => row.holding)
        .filter((h) => !assetClass || h.assetClass === assetClass),
    [summary, assetClass],
  );
  // A remembered holding that was deleted, or no longer matches the class, reads as "all".
  const holdingId = !summary || holdingOptions.some((h) => h.id === storedHoldingId) ? storedHoldingId : "";

  const filters = useMemo(() => {
    const { from, to } = resolveRange(range);
    return {
      from,
      to,
      assetClass: assetClass || undefined,
      holdingId: holdingId || undefined,
    };
  }, [range, assetClass, holdingId]);

  const { data: evolution } = usePortfolioEvolution(household.householdId, filters);

  const data = useMemo(
    () =>
      (evolution?.points ?? []).map((p) => ({
        date: p.date,
        value: Number(p.value),
        invested: Number(p.invested),
        realized: Number(p.realizedPnl),
        unrealized: Number(p.unrealizedPnl),
        // Fraction over the wire -> percentage points for the axis and tooltip.
        twr: Number(p.twrPct) * 100,
        price: p.unitPrice == null ? null : Number(p.unitPrice),
        avgCost: p.avgCost == null ? null : Number(p.avgCost),
      })),
    [evolution],
  );

  // Trades of the holdings in scope, grouped onto the chart's sample dates (same filter as the backend).
  const scopeRows = useMemo(
    () =>
      (summary?.holdings ?? []).filter(
        (r) =>
          r.holding.active &&
          (!assetClass || r.holding.assetClass === assetClass) &&
          (!holdingId || r.holding.id === holdingId),
      ),
    [summary, assetClass, holdingId],
  );
  const trades = useMemo(() => bucketTrades(scopeRows, data.map((d) => d.date)), [scopeRows, data]);

  // Purchase map: every buy of the period, plotted at how far today's price is from what was paid.
  const purchases = useMemo(() => {
    if (data.length === 0) return [];
    return tradesInRange(scopeRows, data[0].date, data[data.length - 1].date)
      .filter((tr) => tr.type === "BUY" && tr.returnPct != null)
      .map((tr) => ({ ...tr, t: parseISO(tr.tradedOn).getTime(), y: tr.returnPct as number }));
  }, [scopeRows, data]);

  // Marker columns ride on the rows: value chart at the portfolio value, price chart at the traded price.
  const markedData = useMemo(
    () =>
      data.map((d) => {
        const day = trades.get(d.date);
        if (!day) return d;
        const buyAmt = sideAmount(day, "BUY");
        const sellAmt = sideAmount(day, "SELL");
        return {
          ...d,
          mk_buy: buyAmt > 0 ? d.value : null,
          mk_sell: sellAmt > 0 ? d.value : null,
          mk_buyPrice: averagePrice(day, "BUY"),
          mk_sellPrice: averagePrice(day, "SELL"),
          buyAmt: buyAmt > 0 ? buyAmt : null,
          sellAmt: sellAmt > 0 ? sellAmt : null,
        };
      }),
    [data, trades],
  );
  const maxTradeAmount = useMemo(() => {
    let max = 0;
    for (const day of trades.values()) max = Math.max(max, sideAmount(day, "BUY"), sideAmount(day, "SELL"));
    return max;
  }, [trades]);
  const hasPriceSeries = !!holdingId && data.some((d) => d.price != null);

  const { data: whatIf } = useBenchmarkWhatIf(household.householdId, filters, whatIfKey || null);
  const valueChartData = useMemo(() => {
    if (!whatIfKey || !whatIf || whatIf.key !== whatIfKey) return markedData;
    const byDate = new Map(whatIf.points.map((p) => [p.date, p.value == null ? null : Number(p.value)]));
    return markedData.map((d) => ({ ...d, whatIf: byDate.get(d.date) ?? null }));
  }, [markedData, whatIf, whatIfKey]);
  // Last date where both lines have a value: the "you would have" sentence compares like with like.
  const whatIfEnd = useMemo(() => {
    for (let i = valueChartData.length - 1; i >= 0; i--) {
      const row = valueChartData[i] as { value: number; whatIf?: number | null };
      if (row.whatIf != null) return { value: row.value, whatIf: row.whatIf };
    }
    return null;
  }, [valueChartData]);

  const { data: benchmarks } = useBenchmarks(household.householdId);
  // Only hit the endpoint once the user opts in and there is a TWR curve to overlay onto.
  const { data: benchmarkSeries } = useBenchmarkSeries(
    household.householdId,
    filters,
    selectedBenchmarks,
    data.length > 0,
  );

  // Colour per benchmark, keyed by the registry order so a new benchmark is stable and
  // needs no code change here. A benchmark's label falls back to its key if untranslated.
  const benchmarkColor = useMemo(() => benchmarkColors((benchmarks ?? []).map((b) => b.key)), [benchmarks]);
  const benchmarkName = (key: string) => t(`portfolio.benchmark.${key}`, { defaultValue: key });

  const toggleBenchmark = (key: string) =>
    setSelectedBenchmarks((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );

  // Benchmark TWR points share the ROI curve's sample dates, so they merge onto the same rows.
  const benchByDate = useMemo(
    () => benchmarkColumnsByDate(benchmarkSeries?.series, selectedBenchmarks),
    [benchmarkSeries, selectedBenchmarks],
  );

  const roiData = useMemo(
    () => data.map((d) => ({ ...d, ...(benchByDate.get(d.date) ?? {}) })),
    [data, benchByDate],
  );

  const partialBenchmarks = useMemo(
    () =>
      (benchmarkSeries?.series ?? []).filter(
        (s) => selectedBenchmarks.includes(s.key) && s.partial && s.availableFrom,
      ),
    [benchmarkSeries, selectedBenchmarks],
  );

  // Re-anchor the summary to the selected range: first/last points are its bounds.
  const summaryRows = useMemo(() => {
    if (data.length === 0) return null;
    const first = data[0];
    const last = data[data.length - 1];
    const build = (start: number, end: number) => {
      const deltaAbs = end - start;
      // A % change is only meaningful from a positive base: from −6.8k to −61k is not "−793 %".
      const deltaPct = start > 0 ? (deltaAbs / start) * 100 : null;
      return { start, end, deltaAbs, deltaPct };
    };
    return {
      value: build(first.value, last.value),
      invested: build(first.invested, last.invested),
      realized: build(first.realized, last.realized),
      unrealized: build(first.unrealized, last.unrealized),
      twr: build(first.twr, last.twr),
    };
  }, [data]);

  // Adapt tick format to the span: short ranges show day/month, long ranges month/year.
  // `interval="preserveStartEnd"` + `minTickGap` let the chart drop labels to fit the width.
  const spanDays = useMemo(() => {
    if (data.length < 2) return 0;
    const first = new Date(data[0].date).getTime();
    const last = new Date(data[data.length - 1].date).getTime();
    return Math.round((last - first) / 86_400_000);
  }, [data]);
  const xPattern = spanDays > 92 ? "MMM yy" : "d MMM";
  const formatXTick = (value: string) => formatDate(value, i18n.language, xPattern);
  const xTicks = useMemo(() => (spanDays > 92 ? monthTicks(data.map((d) => d.date)) : undefined), [data, spanDays]);

  const formatEuroTick = (value: number) => formatCompactMoney(value, household.currency, i18n.language);
  const formatPctTick = (value: number) => formatPercent(value, i18n.language, 0);

  const money = (v: number) => formatMoney(v, household.currency, i18n.language);
  const signedMoney = (v: number) => `${v >= 0 ? "+" : ""}${money(v)}`;
  const signedPct = (v: number, digits = 1) => `${v >= 0 ? "+" : ""}${formatPercent(v, i18n.language, digits)}`;
  const moneyDelta = (deltaAbs: number, deltaPct: number | null) =>
    deltaPct === null ? signedMoney(deltaAbs) : `${signedMoney(deltaAbs)} · ${signedPct(deltaPct)}`;

  const valueCards = summaryRows
    ? [
        { label: t("portfolio.current_value"), color: VALUE_COLOR, row: summaryRows.value },
        { label: t("portfolio.invested"), color: INVESTED_COLOR, row: summaryRows.invested },
        { label: t("portfolio.realized_pnl"), color: REALIZED_COLOR, row: summaryRows.realized },
        { label: t("portfolio.unrealized_pnl"), color: UNREALIZED_COLOR, row: summaryRows.unrealized },
      ]
    : [];

  // Sub-unit coins need more than the compact € format: 0.04 must not read as "0€".
  const formatPriceTick = (value: number) =>
    Math.abs(value) >= 1000 ? formatEuroTick(value) : formatPrice(value, household.currency, i18n.language);

  // Invisible lines whose only output is the buy/sell triangles; the legend still names them.
  const markerLines = (buyKey: string, sellKey: string) => [
    <Line
      key={buyKey}
      dataKey={buyKey}
      stroke={BUY_COLOR}
      strokeWidth={0}
      legendType="triangle"
      isAnimationActive={false}
      activeDot={false}
      dot={tradeDot("BUY", "buyAmt", maxTradeAmount)}
      name={t("portfolio.trade_buys")}
    />,
    <Line
      key={sellKey}
      dataKey={sellKey}
      stroke={SELL_COLOR}
      strokeWidth={0}
      legendType="triangle"
      isAnimationActive={false}
      activeDot={false}
      dot={tradeDot("SELL", "sellAmt", maxTradeAmount)}
      name={t("portfolio.trade_sells")}
    />,
  ];

  // Recharts has no down-triangle legend icon, so sales would show as ▲; draw the legend ourselves.
  const renderLegend = ({ payload }: { payload?: ReadonlyArray<LegendPayload> }) => (
    <ul className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
      {(payload ?? []).map((entry) => {
        const key = String(entry.dataKey ?? entry.value);
        const icon = key.startsWith("mk_buy") ? "▲" : key.startsWith("mk_sell") ? "▼" : "━";
        return (
          <li key={key} style={{ color: entry.color }} className="inline-flex items-center gap-1">
            <span aria-hidden>{icon}</span>
            {entry.value}
          </li>
        );
      })}
    </ul>
  );

  const xAxisProps = {
    dataKey: "date",
    tickFormatter: formatXTick,
    interval: "preserveStartEnd" as const,
    ticks: xTicks,
    minTickGap: 40,
    tickMargin: 8,
    tick: { fontSize: 12 },
  };

  return (
    <Card>
      <CardHeader>
        <p className="font-medium">{t("portfolio.evolution")}</p>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("portfolio.evolution_description")}</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="w-36">
            <Label>{t("portfolio.asset_class")}</Label>
            <Select
              value={assetClass}
              onChange={(e) => {
                setAssetClass(e.target.value as HoldingAssetClass | "");
                setHoldingId("");
              }}
            >
              <option value="">{t("common.all")}</option>
              {ASSET_CLASSES.map((c) => (
                <option key={c} value={c}>{t(`portfolio.class.${c}`)}</option>
              ))}
            </Select>
          </div>
          <div className="w-44">
            <Label>{t("portfolio.holdings")}</Label>
            <Select value={holdingId} onChange={(e) => setHoldingId(e.target.value)}>
              <option value="">{t("common.all")}</option>
              {holdingOptions.map((h) => (
                <option key={h.id} value={h.id} className="notranslate" translate="no">
                  {h.symbol}{h.label ? ` — ${h.label}` : ""}
                </option>
              ))}
            </Select>
          </div>
          <RangeSelector value={range} onChange={setRange} />
          <div className="pb-2">
            <Toggle label={t("portfolio.show_trades")} checked={showTrades} onChange={setShowTrades} />
          </div>
        </div>
      </CardHeader>
      <CardBody className="space-y-5">
        {data.length === 0 || !summaryRows ? (
          <p className="text-gray-500 dark:text-gray-400">{t("common.empty")}</p>
        ) : (
          <>
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {t("portfolio.period_summary")}
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {valueCards.map((c) => (
                  <StatCard
                    key={c.label}
                    label={c.label}
                    color={c.color}
                    endText={money(c.row.end)}
                    startLabel={t("portfolio.start")}
                    startText={money(c.row.start)}
                    deltaText={moneyDelta(c.row.deltaAbs, c.row.deltaPct)}
                    deltaTone={c.row.deltaAbs}
                  />
                ))}
              </div>
            </div>

            {benchmarks && benchmarks.some((b) => b.hasData) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <label htmlFor="what-if" className="text-gray-600 dark:text-gray-300">{t("portfolio.what_if_label")}</label>
                <Select id="what-if" className="w-auto" value={whatIfKey} onChange={(e) => setWhatIfKey(e.target.value)}>
                  <option value="">{t("portfolio.what_if_none")}</option>
                  {benchmarks.filter((b) => b.hasData).map((b) => (
                    <option key={b.key} value={b.key}>{benchmarkName(b.key)}</option>
                  ))}
                </Select>
                {whatIfKey && whatIfEnd && (
                  <span className="text-gray-600 dark:text-gray-300">
                    {t("portfolio.what_if_result", { name: benchmarkName(whatIfKey), value: money(whatIfEnd.whatIf) })}{" "}
                    <span className={whatIfEnd.value - whatIfEnd.whatIf >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                      ({t("portfolio.what_if_diff", { diff: signedMoney(whatIfEnd.value - whatIfEnd.whatIf) })})
                    </span>
                  </span>
                )}
                {whatIfKey && whatIf?.partial && (
                  <span className="text-xs text-amber-600 dark:text-amber-400">{t("portfolio.what_if_partial")}</span>
                )}
              </div>
            )}

            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={valueChartData} syncId={SYNC_ID} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis {...xAxisProps} />
                  <YAxis width={AXIS_WIDTH} tickFormatter={formatEuroTick} tick={{ fontSize: 12 }} />
                  <Tooltip
                    content={(props) => (
                      <TradesTooltip
                        {...props}
                        formatValue={(v) => money(Number(v))}
                        trades={showTrades ? trades : NO_TRADES}
                        currency={household.currency}
                        showSymbol={!holdingId}
                      />
                    )}
                  />
                  <Legend content={renderLegend} />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke={VALUE_COLOR}
                    fill={VALUE_COLOR}
                    fillOpacity={0.25}
                    name={t("portfolio.current_value")}
                  />
                  <Line
                    type="monotone"
                    dataKey="invested"
                    stroke={INVESTED_COLOR}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    name={t("portfolio.invested")}
                  />
                  <Line
                    type="monotone"
                    dataKey="unrealized"
                    stroke={UNREALIZED_COLOR}
                    strokeWidth={1.5}
                    dot={false}
                    name={t("portfolio.unrealized_pnl")}
                  />
                  <Line
                    type="monotone"
                    dataKey="realized"
                    stroke={REALIZED_COLOR}
                    strokeWidth={1.5}
                    dot={false}
                    name={t("portfolio.realized_pnl")}
                  />
                  {whatIfKey && (
                    <Line
                      type="monotone"
                      dataKey="whatIf"
                      stroke={benchmarkColor[whatIfKey] ?? ZERO_LINE_COLOR}
                      strokeWidth={1.5}
                      strokeDasharray="6 3"
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                      name={t("portfolio.what_if_line", { name: benchmarkName(whatIfKey) })}
                    />
                  )}
                  {showTrades && markerLines("mk_buy", "mk_sell")}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {hasPriceSeries && (
              <div className="border-t border-border pt-4">
                <p className="font-medium">{t("portfolio.price_and_trades")}</p>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("portfolio.price_and_trades_description")}
                </p>
                <div className="mt-3 h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={markedData} syncId={SYNC_ID} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis {...xAxisProps} />
                      <YAxis
                        width={AXIS_WIDTH}
                        tickFormatter={formatPriceTick}
                        tick={{ fontSize: 12 }}
                        domain={["auto", "auto"]}
                      />
                      <Tooltip
                        content={(props) => (
                          <TradesTooltip
                            {...props}
                            formatValue={(v) => formatPrice(Number(v), household.currency, i18n.language)}
                            trades={showTrades ? trades : NO_TRADES}
                            currency={household.currency}
                            showSymbol={false}
                          />
                        )}
                      />
                      <Legend content={renderLegend} />
                      <Line
                        type="monotone"
                        dataKey="price"
                        stroke={PRICE_COLOR}
                        strokeWidth={1.5}
                        dot={false}
                        name={t("portfolio.unit_price")}
                      />
                      <Line
                        type="stepAfter"
                        dataKey="avgCost"
                        stroke={AVG_COST_COLOR}
                        strokeWidth={1.5}
                        strokeDasharray="5 3"
                        dot={false}
                        connectNulls={false}
                        name={t("portfolio.avg_cost")}
                      />
                      {showTrades && markerLines("mk_buyPrice", "mk_sellPrice")}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {purchases.length > 0 && (
              <div className="border-t border-border pt-4">
                <p className="font-medium">{t("portfolio.purchase_map")}</p>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("portfolio.purchase_map_description")}
                </p>
                <div className="mt-3 h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis
                        type="number"
                        dataKey="t"
                        domain={[parseISO(data[0].date).getTime(), parseISO(data[data.length - 1].date).getTime()]}
                        ticks={xTicks?.map((d) => parseISO(d).getTime())}
                        tickFormatter={(v: number) => formatDate(new Date(v), i18n.language, xPattern)}
                        tickMargin={8}
                        tick={{ fontSize: 12 }}
                      />
                      <YAxis
                        type="number"
                        dataKey="y"
                        width={AXIS_WIDTH}
                        tickFormatter={formatPctTick}
                        tick={{ fontSize: 12 }}
                      />
                      <ZAxis type="number" dataKey="amountBase" range={[30, 400]} />
                      <ReferenceLine y={0} stroke={ZERO_LINE_COLOR} strokeWidth={1} />
                      <Tooltip
                        cursor={{ strokeDasharray: "3 3" }}
                        content={({ active, payload }) => {
                          const p = payload?.[0]?.payload as (TradeMarker & { y: number }) | undefined;
                          if (!active || !p) return null;
                          return (
                            <div className="rounded-md border border-border-strong bg-overlay p-2 text-xs text-gray-900 shadow-sm dark:text-gray-100">
                              <p className="mb-1 font-medium">
                                <Ticker>{p.symbol}</Ticker> ·{" "}
                                {formatDate(p.tradedOn, i18n.language)}
                              </p>
                              <p className="tabular-nums text-gray-600 dark:text-gray-300">
                                {formatQuantity(p.quantity, i18n.language)} ×{" "}
                                {formatPrice(p.priceBase, household.currency, i18n.language)} = {money(p.amountBase)}
                              </p>
                              <p className="tabular-nums">
                                <span className="text-gray-500 dark:text-gray-400">{t("portfolio.trade_since")}: </span>
                                <span className={p.y >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                                  {signedPct(p.y)}
                                  {p.changeBase != null && ` (${signedMoney(p.changeBase)})`}
                                </span>
                              </p>
                              {p.currentPrice != null && (
                                <p className="tabular-nums">
                                  <span className="text-gray-500 dark:text-gray-400">{t("portfolio.trade_price_now")}: </span>
                                  {formatPrice(p.currentPrice, household.currency, i18n.language, p.priceBase)}
                                </p>
                              )}
                            </div>
                          );
                        }}
                      />
                      <Scatter
                        data={purchases}
                        isAnimationActive={false}
                        name={t("portfolio.trade_buys")}
                        // A circle whose area is the ZAxis size, as the default symbol draws it, coloured by sign.
                        shape={(props: { cx?: number; cy?: number; size?: number; payload?: { y: number } }) => (
                          <circle
                            cx={props.cx}
                            cy={props.cy}
                            r={Math.sqrt((props.size ?? 64) / Math.PI)}
                            fill={(props.payload?.y ?? 0) >= 0 ? BUY_COLOR : SELL_COLOR}
                            fillOpacity={0.75}
                            stroke="#0f172a"
                          />
                        )}
                      />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <MonthlyFlowsSection
              rows={scopeRows}
              from={data[0].date}
              to={data[data.length - 1].date}
              currency={household.currency}
              axisWidth={AXIS_WIDTH}
            />

            <div className="border-t border-border pt-4">
              <p className="font-medium">{t("portfolio.roi_twr")} %</p>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("portfolio.roi_twr_description")}</p>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard
                  label={t("portfolio.twr")}
                  color={TWR_COLOR}
                  endText={formatPercent(summaryRows.twr.end, i18n.language, 1)}
                  startLabel={t("portfolio.start")}
                  startText={formatPercent(summaryRows.twr.start, i18n.language, 1)}
                  deltaText={signedPct(summaryRows.twr.deltaAbs)}
                  deltaTone={summaryRows.twr.deltaAbs}
                />
              </div>

              {benchmarks && benchmarks.length > 0 && (
                <div className="mt-3">
                  <Label>{t("portfolio.benchmarks_label")}</Label>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {benchmarks.map((b) => {
                      const active = selectedBenchmarks.includes(b.key);
                      return (
                        <button
                          key={b.key}
                          type="button"
                          disabled={!b.hasData}
                          onClick={() => toggleBenchmark(b.key)}
                          title={b.hasData ? undefined : t("portfolio.benchmark_no_data")}
                          className={[
                            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
                            !b.hasData
                              ? "cursor-not-allowed border-border bg-gray-50 text-gray-400 dark:bg-chip dark:text-gray-500"
                              : active
                                ? "border-primary bg-sky-50 text-primary dark:bg-sky-900/40 dark:text-sky-300"
                                : "border-border-strong bg-raised text-gray-700 hover:bg-raised-hover dark:text-gray-200",
                          ].join(" ")}
                        >
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: benchmarkColor[b.key] }}
                          />
                          {benchmarkName(b.key)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
                    {t("portfolio.benchmark_eur_note")}
                  </p>
                </div>
              )}

              <div className={selectedBenchmarks.length > 0 ? "mt-3 h-56" : "mt-3 h-44"}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={roiData} syncId={SYNC_ID} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis {...xAxisProps} />
                    <YAxis width={AXIS_WIDTH} tickFormatter={formatPctTick} tick={{ fontSize: 12 }} />
                    <ReferenceLine y={0} stroke={ZERO_LINE_COLOR} strokeWidth={1} />
                    <Tooltip
                      content={(props) => (
                        <ChartTooltip {...props} formatValue={(v) => formatPercent(Number(v), i18n.language, 2)} />
                      )}
                    />
                    {selectedBenchmarks.length > 0 && <Legend />}
                    <Line
                      type="monotone"
                      dataKey="twr"
                      stroke={TWR_COLOR}
                      strokeWidth={2}
                      dot={false}
                      name={t("portfolio.twr")}
                    />
                    {selectedBenchmarks.map((key) => (
                      <Line
                        key={key}
                        type="monotone"
                        dataKey={`bench_${key}`}
                        stroke={benchmarkColor[key] ?? ZERO_LINE_COLOR}
                        strokeWidth={1.5}
                        strokeDasharray="5 3"
                        dot={false}
                        connectNulls={false}
                        name={benchmarkName(key)}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {partialBenchmarks.length > 0 && (
                <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                  {t("portfolio.benchmark_partial_note")}
                </p>
              )}
            </div>
            <DrawdownSection data={data} xAxisProps={xAxisProps} syncId={SYNC_ID} axisWidth={AXIS_WIDTH} />

            <MonthlyReturnsSection
              householdId={household.householdId}
              assetClass={assetClass || undefined}
              holdingId={holdingId || undefined}
            />
          </>
        )}
      </CardBody>
    </Card>
  );
}
