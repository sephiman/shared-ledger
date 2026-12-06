import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useActiveHousehold } from "@/auth/AuthContext";
import { realizedGainsCsvUrl, useRealizedGains } from "@/api/portfolio";
import { Card, CardBody, CardHeader, Label, Select } from "@/components/ui/primitives";
import { formatMoney, formatPrice, formatQuantity } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { Ticker } from "@/components/ui/Ticker";

function tone(v: number): string {
  if (v > 0) return "text-green-600 dark:text-green-400";
  if (v < 0) return "text-red-600 dark:text-red-400";
  return "";
}

export function RealizedGainsTab() {
  const { t, i18n } = useTranslation();
  const household = useActiveHousehold();
  const lang = i18n.language;
  // null = the latest year with sales, which the backend picks.
  const [year, setYear] = useState<number | null>(null);
  const { data } = useRealizedGains(household.householdId, year);

  const money = (v: string | number) => formatMoney(v, household.currency, lang);
  const signedMoney = (v: string) => `${Number(v) > 0 ? "+" : ""}${money(v)}`;

  if (data && data.years.length === 0) {
    return (
      <Card>
        <CardBody>
          <p className="text-gray-500 dark:text-gray-400">{t("portfolio.gains_empty")}</p>
        </CardBody>
      </Card>
    );
  }

  const cards = data
    ? [
        { label: t("portfolio.gains_proceeds"), value: money(data.proceeds), cls: "" },
        { label: t("portfolio.gains_cost"), value: money(data.costBasis), cls: "" },
        { label: t("portfolio.gains_gains"), value: signedMoney(data.gains), cls: tone(Number(data.gains)) },
        { label: t("portfolio.gains_losses"), value: signedMoney(data.losses), cls: tone(Number(data.losses)) },
        { label: t("portfolio.gains_net"), value: signedMoney(data.net), cls: tone(Number(data.net)) },
      ]
    : [];

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <p className="font-medium">{t("portfolio.gains_title")}</p>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("portfolio.gains_description")}</p>
          </div>
          {data?.year != null && (
            <a
              href={realizedGainsCsvUrl(household.householdId, data.year)}
              download
              className="inline-flex items-center justify-center rounded-md border border-border-strong bg-raised px-4 py-2 text-sm font-medium text-gray-900 hover:bg-raised-hover dark:text-gray-100"
            >
              {t("common.export_csv")}
            </a>
          )}
        </div>
        {data && (
          <div className="mt-3 w-32">
            <Label>{t("portfolio.gains_year")}</Label>
            <Select value={String(data.year ?? "")} onChange={(e) => setYear(Number(e.target.value))}>
              {data.years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </Select>
          </div>
        )}
      </CardHeader>
      <CardBody className="space-y-4">
        {!data ? (
          <p className="text-gray-500 dark:text-gray-400">{t("common.loading")}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {cards.map((c) => (
                <div key={c.label} className="rounded-md border border-border p-2.5">
                  <p className="text-xs text-gray-500 dark:text-gray-400">{c.label}</p>
                  <p className={`mt-1 text-base font-semibold tabular-nums ${c.cls}`}>{c.value}</p>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs xl:text-sm">
                <thead className="text-left text-gray-500 dark:text-gray-400">
                  <tr className="border-b border-border">
                    <th className="py-2 pr-2 font-normal">{t("portfolio.gains_date")}</th>
                    <th className="py-2 pr-2 font-normal">{t("portfolio.gains_asset")}</th>
                    <th className="px-1 py-2 text-right font-normal">{t("portfolio.quantity")}</th>
                    <th className="px-1 py-2 text-right font-normal">{t("portfolio.gains_sale_price")}</th>
                    <th className="px-1 py-2 text-right font-normal">{t("portfolio.gains_fee")}</th>
                    <th className="px-1 py-2 text-right font-normal">{t("portfolio.gains_proceeds")}</th>
                    <th className="px-1 py-2 text-right font-normal">{t("portfolio.gains_cost")}</th>
                    <th className="py-2 pl-1 text-right font-normal">{t("portfolio.gains_result")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.lotId} className="border-b border-border last:border-0">
                      <td className="whitespace-nowrap py-2 pr-2">{formatDate(r.tradedOn, lang)}</td>
                      <td className="py-2 pr-2">
                        <Ticker className="font-medium">{r.symbol}</Ticker>
                        {r.label && <span className="ml-1 text-gray-500 dark:text-gray-400">{r.label}</span>}
                        {r.isin && (
                          <Ticker className="ml-1 text-gray-400 dark:text-gray-500">{r.isin}</Ticker>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-1 text-right font-mono tabular-nums">{formatQuantity(r.quantity, lang)}</td>
                      <td className="whitespace-nowrap px-1 text-right font-mono tabular-nums">{formatPrice(r.unitPrice, r.currency, lang)}</td>
                      <td className="whitespace-nowrap px-1 text-right font-mono tabular-nums">
                        {r.fee ? formatPrice(r.fee, r.currency, lang) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-1 text-right font-mono tabular-nums">{money(r.proceeds)}</td>
                      <td className="whitespace-nowrap px-1 text-right font-mono tabular-nums">{money(r.costBasis)}</td>
                      <td className={`whitespace-nowrap pl-1 text-right font-mono font-medium tabular-nums ${tone(Number(r.result))}`}>
                        {signedMoney(r.result)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400">{t("portfolio.gains_disclaimer")}</p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
