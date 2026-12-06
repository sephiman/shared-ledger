import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ChartTooltipPayloadItem } from "@/components/charts/ChartTooltip";
import { formatMoney, formatPercent, formatPrice, formatQuantity } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import type { TradeMarker } from "./tradeMarkers";
import { Ticker } from "@/components/ui/Ticker";

export const BUY_COLOR = "#22c55e";
export const SELL_COLOR = "#ef4444";
// Series whose dataKey starts with this are trade markers: their y is a plotting position, not a figure.
export const MARKER_PREFIX = "mk_";

/** Recharts dot renderer for a marker series: an up (buy) or down (sell) triangle sized by the traded amount. */
export function tradeDot(type: "BUY" | "SELL", amountKey: string, maxAmount: number) {
  return (props: { cx?: number; cy?: number; index?: number; payload?: Record<string, unknown> }) => {
    const { cx, cy, index, payload } = props;
    const amount = payload?.[amountKey];
    if (cx == null || cy == null || typeof amount !== "number" || !Number.isFinite(cy)) return <g key={index} />;
    const r = 4 + 5 * Math.sqrt(maxAmount > 0 ? amount / maxAmount : 0);
    const tip = type === "BUY" ? cy - r : cy + r;
    const base = type === "BUY" ? cy + r * 0.7 : cy - r * 0.7;
    return (
      <polygon
        key={index}
        points={`${cx},${tip} ${cx - r},${base} ${cx + r},${base}`}
        fill={type === "BUY" ? BUY_COLOR : SELL_COLOR}
        stroke="#0f172a"
        strokeWidth={1}
      />
    );
  };
}

const MAX_LISTED = 6;

export function TradesTooltip({
  active,
  label,
  payload,
  formatValue,
  trades,
  currency,
  showSymbol,
}: {
  active?: boolean;
  label?: ReactNode;
  payload?: ReadonlyArray<ChartTooltipPayloadItem & { dataKey?: unknown }>;
  formatValue: (value: unknown) => ReactNode;
  trades: Map<string, TradeMarker[]>;
  currency: string;
  showSymbol: boolean;
}) {
  const { t, i18n } = useTranslation();
  if (!active || !payload || payload.length === 0) return null;
  const items = payload.filter(
    (p) => p.value != null && !String(p.dataKey ?? "").startsWith(MARKER_PREFIX),
  );
  const dayTrades = typeof label === "string" ? (trades.get(label) ?? []) : [];
  const lang = i18n.language;
  const signedPct = (v: number) => `${v >= 0 ? "+" : ""}${formatPercent(v, lang, 1)}`;
  const signedMoney = (v: number) => `${v >= 0 ? "+" : ""}${formatMoney(v, currency, lang)}`;
  const tone = (v: number) => (v >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400");

  return (
    <div className="max-w-xs rounded-md border border-border-strong bg-overlay p-2 text-xs shadow-sm">
      {typeof label === "string" && (
        <p className="mb-1 font-medium text-gray-900 dark:text-gray-100">{formatDate(label, lang)}</p>
      )}
      <div className="space-y-0.5">
        {items.map((it, idx) => (
          <p key={idx} className="text-gray-900 dark:text-gray-100">
            {it.color && <span style={{ color: it.color }} className="mr-1">●</span>}
            <span className="text-gray-600 dark:text-gray-400">{it.name}: </span>
            <span className="font-medium tabular-nums">{formatValue(it.value)}</span>
          </p>
        ))}
      </div>
      {dayTrades.length > 0 && (
        <div className="mt-1.5 space-y-1 border-t border-border pt-1.5">
          {dayTrades.slice(0, MAX_LISTED).map((tr) => (
            <div key={tr.lotId} className="text-gray-900 dark:text-gray-100">
              <p>
                <span style={{ color: tr.type === "BUY" ? BUY_COLOR : SELL_COLOR }} className="mr-1">
                  {tr.type === "BUY" ? "▲" : "▼"}
                </span>
                <span className="font-medium">
                  {tr.type === "BUY" ? t("portfolio.trade_buy") : t("portfolio.trade_sell")}
                  {showSymbol && (
                    <>
                      {" "}
                      <Ticker>{tr.symbol}</Ticker>
                    </>
                  )}
                </span>
                <span className="text-gray-500 dark:text-gray-400"> · {formatDate(tr.tradedOn, lang)}</span>
              </p>
              <p className="tabular-nums text-gray-600 dark:text-gray-300">
                {formatQuantity(tr.quantity, lang)} × {formatPrice(tr.priceBase, currency, lang)} ={" "}
                {formatMoney(tr.amountBase, currency, lang)}
              </p>
              {tr.returnPct != null && (
                <p className="tabular-nums">
                  <span className="text-gray-500 dark:text-gray-400">{t("portfolio.trade_since")}: </span>
                  <span className={tone(tr.returnPct)}>{signedPct(tr.returnPct)}</span>
                </p>
              )}
              {tr.realizedPnl != null && (
                <p className="tabular-nums">
                  <span className="text-gray-500 dark:text-gray-400">{t("portfolio.realized_pnl")}: </span>
                  <span className={tone(tr.realizedPnl)}>{signedMoney(tr.realizedPnl)}</span>
                </p>
              )}
            </div>
          ))}
          {dayTrades.length > MAX_LISTED && (
            <p className="text-gray-500 dark:text-gray-400">
              {t("portfolio.trade_more", { count: dayTrades.length - MAX_LISTED })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
