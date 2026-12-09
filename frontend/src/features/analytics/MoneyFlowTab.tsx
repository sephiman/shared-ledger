import { useEffect, useMemo, useState } from "react";
import { restoreInteger, restoreOneOf, restoreString, usePersistedState } from "@/lib/usePersistedState";
import { useTranslation } from "react-i18next";
import { useActiveHousehold } from "@/auth/AuthContext";
import { useMoneyFlow, useYearsAvailable } from "@/api/analytics";
import type { ProjectionScenario } from "@/api/questions";
import { Card, CardBody, CardHeader, Input, Label, Select } from "@/components/ui/primitives";
import { isoToday, monthName } from "@/lib/dates";
import { MoneyFlowSankeyChart, MoneyFlowTotals, isClassNode, useMoneyFlowSankey } from "./MoneyFlowChart";
import {
  MovementDetailCard,
  MovementNodeList,
  MovementTotals,
  MovementsToggle,
  movementNodeDetail,
  useShowMovements,
} from "./MoneyFlowMovements";
import { MoneyFlowProjectionPanel } from "./MoneyFlowProjectionPanel";
import { resolveMoneyFlowRange, type MoneyFlowScope } from "./moneyflow";
import { isCurrentMonthScope } from "./moneyflowProjection";

type Level = "group" | "category";

export function MoneyFlowTab({
  initialScenario = null,
  onInitialScenarioApplied,
}: {
  initialScenario?: ProjectionScenario | null;
  onInitialScenarioApplied?: () => void;
} = {}) {
  const { t, i18n } = useTranslation();
  const household = useActiveHousehold();
  const now = new Date();
  const { data: years } = useYearsAvailable(household.householdId);
  const [scope, setScope] = usePersistedState<MoneyFlowScope>(
    "analytics.moneyflow.scope",
    "month",
    restoreOneOf(["month", "trailing12", "ytd", "year", "custom"]),
  );
  const [year, setYear] = usePersistedState("analytics.moneyflow.year", now.getFullYear(), restoreInteger);
  const [month, setMonth] = usePersistedState("analytics.moneyflow.month", now.getMonth() + 1, restoreInteger);
  const [customFrom, setCustomFrom] = usePersistedState("analytics.moneyflow.customFrom", "", restoreString);
  const [customTo, setCustomTo] = usePersistedState("analytics.moneyflow.customTo", isoToday, restoreString);
  const [level, setLevel] = usePersistedState<Level>("analytics.moneyflow.level", "group", restoreOneOf(["group", "category"]));
  const [showMovements, setShowMovements] = useShowMovements();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  useEffect(() => {
    if (!initialScenario) return;
    setScope("month");
    setYear(now.getFullYear());
    setMonth(now.getMonth() + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialScenario]);

  const range = resolveMoneyFlowRange({ scope, year, month, customFrom, customTo }, now);
  const { data, isLoading } = useMoneyFlow(
    household.householdId,
    range?.from ?? "",
    range?.to ?? "",
    level,
    range != null,
    showMovements,
  );
  const movements = showMovements ? data?.movements : undefined;
  const detailOf = (id: string) => (movements ? movementNodeDetail(id, movements) : null);

  const yearOptions = useMemo(() => {
    const fromServer = years?.years ?? [];
    if (fromServer.length === 0) return [now.getFullYear()];
    return fromServer;
  }, [years, now]);

  const sankey = useMoneyFlowSankey(household.householdId, data);

  const currency = household.currency;
  // Only a node the diagram draws stays pinned: switching breakdown swaps class nodes for per-direction ones.
  const selectedDetail =
    selectedNodeId && sankey?.nodes.some((n) => n.id === selectedNodeId) ? detailOf(selectedNodeId) : null;
  const hasFlows = sankey != null && sankey.nodes.length > 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <p className="font-medium">{t("analytics.money_flow")}</p>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("analytics.money_flow_description")}</p>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div>
              <Label>{t("analytics.scope")}</Label>
              <Select value={scope} onChange={(e) => setScope(e.target.value as MoneyFlowScope)}>
                <option value="month">{t("analytics.scope_month")}</option>
                <option value="trailing12">{t("analytics.scope_trailing12")}</option>
                <option value="ytd">{t("analytics.scope_ytd")}</option>
                <option value="year">{t("analytics.scope_year")}</option>
                <option value="custom">{t("analytics.scope_custom")}</option>
              </Select>
            </div>
            {(scope === "month" || scope === "year") && (
              <div>
                <Label>{t("analytics.select_year")}</Label>
                <Select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </Select>
              </div>
            )}
            {scope === "month" && (
              <div>
                <Label>{t("analytics.select_month")}</Label>
                <Select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>{monthName(m, i18n.language, "long")}</option>
                  ))}
                </Select>
              </div>
            )}
            {scope === "custom" && (
              <>
                <div>
                  <Label>{t("tx.filter_from")}</Label>
                  <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                </div>
                <div>
                  <Label>{t("tx.filter_to")}</Label>
                  <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                </div>
              </>
            )}
            <div>
              <Label>{t("analytics.money_flow_level")}</Label>
              <Select value={level} onChange={(e) => setLevel(e.target.value as Level)}>
                <option value="group">{t("analytics.money_flow_by_group")}</option>
                <option value="category">{t("analytics.money_flow_by_category")}</option>
              </Select>
            </div>
          </div>

          <MovementsToggle
            checked={showMovements}
            onChange={(next) => {
              setShowMovements(next);
              setSelectedNodeId(null);
            }}
          />

          {isLoading && <p className="text-gray-500 dark:text-gray-400">{t("common.loading")}</p>}

          {!isLoading && data && !hasFlows && (
            <p className="text-gray-500 dark:text-gray-400">{t("analytics.money_flow_empty")}</p>
          )}

          {!isLoading && movements && movements.classes.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t("analytics.money_flow_movements_empty")}</p>
          )}

          {!isLoading && data && sankey && hasFlows && (
            <>
              <MoneyFlowSankeyChart
                sankey={sankey}
                currency={currency}
                keepOrder={movements != null}
                {...(movements && {
                  select: {
                    selectedId: selectedDetail ? selectedNodeId : null,
                    onSelect: (node) => setSelectedNodeId((current) => (current === node.id ? null : node.id)),
                  },
                  nodeDetail: (node) => {
                    const detail = isClassNode(node) ? detailOf(node.id) : null;
                    if (!detail) return null;
                    return (
                      <>
                        <MovementNodeList detail={detail} currency={currency} />
                        <p className="mt-1 text-gray-500 dark:text-gray-400">{t("analytics.money_flow_class_hint")}</p>
                      </>
                    );
                  },
                })}
              />
              {selectedDetail && selectedNodeId && range && (
                <MovementDetailCard
                  detail={selectedDetail}
                  title={sankey.nodes.find((n) => n.id === selectedNodeId)?.name ?? selectedNodeId}
                  currency={currency}
                  from={range.from}
                  to={range.to}
                  onClose={() => setSelectedNodeId(null)}
                />
              )}
              <MoneyFlowTotals
                totals={data}
                currency={currency}
                labelOf={(field) =>
                  t({ income: "analytics.income", expenses: "analytics.expenses", saved: "analytics.saved", deficit: "analytics.money_flow_deficit" }[field])
                }
              >
                {movements && <MovementTotals movements={movements} currency={currency} />}
              </MoneyFlowTotals>
            </>
          )}
        </CardBody>
      </Card>

      {isCurrentMonthScope({ scope, year, month }, now) && (
        <MoneyFlowProjectionPanel
          householdId={household.householdId}
          currency={currency}
          initialScenario={initialScenario}
          onInitialScenarioApplied={onInitialScenarioApplied}
          movementsShown={showMovements}
        />
      )}
    </div>
  );
}
