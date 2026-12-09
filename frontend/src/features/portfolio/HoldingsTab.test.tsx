import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { HoldingAssetClass, HoldingSummary, Lot, PortfolioSummary, PriceAlert } from "@/api/portfolio";
import i18n from "@/i18n";

const summaryRef: { current: PortfolioSummary } = { current: null as unknown as PortfolioSummary };
const alertsRef: { current: PriceAlert[] } = { current: [] };

/** Stable across renders, so a test can assert what the lot mutations were called with. */
const lotSpies = vi.hoisted(() => ({ add: vi.fn(), update: vi.fn(), remove: vi.fn() }));
const alertSpies = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), cancel: vi.fn(), remove: vi.fn() }));

vi.mock("@/auth/AuthContext", () => ({
  useAuth: () => ({ user: { portfolioReturnBasis: "OPEN_COST" } }),
  useActiveHousehold: () => ({ householdId: "h1", name: "Home", currency: "EUR", role: "owner" }),
}));

vi.mock("@/api/portfolio", async (importOriginal) => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  const spied = (fn: typeof lotSpies.add) => () => ({ mutate: fn, mutateAsync: fn, isPending: false });
  return {
    ...(await importOriginal<typeof import("@/api/portfolio")>()),
    usePortfolioSummary: () => ({ data: summaryRef.current }),
    useCreateHolding: mutation,
    useUpdateHolding: mutation,
    useDeleteHolding: mutation,
    useLinkHolding: mutation,
    useUnlinkHolding: mutation,
    useRefreshPrices: mutation,
    usePriceRefreshStatus: () => ({ data: undefined, refetch: vi.fn() }),
    useInvalidatePortfolio: () => vi.fn(),
    useAddLot: spied(lotSpies.add),
    useUpdateLot: spied(lotSpies.update),
    useDeleteLot: spied(lotSpies.remove),
    usePriceAlerts: (_hid: string, enabled: boolean) => ({
      data: enabled ? alertsRef.current : [],
      isLoading: false,
    }),
    useCreatePriceAlert: () => ({ mutate: alertSpies.create, mutateAsync: alertSpies.create, isPending: false }),
    useUpdatePriceAlert: () => ({ mutate: alertSpies.update, mutateAsync: alertSpies.update, isPending: false }),
    useCancelPriceAlert: () => ({ mutate: alertSpies.cancel, mutateAsync: alertSpies.cancel, isPending: false }),
    useDeletePriceAlert: () => ({ mutate: alertSpies.remove, mutateAsync: alertSpies.remove, isPending: false }),
  };
});

const { HoldingsTab } = await import("./HoldingsTab");

function lot(over: Partial<Lot> = {}): Lot {
  return {
    id: "lot1",
    type: "BUY",
    tradedOn: "2026-02-01",
    // Stored at full scale, as the API returns it: the form has to trim the zero tail to be editable.
    quantity: "2.000000000000",
    unitPrice: "100.000000000000",
    currency: "EUR",
    fee: "1.500000000000",
    fxRateToBase: "1",
    note: "first buy",
    includeInTaxes: true,
    amountBase: "201.50",
    remainingQty: "2.000000000000",
    remainingCostBasis: "201.50",
    realizedPnl: null,
    unrealizedPnl: null,
    ...over,
  };
}

function holding(
  symbol: string,
  currentValue: string | null,
  over: {
    assetClass?: HoldingAssetClass;
    closed?: boolean;
    netQuantity?: string;
    lots?: Lot[];
    providerNotFoundSince?: string | null;
  } = {},
): HoldingSummary {
  const {
    assetClass = "crypto",
    closed = false,
    netQuantity = closed ? "0" : "1",
    lots = [],
    providerNotFoundSince = null,
  } = over;
  return {
    holding: {
      id: symbol,
      assetClass,
      symbol,
      label: null,
      nativeCurrency: "EUR",
      isin: null,
      provider: "coingecko",
      providerSymbol: symbol.toLowerCase(),
      linked: currentValue != null,
      providerNotFoundSince,
      active: true,
      lots,
      netQuantity,
      remainingCostBasis: "100.00",
      realizedPnl: "0.00",
      closed,
      createdAt: "2026-01-01T00:00:00Z",
    },
    currentPrice: currentValue == null ? null : "100",
    priceCurrency: "EUR",
    priceAsOf: "2026-07-29",
    priceObservedAt: "2026-07-29T09:00:00Z",
    stale: false,
    currentValue,
    unrealizedPnl: currentValue == null ? null : "0.00",
    unrealizedPnlPct: null,
    realizedPnl: "0.00",
    soldCostBasis: "0.00",
    totalReturn: null,
    weight: null,
  };
}

function summaryOf(holdings: HoldingSummary[]): PortfolioSummary {
  return {
    asOfDate: "2026-07-29",
    holdings,
    totalCostBasis: "1000.00",
    totalValue: "1500.00",
    totalRealizedPnl: "0.00",
    totalUnrealizedPnl: "500.00",
    totalReturn: "500.00",
    totalSoldCostBasis: "0.00",
    unrealizedPnlPct: null,
    realizedPnlPct: null,
    totalReturnPct: null,
    moneyWeightedReturn: {
      value: null,
      annualized: true,
      from: null,
      to: "2026-07-29",
      flowCount: 0,
      terminalValue: null,
      unavailableReason: "no_flows",
    },
    moneyWeightedReturnByClass: {},
    byClass: {},
    anyStale: false,
    anyUnpriced: false,
  };
}

/** Both layouts (mobile list and desktop table) are in the DOM under jsdom, so a visible row is two nodes. */
function rowCount(symbol: string): number {
  return screen.queryAllByText(symbol).length;
}

function isVisible(symbol: string): boolean {
  return rowCount(symbol) > 0;
}

/** The symbols the desktop table lists, top to bottom. The symbol cell is the first one in the tree (the
 *  expander caret is `aria-hidden`) and leads with the symbol, ahead of the label and the asset class. */
function tableOrder(): string[] {
  const [, ...rows] = within(screen.getByRole("table")).getAllByRole("row");
  return rows.map((row) => within(row).getAllByRole("cell")[0].firstElementChild?.textContent ?? "");
}

/** The weight cell (last column) of the row for [symbol]. */
function weightOf(symbol: string): string {
  const row = within(screen.getByRole("table"))
    .getAllByRole("row")
    .find((candidate) => within(candidate).queryByText(symbol) != null);
  if (!row) throw new Error(`no table row for ${symbol}`);
  const cells = within(row).getAllByRole("cell");
  return cells[cells.length - 1].textContent ?? "";
}

function show(holdings: HoldingSummary[]) {
  summaryRef.current = summaryOf(holdings);
  render(<HoldingsTab />);
  return userEvent.setup();
}

const OPEN = holding("BTC", "1200.00");
const SECOND_OPEN = holding("VWCE", "300.00", { assetClass: "etf" });
const CLOSED = holding("DOGE", "0.00", { closed: true });
const DUST = holding("ETH", "0.0000004");
const CLOSED_ETF = holding("IWDA", "0.00", { assetClass: "etf", closed: true });

beforeEach(() => {
  localStorage.clear();
  alertsRef.current = [];
  for (const spy of Object.values(lotSpies)) spy.mockReset();
  for (const spy of Object.values(alertSpies)) spy.mockReset();
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("hiding closed and dust holdings", () => {
  it("leaves both out of the table by default", () => {
    show([OPEN, CLOSED, DUST]);
    expect(isVisible("BTC")).toBe(true);
    expect(isVisible("DOGE")).toBe(false);
    expect(isVisible("ETH")).toBe(false);
  });

  it("discloses what it hid in the holdings count", () => {
    show([OPEN, CLOSED, DUST]);
    expect(screen.getByText("1 holding (+2 closed)")).toBeInTheDocument();
  });

  it("drops the suffix when there is nothing to hide", () => {
    show([OPEN, SECOND_OPEN]);
    expect(screen.getByText("2 holdings")).toBeInTheDocument();
    expect(screen.queryByLabelText("Show closed")).not.toBeInTheDocument();
  });

  it("puts Refresh now in the holdings header, left of Show closed", () => {
    show([OPEN, CLOSED, DUST]);
    const refresh = screen.getByRole("button", { name: "Refresh now" });
    const toggle = screen.getByRole("checkbox", { name: "Show closed" });
    expect(refresh.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("never hides an unpriced open holding — its value is unknown, not small", () => {
    show([OPEN, holding("FUND", null)]);
    expect(isVisible("FUND")).toBe(true);
    expect(screen.getByText("2 holdings")).toBeInTheDocument();
  });

  it("reveals the rows inline when the toggle goes on, and stops counting them as hidden", async () => {
    const user = show([OPEN, CLOSED, DUST]);
    await user.click(screen.getByRole("checkbox", { name: "Show closed" }));
    expect(isVisible("DOGE")).toBe(true);
    expect(isVisible("ETH")).toBe(true);
    expect(screen.getByText("3 holdings")).toBeInTheDocument();
  });

  it("remembers the toggle in this browser across a remount", async () => {
    const user = show([OPEN, CLOSED]);
    await user.click(screen.getByRole("checkbox", { name: "Show closed" }));
    expect(localStorage.getItem("sl.h1.portfolio.holdings.showClosed")).toBe("true");

    cleanup();
    render(<HoldingsTab />);
    expect(isVisible("DOGE")).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Show closed" })).toBeChecked();
  });

  it("keeps the summary cards over every holding, toggle or not", async () => {
    const user = show([OPEN, CLOSED, DUST]);
    // The whole-portfolio total, not the sum of the rows on screen — hiding is display-only.
    expect(screen.getByText("€1,500.00")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show closed" }));
    expect(screen.getByText("€1,500.00")).toBeInTheDocument();
  });

  it("composes with the asset-type filter", async () => {
    const user = show([OPEN, SECOND_OPEN, CLOSED_ETF]);
    await user.selectOptions(screen.getByRole("combobox"), "etf");
    expect(isVisible("VWCE")).toBe(true);
    expect(isVisible("IWDA")).toBe(false);
    expect(isVisible("BTC")).toBe(false);

    await user.click(screen.getByRole("checkbox", { name: "Show closed" }));
    expect(isVisible("IWDA")).toBe(true);
    expect(isVisible("BTC")).toBe(false);
  });

  it("explains an all-closed portfolio instead of showing an empty table", async () => {
    const user = show([CLOSED, DUST]);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText('2 closed holdings are hidden. Turn on "Show closed" to see them.')).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Show closed" }));
    expect(isVisible("DOGE")).toBe(true);
  });

  it("keeps the first-run empty state for a portfolio with no holdings at all", () => {
    show([]);
    expect(screen.getByText(/No holdings yet/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Show closed" })).not.toBeInTheDocument();
  });

  it("translates the toggle and the count", async () => {
    await i18n.changeLanguage("es");
    show([OPEN, CLOSED, DUST]);
    expect(screen.getByText("1 posición (+2 cerradas)")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Mostrar cerradas" })).toBeInTheDocument();
  });
});

describe("a symbol the provider no longer lists", () => {
  it("is flagged on the row with the day it was first missing", () => {
    show([holding("LCWD", "500.00", { assetClass: "etf", providerNotFoundSince: "2026-11-02" }), OPEN]);

    const badges = screen.getAllByText("Not listed by provider");
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0]).toHaveAttribute("title", expect.stringContaining("lcwd"));
    expect(badges[0]).toHaveAttribute("title", expect.stringMatching(/2026/));
  });

  it("is not flagged while the symbol resolves", () => {
    show([OPEN]);

    expect(screen.queryByText("Not listed by provider")).not.toBeInTheDocument();
  });
});

describe("editing a trade", () => {
  const WITH_LOT = holding("BTC", "1200.00", { lots: [lot()] });

  /** Expands the holding and opens the pencil form. Both layouts (mobile card, desktop table) are in the
   *  DOM under jsdom with their own editor state, so driving the first pencil leaves exactly one open form
   *  to query — no index juggling in the assertions. */
  async function openEditForm(user: ReturnType<typeof userEvent.setup>, editLabel = "Edit trade") {
    await user.click(screen.getAllByRole("button", { name: /BTC/ })[0]);
    await user.click(screen.getAllByLabelText(editLabel)[0]);
  }

  it("prefills every field from the lot, trimmed of its stored zero tail", async () => {
    const user = show([WITH_LOT]);
    await openEditForm(user);

    expect(screen.getByRole("combobox")).toHaveValue("BUY");
    expect(screen.getByDisplayValue("2026-02-01")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("100")).toBeInTheDocument();
    expect((screen.getByLabelText("Total price") as HTMLInputElement).value).toBe("200");
    expect(screen.getByDisplayValue("EUR")).toBeInTheDocument();
    expect(screen.getByDisplayValue("1.5")).toBeInTheDocument();
    expect(screen.getByDisplayValue("first buy")).toBeInTheDocument();
  });

  it("warns about a type change without blocking the save", async () => {
    const user = show([WITH_LOT]);
    await openEditForm(user);
    expect(screen.queryByText("You are converting a buy into a sale.")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox"), "SELL");
    expect(screen.getByText("You are converting a buy into a sale.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    // The price field follows the new type, as it does for a freshly registered sale.
    expect(screen.getByText("Sale price")).toBeInTheDocument();
  });

  it("sends the edited values as a whole replacement, type included", async () => {
    const user = show([WITH_LOT]);
    await openEditForm(user);

    const quantity = screen.getByDisplayValue("2");
    await user.clear(quantity);
    await user.type(quantity, "3");
    await user.selectOptions(screen.getByRole("combobox"), "SELL");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(lotSpies.update).toHaveBeenCalledWith({
      holdingId: "BTC",
      lotId: "lot1",
      input: {
        type: "SELL",
        tradedOn: "2026-02-01",
        quantity: "3",
        unitPrice: "100",
        currency: "EUR",
        fee: "1.5",
        note: "first buy",
        includeInTaxes: true,
      },
    });
  });

  it("lets crypto lots be excluded from taxes when editing", async () => {
    const user = show([WITH_LOT]);
    await openEditForm(user);

    const checkbox = screen.getByLabelText("Include in taxes");
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(lotSpies.update).toHaveBeenCalledWith(
      expect.objectContaining({
        holdingId: "BTC",
        lotId: "lot1",
        input: expect.objectContaining({ includeInTaxes: false }),
      }),
    );
  });

  it("keeps the form open and names the conflicting sale when the replay rejects the edit", async () => {
    lotSpies.update.mockRejectedValue({
      response: {
        data: {
          code: "LOT_SELL_EXCEEDS_HOLDINGS",
          message: "The sale exceeds the quantity held on 2026-03-01",
          args: ["2026-03-01"],
        },
      },
    });
    const user = show([WITH_LOT]);
    await openEditForm(user);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      screen.getByText("The sale of 2026-03-01 exceeds the quantity held on that date"),
    ).toBeInTheDocument();
    // Still open, with the values as typed — a rejected edit is usually one field away from valid.
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("translates the form and the conversion notice", async () => {
    await i18n.changeLanguage("es");
    const user = show([WITH_LOT]);
    await openEditForm(user, "Editar operación");

    await user.selectOptions(screen.getByRole("combobox"), "SELL");
    expect(screen.getByText("Estás convirtiendo una compra en una venta.")).toBeInTheDocument();
  });
});

describe("registering a trade with unit or total price", () => {
  async function openCreateForm(user: ReturnType<typeof userEvent.setup>, buttonLabel = "Register buy") {
    await user.click(screen.getAllByRole("button", { name: /BTC/ })[0]);
    await user.click(screen.getAllByRole("button", { name: buttonLabel })[0]);
  }

  it("labels buy creation as Añadir compra in Spanish and Register buy in English", async () => {
    const user = show([OPEN]);
    await openCreateForm(user, "Register buy");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();

    cleanup();
    await i18n.changeLanguage("es");
    const esUser = show([OPEN]);
    await openCreateForm(esUser, "Añadir compra");
    expect(screen.getByText("Añadir compra", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByLabelText("Precio unitario")).toBeInTheDocument();
    expect(screen.getByLabelText("Precio total")).toBeInTheDocument();
  });

  it("calculates total price from quantity and unit price", async () => {
    const user = show([OPEN]);
    await openCreateForm(user);

    await user.type(screen.getByLabelText("Quantity"), "2.5");
    await user.type(screen.getByLabelText("Unit price"), "400");

    expect((screen.getByLabelText("Total price") as HTMLInputElement).value).toBe("1000");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(lotSpies.add).toHaveBeenCalledWith({
      holdingId: "BTC",
      input: expect.objectContaining({
        type: "BUY",
        quantity: "2.5",
        unitPrice: "400",
      }),
    });
  });

  it("calculates unit price from quantity and total price, capped at 12 decimals without mutating total", async () => {
    const user = show([OPEN]);
    await openCreateForm(user);

    await user.type(screen.getByLabelText("Quantity"), "3");
    await user.type(screen.getByLabelText("Total price"), "100");

    expect((screen.getByLabelText("Unit price") as HTMLInputElement).value).toBe("33.333333333333");
    expect((screen.getByLabelText("Total price") as HTMLInputElement).value).toBe("100");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(lotSpies.add).toHaveBeenCalledWith({
      holdingId: "BTC",
      input: expect.objectContaining({
        type: "BUY",
        quantity: "3",
        unitPrice: "33.333333333333",
      }),
    });
  });

  it("recalculates whichever price field was not edited last when quantity changes", async () => {
    const user = show([OPEN]);
    await openCreateForm(user);

    const qty = screen.getByLabelText("Quantity") as HTMLInputElement;
    const unit = screen.getByLabelText("Unit price") as HTMLInputElement;
    const total = screen.getByLabelText("Total price") as HTMLInputElement;

    // Anchor = total: changing quantity keeps total fixed and updates unit price.
    await user.type(qty, "2");
    await user.type(total, "500");
    expect(unit.value).toBe("250");

    await user.clear(qty);
    expect(unit.value).toBe("");
    expect(total.value).toBe("500");

    await user.type(qty, "4");
    expect(unit.value).toBe("125");
    expect(total.value).toBe("500");

    // Switching to editing unit price flips anchor = unit: changing quantity updates total.
    await user.clear(unit);
    await user.type(unit, "200");
    expect(total.value).toBe("800");

    await user.clear(qty);
    await user.type(qty, "3");
    expect(unit.value).toBe("200");
    expect(total.value).toBe("600");
  });

  it("guards against zero quantity without producing NaN or Infinity, and works for sales", async () => {
    const user = show([OPEN]);
    await openCreateForm(user, "Register sale");

    const qty = screen.getByLabelText("Quantity") as HTMLInputElement;
    const salePrice = screen.getByLabelText("Sale price") as HTMLInputElement;
    const total = screen.getByLabelText("Total price") as HTMLInputElement;

    await user.type(qty, "0");
    await user.type(total, "250");
    expect(salePrice.value).toBe("");

    await user.clear(qty);
    await user.type(qty, "0.5");
    expect(salePrice.value).toBe("500");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(lotSpies.add).toHaveBeenCalledWith({
      holdingId: "BTC",
      input: expect.objectContaining({
        type: "SELL",
        quantity: "0.5",
        unitPrice: "500",
      }),
    });
  });

  it("calculates quantity from unit price and total price, guarding zero unit price", async () => {
    const user = show([OPEN]);
    await openCreateForm(user);

    const qty = screen.getByLabelText("Quantity") as HTMLInputElement;
    const unit = screen.getByLabelText("Unit price") as HTMLInputElement;
    const total = screen.getByLabelText("Total price") as HTMLInputElement;

    await user.type(unit, "0");
    await user.type(total, "500");
    expect(qty.value).toBe("");

    await user.clear(unit);
    await user.type(unit, "50000");
    expect(qty.value).toBe("0.01");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(lotSpies.add).toHaveBeenCalledWith({
      holdingId: "BTC",
      input: expect.objectContaining({
        type: "BUY",
        quantity: "0.01",
        unitPrice: "50000",
      }),
    });
  });
});

describe("sorting by column", () => {
  const BTC = holding("BTC", "1200.00");
  const ADA = holding("ADA", "300.00");
  const ETH = holding("ETH", "600.00");

  it("keeps the order the server sent until a column is picked", () => {
    show([BTC, ADA, ETH]);
    expect(tableOrder()).toEqual(["BTC", "ADA", "ETH"]);
  });

  it("sorts on the biggest value first, and flips on a second click", async () => {
    const user = show([BTC, ADA, ETH]);
    await user.click(screen.getByRole("button", { name: "Current value" }));
    expect(tableOrder()).toEqual(["BTC", "ETH", "ADA"]);

    await user.click(screen.getByRole("button", { name: "Current value" }));
    expect(tableOrder()).toEqual(["ADA", "ETH", "BTC"]);
  });

  it("opens the symbol column A→Z instead", async () => {
    const user = show([BTC, ADA, ETH]);
    await user.click(screen.getByRole("button", { name: "Symbol" }));
    expect(tableOrder()).toEqual(["ADA", "BTC", "ETH"]);
  });

  it("sorts by weight, which the backend never sends as a column of its own", async () => {
    const user = show([ADA, BTC, ETH]);
    await user.click(screen.getByRole("button", { name: "Weight" }));
    expect(tableOrder()).toEqual(["BTC", "ETH", "ADA"]);
  });

  it("leaves an unpriced holding at the bottom whichever way the column points", async () => {
    const user = show([BTC, holding("FUND", null), ADA]);
    await user.click(screen.getByRole("button", { name: "Current value" }));
    expect(tableOrder().at(-1)).toBe("FUND");

    await user.click(screen.getByRole("button", { name: "Current value" }));
    expect(tableOrder().at(-1)).toBe("FUND");
  });

  it("states the sorted column and its direction for assistive tech", async () => {
    const user = show([BTC, ADA]);
    expect(screen.getByRole("columnheader", { name: "Current value" })).toHaveAttribute("aria-sort", "none");

    await user.click(screen.getByRole("button", { name: "Current value" }));
    expect(screen.getByRole("columnheader", { name: "Current value" })).toHaveAttribute("aria-sort", "descending");
    // Picking another column releases the first one.
    await user.click(screen.getByRole("button", { name: "Symbol" }));
    expect(screen.getByRole("columnheader", { name: "Current value" })).toHaveAttribute("aria-sort", "none");
    expect(screen.getByRole("columnheader", { name: "Symbol" })).toHaveAttribute("aria-sort", "ascending");
  });

  it("survives the asset-type filter without losing the column", async () => {
    const user = show([BTC, SECOND_OPEN, ADA]);
    await user.click(screen.getByRole("button", { name: "Current value" }));
    await user.selectOptions(screen.getByRole("combobox"), "crypto");
    expect(tableOrder()).toEqual(["BTC", "ADA"]);
  });

  it("remembers the column and the asset-type filter after leaving the tab and coming back", async () => {
    const user = show([BTC, SECOND_OPEN, ADA]);
    await user.click(screen.getByRole("button", { name: "Current value" }));
    await user.selectOptions(screen.getByRole("combobox"), "crypto");

    cleanup();
    render(<HoldingsTab />);
    expect(screen.getByRole("combobox")).toHaveValue("crypto");
    expect(tableOrder()).toEqual(["BTC", "ADA"]);
  });

  it("shows everything again when the remembered asset type is no longer held", async () => {
    const user = show([BTC, SECOND_OPEN]);
    await user.selectOptions(screen.getByRole("combobox"), "etf");

    cleanup();
    show([BTC, ADA]);
    expect(tableOrder()).toEqual(["BTC", "ADA"]);
  });

  it("translates the header tooltips", async () => {
    await i18n.changeLanguage("es");
    show([BTC, ADA]);
    expect(screen.getByRole("button", { name: "Peso" })).toHaveAttribute("title", "Ordenar por Peso");
  });
});

describe("the weight column", () => {
  it("gives each holding its share of the portfolio", () => {
    show([holding("BTC", "1200.00"), holding("VWCE", "300.00", { assetClass: "etf" })]);
    expect(weightOf("BTC")).toBe("80.0%");
    expect(weightOf("VWCE")).toBe("20.0%");
  });

  it("re-bases on the asset type being filtered, so the column still adds up to 100 %", async () => {
    const user = show([holding("BTC", "1200.00"), holding("VWCE", "300.00", { assetClass: "etf" })]);
    await user.selectOptions(screen.getByRole("combobox"), "etf");
    expect(weightOf("VWCE")).toBe("100.0%");
  });

  it("leaves an unpriced holding without a weight, and out of everyone else's denominator", () => {
    show([holding("BTC", "900.00"), holding("ETH", "300.00"), holding("FUND", null)]);
    expect(weightOf("FUND")).toBe("—");
    expect(weightOf("BTC")).toBe("75.0%");
  });
});

describe("price alerts UI gating and modal/drawer flows", () => {
  it("hides all alert controls when Telegram is inactive", () => {
    summaryRef.current = { ...summaryOf([OPEN]), telegramActive: false, activeAlertCount: 2 };
    render(<HoldingsTab />);
    expect(screen.queryByRole("button", { name: /active alert/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Price alerts for BTC/i })).toBeNull();
  });

  it("shows bell badge, header counter, creates an alert via shortcuts, and opens drawer", async () => {
    const sui = {
      ...holding("SUI", "210.00", { netQuantity: "100" }),
      currentPrice: "2.10",
      priceCurrency: "USD",
      averageCostPriceCurrency: "2.50",
      activeAlertCount: 1,
      refreshCadence: { unit: "HOURS" as const, interval: 1, weekdaysOnly: false, dailyTime: null, includesNightlyClose: false },
    };
    alertsRef.current = [
      {
        id: "a1",
        holdingId: "SUI",
        symbol: "SUI",
        label: null,
        assetClass: "crypto",
        currency: "USD",
        direction: "ABOVE",
        threshold: "2.80",
        currentPrice: "2.10",
        status: "ACTIVE",
        note: "take profit",
        expiresAt: "2026-10-27T21:59:59Z",
        firedAt: null,
        firedPrice: null,
        firedPriceAsOf: null,
        cancelledAt: null,
        cancelReason: null,
        deliveryAttempts: 0,
        deliveryLastAttemptAt: null,
        deliverySentAt: null,
        deliveryLastError: null,
        deliveryExhausted: false,
        createdByEmail: "owner@example.com",
        createdAt: "2026-07-29T09:00:00Z",
      },
      {
        id: "a2",
        holdingId: "SUI",
        symbol: "SUI",
        label: null,
        assetClass: "crypto",
        currency: "USD",
        direction: "BELOW",
        threshold: "1.90",
        currentPrice: "2.10",
        status: "FIRED",
        note: null,
        expiresAt: null,
        firedAt: "2026-07-28T10:00:00Z",
        firedPrice: "1.88",
        firedPriceAsOf: "2026-07-28T09:55:00Z",
        cancelledAt: null,
        cancelReason: null,
        deliveryAttempts: 1,
        deliveryLastAttemptAt: "2026-07-28T10:00:01Z",
        deliverySentAt: "2026-07-28T10:00:01Z",
        deliveryLastError: null,
        deliveryExhausted: false,
        createdByEmail: "owner@example.com",
        createdAt: "2026-07-20T09:00:00Z",
      },
    ];
    summaryRef.current = {
      ...summaryOf([sui]),
      telegramActive: true,
      activeAlertCount: 1,
      displayTimezone: "Europe/Madrid",
    };
    render(<HoldingsTab />);
    const user = userEvent.setup();

    // Open modal from row bell (table + mobile both render a bell; click first)
    await user.click(screen.getAllByRole("button", { name: /Price alerts for SUI \(1 active\)/i })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Checked every hour; moves between checks are not seen/i)).toBeTruthy();

    // "Back to my cost" fills 2.50 and infers ABOVE
    await user.click(within(dialog).getByRole("button", { name: /Back to my cost/i }));
    expect(within(dialog).getByLabelText(/Target price/i)).toHaveValue(2.5);
    expect(within(dialog).getByText(/rises to/i)).toBeTruthy();

    // Submit form
    await user.type(within(dialog).getByLabelText(/Note/i), "break even");
    await user.click(within(dialog).getByRole("button", { name: /Save alert/i }));
    expect(alertSpies.create).toHaveBeenCalledWith(
      expect.objectContaining({
        holdingId: "SUI",
        threshold: "2.50",
        expectedDirection: "ABOVE",
        expiryPreset: "DAYS_90",
        note: "break even",
      }),
    );

    // Open drawer from header counter
    await user.click(screen.getByRole("button", { name: /1 active alert/i }));
    const drawer = screen.getByRole("dialog", { name: /Price alerts/i });
    expect(within(drawer).getByText(/Sent on Telegram/i)).toBeTruthy();
    await user.click(within(drawer).getByRole("button", { name: /Cancel alert/i }));
    expect(alertSpies.cancel).toHaveBeenCalledWith("a1");
  });

  it("shows compact \"Alerts\" label when active alert count is zero", () => {
    summaryRef.current = { ...summaryOf([OPEN]), telegramActive: true, activeAlertCount: 0 };
    render(<HoldingsTab />);
    expect(screen.getByRole("button", { name: /^Alerts$/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /0 active alert/i })).toBeNull();
  });

  it("caps unit cost decimals to current price, formats quantities, preserves tooltips, and keeps modal shortcut aligned", async () => {
    const user = userEvent.setup();
    const adaBase = holding("ADA", "3104.50", { netQuantity: "1261.99" });
    const aboveUnit = {
      ...adaBase,
      holding: { ...adaBase.holding, remainingCostBasis: "1000.00" },
      currentPrice: "2.46",
      priceCurrency: "EUR",
      averageCostPriceCurrency: "0.792399305858",
      activeAlertCount: 0,
    };
    const xrpBase = holding("XRP", "3.41", { netQuantity: "25.08968" });
    const subUnit = {
      ...xrpBase,
      holding: { ...xrpBase.holding, remainingCostBasis: "19.8810450157" },
      currentPrice: "0.135768",
      priceCurrency: "EUR",
      averageCostPriceCurrency: "0.792399305858",
      activeAlertCount: 1,
    };
    const btcBase = holding("BTC", "12544.84", { netQuantity: "0.2508968" });
    const fractional = {
      ...btcBase,
      holding: { ...btcBase.holding, remainingCostBasis: "11290.36" },
      currentPrice: "50000.00",
      priceCurrency: "EUR",
      averageCostPriceCurrency: "45000.01594280995",
      activeAlertCount: 0,
    };
    summaryRef.current = { ...summaryOf([aboveUnit, subUnit, fractional]), telegramActive: true, activeAlertCount: 1 };
    render(<HoldingsTab />);

    expect(screen.getAllByText(/cost €0\.79$/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/cost €0\.792399$/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTitle(/€0\.792399305858/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("1,261.99").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("0.250897").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTitle("0.2508968").length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getAllByRole("button", { name: /Price alerts for ADA/i })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("€0.79")).toBeTruthy();
    expect(within(dialog).getByTitle("€0.792399305858")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: /Back to my cost/i }));
    expect((within(dialog).getByLabelText(/Target price/i) as HTMLInputElement).value).toBe("0.79");
  });

  it("fits worst-case 12-decimal costs, 6-figure amounts, long ETF names, and 2-digit alert badges at 1024..1920 px", () => {
    const vwceBase = holding("VWCE", "249625.04", { netQuantity: "11467.1802", assetClass: "etf" });
    const shibxBase = holding("SHIBX", "123456.78", { netQuantity: "47345.09961758697" });
    const worstCase = [
      {
        ...vwceBase,
        holding: {
          ...vwceBase.holding,
          label: "Vanguard FTSE All-World UCITS ETF USD Distributing Acc",
          remainingCostBasis: "1247541.930129",
        },
        currentPrice: "129.82",
        priceCurrency: "EUR",
        averageCostPriceCurrency: "108.792399305858",
        unrealizedPnl: "+144641.00",
        unrealizedPnlPct: "0.425",
        realizedPnl: "+18860.53",
        weight: "0.509",
        activeAlertCount: 12,
      },
      {
        ...shibxBase,
        holding: {
          ...shibxBase.holding,
          label: "Very Long Multi-Chain Liquidity Protocol Token Index",
          remainingCostBasis: "0.467606",
        },
        currentPrice: "0.00001234",
        priceCurrency: "EUR",
        averageCostPriceCurrency: "0.000009876543",
        unrealizedPnl: "+23456.78",
        unrealizedPnlPct: "0.234",
        realizedPnl: "+4567.89",
        weight: "0.251",
        activeAlertCount: 14,
      },
    ];
    summaryRef.current = { ...summaryOf(worstCase), telegramActive: true, activeAlertCount: 26 };
    render(<HoldingsTab />);

    const table = screen.getByRole("table");
    const wrapper = table.parentElement as HTMLElement;
    const widths = [1024, 1280, 1440, 1920];
    for (const width of widths) {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
      window.dispatchEvent(new Event("resize"));
      expect(table.scrollWidth).toBe(wrapper.clientWidth);
    }

    const bellHeader = table.querySelector("thead th:last-child") as HTMLElement;
    expect(bellHeader.className).toContain("w-10");
    expect(bellHeader.querySelector(".sr-only")?.textContent).toBe("Price alerts");
    expect(bellHeader.querySelector(":not(.sr-only)")).toBeNull();
    const symbolHeader = table.querySelectorAll("thead th")[1] as HTMLElement;
    expect(symbolHeader.className).toContain("w-full");
    const qtyCell = table.querySelector("tbody tr td:nth-child(3)") as HTMLElement;
    expect(qtyCell.className).toContain("whitespace-nowrap");
    expect(screen.getAllByText("12").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/cost €108\.79$/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/cost €0\.00000988$/).length).toBeGreaterThanOrEqual(1);
  });
});
