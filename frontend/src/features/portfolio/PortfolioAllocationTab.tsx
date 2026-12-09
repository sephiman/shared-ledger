import { useMemo, type ReactNode } from "react";
import { restoreString, usePersistedState } from "@/lib/usePersistedState";
import { useTranslation } from "react-i18next";
import { useActiveHousehold } from "@/auth/AuthContext";
import { usePortfolioSummary } from "@/api/portfolio";
import type { HoldingAssetClass } from "@/api/portfolio";
import { Card, CardBody, CardHeader, Chip } from "@/components/ui/primitives";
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
import {
  allocationBars,
  pnlContributions,
  returnColor,
  treemapGroups,
  type AllocationBar,
  type TreemapTile,
} from "./allocationCharts";
import { Ticker } from "@/components/ui/Ticker";

const BAR_COLOR = "#0ea5e9";
const REALIZED_COLOR = "#22c55e";
const UNREALIZED_COLOR = "#a855f7";
const ZERO_LINE_COLOR = "#9ca3af";
const ROW_HEIGHT = 30;

// Type aliases, not interfaces: Treemap's data type needs an implicit index signature.
type TreemapLeaf = TreemapTile & { size: number; color: string };
type TreemapNode = TreemapLeaf | { name: string; assetClass: string; children: TreemapLeaf[] };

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

  // Zoomed into one asset class, its holdings fill the whole treemap and fold relative to that class.
  const [storedZoom, setZoom] = usePersistedState<string | null>("portfolio.allocation.zoom", null, restoreString);
  const classShares = useMemo(() => {
    const groups = treemapGroups(priced, "");
    const total = groups.reduce((acc, g) => acc + g.value, 0);
    return groups.map((g) => ({ assetClass: g.assetClass, share: total > 0 ? (g.value / total) * 100 : 0 }));
  }, [priced]);
  // A remembered class that is no longer held zooms back out.
  const zoom = classShares.some((c) => c.assetClass === storedZoom) ? storedZoom : null;
  const treemap = useMemo<TreemapNode[]>(() => {
    const view = zoom ? priced.filter((h) => h.holding.assetClass === zoom) : priced;
    const leaf = (tile: TreemapTile): TreemapLeaf => ({ ...tile, size: tile.value, color: returnColor(tile.unrealizedPct) });
    const groups = treemapGroups(view, t("portfolio.allocation_others"));
    if (zoom) return (groups[0]?.tiles ?? []).map(leaf);
    return groups.map((g) => ({ name: g.assetClass, assetClass: g.assetClass, children: g.tiles.map(leaf) }));
  }, [priced, zoom, t]);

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
                    <p className="mb-1 font-medium"><Ticker>{b.name}</Ticker></p>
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
          <div>
            {classShares.length > 1 && (
              <div className="mb-3 flex flex-wrap gap-2">
                <Chip active={zoom == null} onClick={() => setZoom(null)}>
                  {t("common.all")}
                </Chip>
                {classShares.map((c) => (
                  <Chip key={c.assetClass} active={zoom === c.assetClass} onClick={() => setZoom(c.assetClass)}>
                    {t(`portfolio.class.${c.assetClass}`)} · {pct(c.share)}
                  </Chip>
                ))}
              </div>
            )}
            <div className="h-96">
              <ResponsiveContainer width="100%" height="100%">
                <Treemap
                  data={treemap}
                  dataKey="size"
                  nameKey="name"
                  isAnimationActive={false}
                  content={<TreemapCell lang={lang} />}
                  onClick={(node) => {
                    const assetClass = (node as unknown as { assetClass?: string }).assetClass;
                    if (!zoom && assetClass) setZoom(assetClass);
                  }}
                >
                  <Tooltip
                    content={({ active, payload }) => {
                      const leaf = payload?.[0]?.payload as TreemapLeaf | undefined;
                      if (!active || !leaf?.name || leaf.size == null) return null;
                      return (
                        <TooltipBox>
                          <p className="mb-1 font-medium">
                            <Ticker>{leaf.name}</Ticker>
                            <span className="ml-1 font-normal text-gray-500 dark:text-gray-400">
                              {t(`portfolio.class.${leaf.assetClass}`)}
                            </span>
                          </p>
                          <p className="tabular-nums">{money(leaf.size)} · {pct(leaf.share)}</p>
                          {leaf.members && (
                            <p className="max-w-xs text-gray-500 dark:text-gray-400">
                              <Ticker>{leaf.members.join(", ")}</Ticker>
                            </p>
                          )}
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
            {!zoom && classShares.length > 1 && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{t("portfolio.allocation_treemap_zoom_hint")}</p>
            )}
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
                        <p className="mb-1 font-medium"><Ticker>{c.symbol}</Ticker></p>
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

/** One treemap node. A class group draws only a light outline: its holdings are inset by a pixel on top of it,
 *  so the outline shows as a line between classes while tiles of one class are split by dark gaps. */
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
  children?: unknown[];
}) {
  const { lang, x = 0, y = 0, width = 0, height = 0, depth, name, color, share, unrealizedPct, children } = props;
  if (depth === 0 || width <= 0 || height <= 0) return <g />;
  if (children && children.length > 0) {
    return <rect x={x} y={y} width={width} height={height} fill="none" stroke="#cbd5e1" strokeOpacity={0.7} strokeWidth={2} />;
  }
  const second =
    share == null
      ? ""
      : `${formatPercent(share, lang, 1)}${unrealizedPct != null ? ` · ${unrealizedPct >= 0 ? "+" : ""}${formatPercent(unrealizedPct, lang, 0)}` : ""}`;
  return (
    <g style={{ cursor: "pointer" }}>
      <rect x={x + 1} y={y + 1} width={Math.max(0, width - 2)} height={Math.max(0, height - 2)} fill={color} />
      {width > 44 && height > 22 && (
        <text x={x + 7} y={y + 17} fill="#fff" fontSize={12} fontWeight={600} className="notranslate">
          {name}
        </text>
      )}
      {width > 90 && height > 40 && (
        <text x={x + 7} y={y + 33} fill="#fff" fillOpacity={0.85} fontSize={11}>
          {second}
        </text>
      )}
    </g>
  );
}
