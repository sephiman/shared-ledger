import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "./client";

export type HoldingAssetClass = "crypto" | "etf" | "stock" | "fund";
export type HoldingProvider = "coingecko" | "yahoo" | "eodhd" | "twelvedata";
export type RefreshCadenceUnit = "MINUTES" | "HOURS" | "DAYS";

export interface RefreshCadence {
  unit: RefreshCadenceUnit;
  interval: number;
  weekdaysOnly: boolean;
  dailyTime: string | null;
  includesNightlyClose: boolean;
}

export type AlertDirection = "ABOVE" | "BELOW";
export type AlertStatus = "ACTIVE" | "FIRED" | "EXPIRED" | "CANCELLED";
export type AlertCancelReason = "USER" | "POSITION_CLOSED";
export type AlertExpiryPreset = "DAYS_30" | "DAYS_90" | "CUSTOM_DATE" | "NO_EXPIRY";

export interface PriceAlert {
  id: string;
  holdingId: string;
  symbol: string;
  label: string | null;
  assetClass: HoldingAssetClass;
  direction: AlertDirection;
  threshold: string;
  currency: string;
  currentPrice: string | null;
  expiresAt: string | null;
  note: string | null;
  status: AlertStatus;
  firedAt: string | null;
  firedPrice: string | null;
  firedPriceAsOf: string | null;
  cancelledAt: string | null;
  cancelReason: AlertCancelReason | null;
  deliverySentAt: string | null;
  deliveryAttempts: number;
  deliveryLastAttemptAt: string | null;
  deliveryLastError: string | null;
  deliveryExhausted: boolean;
  createdByEmail: string | null;
  createdAt: string;
}

export interface CreatePriceAlertInput {
  holdingId: string;
  threshold: string;
  expectedDirection?: AlertDirection | null;
  expiryPreset: AlertExpiryPreset;
  customExpiryDate?: string | null;
  note?: string | null;
  includeInTaxes?: boolean;
}

export interface UpdatePriceAlertInput {
  threshold: string;
  expectedDirection?: AlertDirection | null;
  expiryPreset: AlertExpiryPreset;
  customExpiryDate?: string | null;
  note?: string | null;
  includeInTaxes?: boolean;
}

export type LotType = "BUY" | "SELL";

export interface Lot {
  id: string;
  type: LotType;
  tradedOn: string;
  quantity: string;
  unitPrice: string;
  currency: string;
  fee: string | null;
  fxRateToBase: string;
  note: string | null;
  includeInTaxes: boolean;
  // Cost for a BUY, proceeds for a SELL, in base currency.
  amountBase: string;
  // Per-lot FIFO breakdown in base currency (holding-level view only).
  // BUY: quantity of this lot still held after later sells; null for SELL.
  remainingQty: string | null;
  // BUY: base cost basis of the remaining quantity; null for SELL.
  remainingCostBasis: string | null;
  // BUY: realized gain on the already-sold portion (at sale prices). SELL: the sale's realized P&L.
  realizedPnl: string | null;
  // BUY only: unrealized P&L on the remaining quantity at the current price; null when unpriced.
  unrealizedPnl: string | null;
}

export interface Holding {
  id: string;
  assetClass: HoldingAssetClass;
  symbol: string;
  label: string | null;
  nativeCurrency: string;
  isin: string | null;
  provider: HoldingProvider | null;
  providerSymbol: string | null;
  linked: boolean;
  // Day the price provider first answered that it does not list providerSymbol; null while it resolves.
  providerNotFoundSince: string | null;
  active: boolean;
  lots: Lot[];
  netQuantity: string;
  remainingCostBasis: string;
  realizedPnl: string;
  closed: boolean;
  createdAt: string;
}

export interface HoldingInput {
  assetClass: HoldingAssetClass;
  symbol: string;
  label?: string | null;
  nativeCurrency?: string | null;
  isin?: string | null;
  provider?: HoldingProvider | null;
  providerSymbol?: string | null;
}

export interface HoldingUpdateInput {
  symbol?: string;
  label?: string | null;
  nativeCurrency?: string | null;
  isin?: string | null;
  active?: boolean;
}

export interface LotInput {
  type?: LotType;
  tradedOn: string;
  quantity: string;
  unitPrice: string;
  currency?: string | null;
  fee?: string | null;
  note?: string | null;
  includeInTaxes?: boolean;
}

export interface LinkInput {
  provider: HoldingProvider;
  providerSymbol: string;
  nativeCurrency?: string | null;
  isin?: string | null;
}

export interface SymbolCandidate {
  provider: HoldingProvider;
  providerSymbol: string;
  name: string;
  symbol: string | null;
  currency: string | null;
  exchange: string | null;
  isin: string | null;
}

export interface HoldingSummary {
  holding: Holding;
  currentPrice: string | null;
  priceCurrency: string | null;
  /** Trading day the price belongs to. */
  priceAsOf: string | null;
  /** When that price was recorded (instant) — the only figure that dates an intraday refresh. */
  priceObservedAt: string | null;
  stale: boolean;
  currentValue: string | null;
  unrealizedPnl: string | null;
  unrealizedPnlPct: string | null;
  realizedPnl: string;
  // FIFO cost basis of this holding's sold lots, over the whole history.
  soldCostBasis: string;
  totalReturn: string | null;
  weight: string | null;
  averageCostPriceCurrency?: string | null;
  refreshCadence?: RefreshCadence | null;
  activeAlertCount?: number;
}

// Money-weighted return (XIRR) over the whole lot history: buys out, sells in, the
// current value of open holdings as terminal inflow, each flow at its trade-time FX.
export interface MoneyWeightedReturn {
  // Fraction (0.1234 = +12.34 %): annualized, or cumulative when `annualized` is false.
  value: string | null;
  // False → cumulative figure (history shorter than one year).
  annualized: boolean;
  from: string | null;
  to: string;
  flowCount: number;
  terminalValue: string | null;
  unavailableReason: "no_flows" | "unpriced_holdings" | "not_computable" | null;
}

export interface PortfolioSummary {
  asOfDate: string;
  holdings: HoldingSummary[];
  // Remaining (FIFO-unconsumed) cost basis of open positions.
  totalCostBasis: string;
  totalValue: string;
  totalRealizedPnl: string;
  totalUnrealizedPnl: string | null;
  totalReturn: string | null;
  // FIFO cost basis of all sold lots, whole history.
  totalSoldCostBasis: string;
  // Fractions (0.1234 = +12.34 %); null when the denominator is zero or the numerator unknown.
  // Denominators: open cost basis / sold cost basis / their sum (capital deployed).
  unrealizedPnlPct: string | null;
  realizedPnlPct: string | null;
  totalReturnPct: string | null;
  moneyWeightedReturn: MoneyWeightedReturn;
  // Same metric scoped to each asset class's own lots and current value.
  moneyWeightedReturnByClass: Partial<Record<HoldingAssetClass, MoneyWeightedReturn>>;
  byClass: Record<string, string>;
  anyStale: boolean;
  anyUnpriced: boolean;
  telegramActive?: boolean;
  activeAlertCount?: number;
  displayTimezone?: string;
}

export interface HoldingValuationRow {
  holdingId: string;
  assetClass: HoldingAssetClass;
  symbol: string;
  label: string | null;
  quantity: string;
  unitPrice: string | null;
  priceCurrency: string | null;
  priceAsOf: string | null;
  fxRate: string | null;
  valueBase: string;
  stale: boolean;
}

export interface PortfolioValuation {
  date: string;
  byClass: Record<string, string>;
  holdings: HoldingValuationRow[];
  anyStale: boolean;
}

export interface PortfolioEvolutionPoint {
  date: string;
  value: string;
  invested: string;
  realizedPnl: string;
  unrealizedPnl: string;
  // Cumulative time-weighted return since the range start, as a fraction (0.1234 = +12.34 %).
  twrPct: string;
  // Single-holding view only: price per unit and FIFO average remaining cost per unit, both in base currency.
  unitPrice?: string | null;
  avgCost?: string | null;
}

export interface PortfolioEvolution {
  points: PortfolioEvolutionPoint[];
}

export type BenchmarkKind = "equity" | "crypto";

export interface Benchmark {
  key: string;
  // Currency the closes are stored in; the series is always returned in EUR terms.
  currency: string;
  kind: BenchmarkKind;
  hasData: boolean;
  availableFrom: string | null;
  availableTo: string | null;
}

export interface BenchmarkSeriesPoint {
  date: string;
  // Cumulative TWR since the window anchor, as a fraction; null where data is missing.
  twrPct: string | null;
}

export interface BenchmarkSeries {
  key: string;
  currency: string;
  points: BenchmarkSeriesPoint[];
  availableFrom: string | null;
  availableTo: string | null;
  // True when the stored data does not cover the whole window (leading/interior gap).
  partial: boolean;
}

export interface BenchmarkSeriesResponse {
  series: BenchmarkSeries[];
}

function invalidatePortfolio(qc: ReturnType<typeof useQueryClient>, householdId: string) {
  void qc.invalidateQueries({ queryKey: ["portfolio", householdId] });
  void qc.invalidateQueries({ queryKey: ["taxes", householdId] });
}

export function usePortfolioSummary(householdId: string) {
  return useQuery({
    queryKey: ["portfolio", householdId, "summary"],
    queryFn: async () =>
      (await apiClient.get<PortfolioSummary>(`/households/${householdId}/portfolio/summary`)).data,
  });
}

export function usePortfolioValuation(householdId: string, date: string, enabled = true) {
  return useQuery({
    queryKey: ["portfolio", householdId, "valuation", date],
    queryFn: async () =>
      (await apiClient.get<PortfolioValuation>(`/households/${householdId}/portfolio/valuation`, {
        params: { date },
      })).data,
    enabled: enabled && !!date,
  });
}

export interface EvolutionFilters {
  from?: string;
  to?: string;
  assetClass?: HoldingAssetClass;
  holdingId?: string;
}

export function usePortfolioEvolution(householdId: string, filters: EvolutionFilters = {}) {
  return useQuery({
    queryKey: ["portfolio", householdId, "evolution", filters],
    queryFn: async () =>
      (await apiClient.get<PortfolioEvolution>(`/households/${householdId}/portfolio/evolution`, {
        params: filters,
      })).data,
  });
}

export interface RealizedGainRow {
  lotId: string;
  holdingId: string;
  symbol: string;
  label: string | null;
  assetClass: HoldingAssetClass;
  isin: string | null;
  tradedOn: string;
  quantity: string;
  unitPrice: string;
  currency: string;
  fee: string | null;
  // Base currency: proceeds net of the sale fee, FIFO cost of the units sold (purchase fees included), and their difference.
  proceeds: string;
  costBasis: string;
  result: string;
}

export interface RealizedGains {
  // Calendar years with at least one sale, newest first.
  years: number[];
  year: number | null;
  rows: RealizedGainRow[];
  proceeds: string;
  costBasis: string;
  gains: string;
  losses: string;
  net: string;
}

export function useRealizedGains(householdId: string, year: number | null) {
  return useQuery({
    queryKey: ["portfolio", householdId, "realized-gains", year],
    queryFn: async () =>
      (await apiClient.get<RealizedGains>(`/households/${householdId}/portfolio/realized-gains`, {
        params: year == null ? {} : { year },
      })).data,
  });
}

export function realizedGainsCsvUrl(householdId: string, year: number): string {
  return `/api/households/${householdId}/portfolio/realized-gains.csv?year=${year}`;
}

export interface PriceRefreshStatus {
  running: boolean;
  lastFinishedAt: string | null;
  // Set while the household's cooldown keeps the button shut.
  nextAllowedAt: string | null;
  // The stock provider has a daily quota: a refresh only fetches stale stocks/ETFs.
  equitiesStaleOnly: boolean;
}

export type PriceRefreshOutcome = "started" | "already_running" | "cooldown";

export interface PriceRefreshTrigger {
  outcome: PriceRefreshOutcome;
  status: PriceRefreshStatus;
}

const refreshStatusKey = (householdId: string) => ["portfolio", householdId, "refresh-status"];

/** Polls every [pollMs] while [poll] or while the server reports a run in flight (e.g. another member's). */
export function usePriceRefreshStatus(householdId: string, poll: boolean, pollMs: number) {
  return useQuery({
    queryKey: refreshStatusKey(householdId),
    queryFn: async () =>
      (await apiClient.get<PriceRefreshStatus>(`/households/${householdId}/portfolio/refresh-prices`)).data,
    refetchInterval: (query) => (poll || query.state.data?.running ? pollMs : false),
  });
}

/** The run is asynchronous server-side; the trigger's answer seeds the status query, which the caller polls. */
export function useRefreshPrices(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await apiClient.post<PriceRefreshTrigger>(`/households/${householdId}/portfolio/refresh-prices`)).data,
    onSuccess: (trigger) => qc.setQueryData(refreshStatusKey(householdId), trigger.status),
    // Starting the run saves nothing; usePriceRefresh announces "Prices refreshed" once it finishes.
    meta: { silentSuccess: true },
  });
}

export function useInvalidatePortfolio(householdId: string) {
  const qc = useQueryClient();
  return useCallback(() => invalidatePortfolio(qc, householdId), [qc, householdId]);
}

export function useBenchmarks(householdId: string) {
  return useQuery({
    queryKey: ["portfolio", householdId, "benchmarks"],
    queryFn: async () =>
      (await apiClient.get<Benchmark[]>(`/households/${householdId}/portfolio/benchmarks`)).data,
    staleTime: 1000 * 60 * 60,
  });
}

export function useBenchmarkSeries(
  householdId: string,
  filters: EvolutionFilters,
  keys: string[],
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["portfolio", householdId, "benchmark-series", filters, keys],
    queryFn: async () =>
      (
        await apiClient.get<BenchmarkSeriesResponse>(
          `/households/${householdId}/portfolio/benchmark-series`,
          { params: { ...filters, keys: keys.join(",") } },
        )
      ).data,
    enabled: enabled && keys.length > 0,
  });
}

export interface BenchmarkWhatIf {
  key: string;
  // Base-currency value of the household's own flows replayed into the benchmark; null before its data starts.
  points: { date: string; value: string | null }[];
  partial: boolean;
}

export function useBenchmarkWhatIf(householdId: string, filters: EvolutionFilters, key: string | null) {
  return useQuery({
    queryKey: ["portfolio", householdId, "benchmark-what-if", filters, key],
    queryFn: async () =>
      (
        await apiClient.get<BenchmarkWhatIf>(`/households/${householdId}/portfolio/benchmark-what-if`, {
          params: { ...filters, key },
        })
      ).data,
    enabled: !!key,
  });
}

export interface MonthlyReturns {
  // Fractions (0.0123 = +1.23 %); null when nothing was held that month / year.
  months: { year: number; month: number; returnPct: string | null }[];
  years: { year: number; returnPct: string | null }[];
}

export function useMonthlyReturns(householdId: string, filters: Pick<EvolutionFilters, "assetClass" | "holdingId">) {
  return useQuery({
    queryKey: ["portfolio", householdId, "monthly-returns", filters],
    queryFn: async () =>
      (await apiClient.get<MonthlyReturns>(`/households/${householdId}/portfolio/monthly-returns`, { params: filters })).data,
  });
}

export function useSymbolSearch(householdId: string, assetClass: HoldingAssetClass, query: string) {
  return useQuery({
    queryKey: ["portfolio", householdId, "symbol-search", assetClass, query],
    queryFn: async () =>
      (await apiClient.get<SymbolCandidate[]>(`/households/${householdId}/portfolio/symbol-search`, {
        params: { assetClass, q: query },
      })).data,
    enabled: query.trim().length >= 2 && assetClass !== "fund",
    staleTime: 1000 * 60 * 5,
  });
}

export function useCreateHolding(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: HoldingInput) =>
      (await apiClient.post<Holding>(`/households/${householdId}/portfolio/holdings`, input)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useUpdateHolding(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: HoldingUpdateInput }) =>
      (await apiClient.patch<Holding>(`/households/${householdId}/portfolio/holdings/${id}`, input)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useDeleteHolding(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/households/${householdId}/portfolio/holdings/${id}`);
    },
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useLinkHolding(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: LinkInput }) =>
      (await apiClient.post<Holding>(`/households/${householdId}/portfolio/holdings/${id}/link`, input)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useUnlinkHolding(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await apiClient.post<Holding>(`/households/${householdId}/portfolio/holdings/${id}/unlink`)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useAddLot(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ holdingId, input }: { holdingId: string; input: LotInput }) =>
      (await apiClient.post<Lot>(`/households/${householdId}/portfolio/holdings/${holdingId}/lots`, input)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

/** Replaces a lot wholesale: the server replays the holding's whole ledger with the new values and
 *  rejects the edit if any sale ends up uncovered, so nothing persists on a conflict. */
export function useUpdateLot(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ holdingId, lotId, input }: { holdingId: string; lotId: string; input: LotInput }) =>
      (
        await apiClient.patch<Lot>(
          `/households/${householdId}/portfolio/holdings/${holdingId}/lots/${lotId}`,
          input,
        )
      ).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useSetLotTaxInclusion(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      holdingId,
      lotId,
      includeInTaxes,
    }: {
      holdingId: string;
      lotId: string;
      includeInTaxes: boolean;
    }) =>
      (
        await apiClient.patch<Lot>(
          `/households/${householdId}/portfolio/holdings/${holdingId}/lots/${lotId}/tax-inclusion`,
          { includeInTaxes },
        )
      ).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
    meta: { silentSuccess: true },
  });
}

export function useDeleteLot(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ holdingId, lotId }: { holdingId: string; lotId: string }) => {
      await apiClient.delete(`/households/${householdId}/portfolio/holdings/${holdingId}/lots/${lotId}`);
    },
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function usePriceAlerts(householdId: string, enabled = true, holdingId?: string) {
  return useQuery({
    queryKey: ["portfolio", householdId, "alerts", holdingId ?? "all"],
    queryFn: async () =>
      (await apiClient.get<PriceAlert[]>(`/households/${householdId}/portfolio/alerts`, {
        params: holdingId ? { holdingId } : undefined,
      })).data,
    enabled,
  });
}

export function useCreatePriceAlert(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreatePriceAlertInput) =>
      (await apiClient.post<PriceAlert>(`/households/${householdId}/portfolio/alerts`, input)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useUpdatePriceAlert(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ alertId, input }: { alertId: string; input: UpdatePriceAlertInput }) =>
      (await apiClient.put<PriceAlert>(`/households/${householdId}/portfolio/alerts/${alertId}`, input)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useCancelPriceAlert(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (alertId: string) =>
      (await apiClient.post<PriceAlert>(`/households/${householdId}/portfolio/alerts/${alertId}/cancel`)).data,
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}

export function useDeletePriceAlert(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (alertId: string) => {
      await apiClient.delete(`/households/${householdId}/portfolio/alerts/${alertId}`);
    },
    onSuccess: () => invalidatePortfolio(qc, householdId),
  });
}
