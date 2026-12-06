import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useActiveHousehold } from "@/auth/AuthContext";
import { usePortfolioSummary } from "@/api/portfolio";
import type { HoldingAssetClass } from "@/api/portfolio";
import { Card, CardBody, CardHeader } from "@/components/ui/primitives";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompactMoney, formatMoney, formatPercent } from "@/lib/money";
import { AllocationTab as SnapshotAllocationPanel } from "@/features/networth/AllocationTab";
import { allocationBars, pnlContributions, returnColor, type AllocationBar } from "./allocationCharts";

const BAR_COLOR = "#0ea5e9";
const REALIZED_COLOR = "#22c55e";
const UNREALIZED_COLOR = "#a855f7";
const ZERO_LINE_COLOR = "#9ca3af";
const ROW_HEIGHT = 30;

// A type alias, not an interface: Treemap's data type needs an implicit index signature.
type TreemapLeaf = {
  name: string;
  size: number;
  share: number;
  unrealized: number | null;
  unrealizedPct: number | null;
  color: string;
};

function TooltipBox({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-border-strong bg-overlay p-2 text-xs text-gray-900 shadow-sm dark:text-gray-100">
      {children}
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-gray-600 dark:text-gray-400">{children}</span>;
}

export function PortfolioAllocationTab() {
  const { t, i18n } = useTranslation();
  const household = useActiveHousehold();
  const { data: summary } = usePortfolioSummary(household.householdId);
  const lang = i18n.language;

  const money = (v: number) => formatMoney(v, household.currency, lang);
  const signedMoney = (v: number) => `${v >= 0 ? "+" : ""}${money(v)}`;
  const pct = (v: number, digits = 1) => formatPercent(v, lang, digits);
  const signedPct = (v: number) => `${v >= 0 ? "+" : ""}${pct(v)}`;
  const tone = (v: number) => (v >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400");

  const priced = useMemo(
    () => (summary?.holdings ?? []).filter((h) => h.currentValue != null && Number(h.currentValue) > 0),
    [summary],
  );

  const treemap = useMemo<TreemapLeaf[]>(() => {
    const total = priced.reduce((acc, h) => acc + Number(h.currentValue), 0);
    return priced
      .map((h) => {
        const unrealizedPct = h.unrealizedPnlPct == null ? null : Number(h.unrealizedPnlPct) * 100;
        return {
          name: h.holding.symbol,
          size: Number(h.currentValue),
          share: total > 0 ? (Number(h.currentValue) / total) * 100 : 0,
          unrealized: h.unrealizedPnl == null ? null : Number(h.unrealizedPnl),
          unrealizedPct,
          color: returnColor(unrealizedPct),
        };
      })
      .sort((a, b) => b.size - a.size);
  }, [priced]);

  const bars = useMemo(() => {
    const others = t("portfolio.allocation_others");
    const bySymbol = (classes: HoldingAssetClass[]) =>
      allocationBars(
        priced
          .filter((h) => classes.includes(h.holding.assetClass))
          .map((h) => ({ name: h.holding.symbol, value: Number(h.currentValue) })),
        others,
      );
    return {
      byClass: allocationBars(
        Object.entries(summary?.byClass ?? {}).map(([code, v]) => ({ name: t(`asset.${code}`, code), value: Number(v) })),
        others,
      ),
      crypto: bySymbol(["crypto"]),
      equity: bySymbol(["etf", "stock"]),
    };
  }, [priced, summary, t]);

  const contributions = useMemo(() => pnlContributions(summary?.holdings ?? []), [summary]);

  const compactTick = (v: number) => formatCompactMoney(v, household.currency, lang);

  const card = (title: string, body: ReactNode, opts: { description?: string; wide?: boolean } = {}) => (
    <Card className={opts.wide ? "lg:col-span-2" : undefined}>
      <CardHeader>
        <p className="font-medium">{title}</p>
        {opts.description && <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{opts.description}</p>}
      </CardHeader>
      <CardBody>{body}</CardBody>
    </Card>
  );

  const empty = <p className="text-gray-500 dark:text-gray-400">{t("common.empty")}</p>;

  const barsChart = (data: AllocationBar[]) =>
    data.length === 0 ? (
      empty
    ) : (
      <div style={{ height: data.length * ROW_HEIGHT + 16 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 150, left: 0, bottom: 0 }}>
            <XAxis type="number" hide domain={[0, "dataMax"]} />
            <YAxis type="category" dataKey="name" width={72} tick={<SymbolTick />} interval={0} />
            <Tooltip
              cursor={{ fillOpacity: 0.08 }}
              content={({ active, payload }) => {
                const b = payload?.[0]?.payload as AllocationBar | undefined;
                if (!active || !b) return null;
                return (
                  <TooltipBox>
                    <p className="notranslate mb-1 font-medium" translate="no">{b.name}</p>
                    <p className="tabular-nums">{money(b.value)} · {pct(b.share)}</p>
                    {b.members && <p className="mt-1 max-w-xs text-gray-500 dark:text-gray-400">{b.members.join(", ")}</p>}
                  </TooltipBox>
                );
              }}
            />
            <Bar dataKey="value" fill={BAR_COLOR} radius={[0, 3, 3, 0]} isAnimationActive={false}>
              <LabelList
                dataKey="share"
                // Own <text>: recharts' default label wraps to the bar's width and splits "12 % · 1.234 €".
                content={(p) => {
                  const bar = data[Number(p.index)];
                  if (!bar) return null;
                  const x = Number(p.x) + Number(p.width) + 6;
                  const y = Number(p.y) + Number(p.height) / 2;
                  return (
                    <text x={x} y={y} dominantBaseline="central" fontSize={12} className="fill-gray-700 dark:fill-gray-300">
                      {`${pct(bar.share)} · ${money(bar.value)}`}
                    </text>
                  );
                }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {card(
        t("portfolio.allocation_by_holding"),
        treemap.length === 0 ? (
          empty
        ) : (
          <div className="h-96">
            <ResponsiveContainer width="100%" height="100%">
              <Treemap
                data={treemap}
                dataKey="size"
                nameKey="name"
                isAnimationActive={false}
                content={<TreemapCell lang={lang} />}
              >
                <Tooltip
                  content={({ active, payload }) => {
                    const leaf = payload?.[0]?.payload as TreemapLeaf | undefined;
                    if (!active || !leaf?.name) return null;
                    return (
                      <TooltipBox>
                        <p className="notranslate mb-1 font-medium" translate="no">{leaf.name}</p>
                        <p className="tabular-nums">{money(leaf.size)} · {pct(leaf.share)}</p>
                        {leaf.unrealized != null && (
                          <p className="tabular-nums">
                            <Muted>{t("portfolio.unrealized_pnl")}: </Muted>
                            <span className={tone(leaf.unrealized)}>
                              {signedMoney(leaf.unrealized)}
                              {leaf.unrealizedPct != null && ` (${signedPct(leaf.unrealizedPct)})`}
                            </span>
                          </p>
                        )}
                      </TooltipBox>
                    );
                  }}
                />
              </Treemap>
            </ResponsiveContainer>
          </div>
        ),
        { description: t("portfolio.allocation_treemap_description"), wide: true },
      )}

      {card(
        t("portfolio.pnl_by_holding"),
        contributions.length === 0 ? (
          empty
        ) : (
          <div style={{ height: contributions.length * ROW_HEIGHT + 60 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={contributions} layout="vertical" stackOffset="sign" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tickFormatter={compactTick} tick={{ fontSize: 12 }} />
                <YAxis type="category" dataKey="symbol" width={72} tick={<SymbolTick />} interval={0} />
                <ReferenceLine x={0} stroke={ZERO_LINE_COLOR} />
                <Tooltip
                  cursor={{ fillOpacity: 0.08 }}
                  content={({ active, payload }) => {
                    const c = payload?.[0]?.payload as (typeof contributions)[number] | undefined;
                    if (!active || !c) return null;
                    return (
                      <TooltipBox>
                        <p className="notranslate mb-1 font-medium" translate="no">{c.symbol}</p>
                        <p className="tabular-nums">
                          <span style={{ color: REALIZED_COLOR }} className="mr-1">●</span>
                          <Muted>{t("portfolio.realized_pnl")}: </Muted>
                          <span className={tone(c.realized)}>{signedMoney(c.realized)}</span>
                        </p>
                        <p className="tabular-nums">
                          <span style={{ color: UNREALIZED_COLOR }} className="mr-1">●</span>
                          <Muted>{t("portfolio.unrealized_pnl")}: </Muted>
                          <span className={tone(c.unrealized)}>{signedMoney(c.unrealized)}</span>
                        </p>
                        <p className="mt-1 border-t border-border pt-1 font-medium tabular-nums">
                          <Muted>{t("portfolio.total_return")}: </Muted>
                          <span className={tone(c.total)}>{signedMoney(c.total)}</span>
                        </p>
                      </TooltipBox>
                    );
                  }}
                />
                <Legend />
                <Bar dataKey="realized" stackId="pnl" fill={REALIZED_COLOR} name={t("portfolio.realized_pnl")} isAnimationActive={false} />
                <Bar dataKey="unrealized" stackId="pnl" fill={UNREALIZED_COLOR} name={t("portfolio.unrealized_pnl")} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ),
        { description: t("portfolio.pnl_by_holding_description"), wide: true },
      )}

      {card(t("portfolio.allocation_by_class"), barsChart(bars.byClass))}
      {bars.crypto.length > 0 && card(t("portfolio.allocation_by_crypto"), barsChart(bars.crypto))}
      {bars.equity.length > 0 && card(t("portfolio.allocation_by_equity"), barsChart(bars.equity))}
      {/* Share of each asset class in the latest snapshot (incl. cash/pension). */}
      <SnapshotAllocationPanel title={t("portfolio.allocation_by_snapshots")} />
    </div>
  );
}

/** Category tick for ticker symbols. Opted out of browser page translation, which otherwise rewrites
 *  tickers that happen to be words (SOL → "SUN", KAS → "WHAT"). */
function SymbolTick(props: { x?: number; y?: number; payload?: { value?: string } }) {
  const { x = 0, y = 0, payload } = props;
  return (
    <text
      x={x}
      y={y}
      dx={-4}
      dominantBaseline="central"
      textAnchor="end"
      fontSize={12}
      className="notranslate fill-gray-600 dark:fill-gray-400"
    >
      {payload?.value}
    </text>
  );
}

/** One treemap tile: symbol and weight, plus the unrealized % when the tile has room for a second line. */
function TreemapCell(props: {
  lang: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  depth?: number;
  name?: string;
  color?: string;
  share?: number;
  unrealizedPct?: number | null;
}) {
  const { lang, x = 0, y = 0, width = 0, height = 0, depth, name, color, share, unrealizedPct } = props;
  if (depth === 0 || width <= 0 || height <= 0) return <g />;
  const second =
    share == null
      ? ""
      : `${formatPercent(share, lang, 1)}${unrealizedPct != null ? ` · ${unrealizedPct >= 0 ? "+" : ""}${formatPercent(unrealizedPct, lang, 0)}` : ""}`;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={color} stroke="#0f172a" strokeWidth={2} />
      {width > 44 && height > 22 && (
        <text x={x + 6} y={y + 16} fill="#fff" fontSize={12} fontWeight={600} className="notranslate">
          {name}
        </text>
      )}
      {width > 90 && height > 40 && (
        <text x={x + 6} y={y + 32} fill="#fff" fillOpacity={0.85} fontSize={11}>
          {second}
        </text>
      )}
    </g>
  );
}
