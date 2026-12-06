package com.sephilabs.sharedledger.portfolio

import com.sephilabs.sharedledger.common.Money
import com.sephilabs.sharedledger.config.AppProperties
import com.sephilabs.sharedledger.notification.TelegramSettingsRepository
import com.sephilabs.sharedledger.portfolio.alert.AlertStatus
import com.sephilabs.sharedledger.portfolio.alert.PriceAlertRepository
import com.sephilabs.sharedledger.portfolio.alert.RefreshCadenceDescriptor
import com.sephilabs.sharedledger.portfolio.price.FxRateRepository
import com.sephilabs.sharedledger.portfolio.price.PricePointRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode
import java.time.LocalDate
import java.util.UUID

@Service
class PortfolioValuationService(
    private val holdings: HoldingRepository,
    private val lots: HoldingLotRepository,
    private val prices: PricePointRepository,
    private val fxRates: FxRateRepository,
    private val holdingService: HoldingService,
    private val valuations: HoldingValuationRepository,
    private val priceAlerts: PriceAlertRepository,
    private val telegramSettings: TelegramSettingsRepository,
    private val props: AppProperties,
) {

    private val baseCurrency: String get() = props.portfolio.baseCurrency
    private val costMethod get() = props.portfolio.costMethod

    @Transactional(readOnly = true)
    fun summary(householdId: UUID): PortfolioSummaryDto {
        val today = LocalDate.now()
        val all = holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId)
        val lotsByHolding = lotsByHolding(all)

        data class Row(
            val holding: Holding,
            val state: PortfolioValuationCalculator.LedgerState,
            val entries: List<PortfolioValuationCalculator.LedgerEntry>,
            val price: PortfolioValuationCalculator.PriceInput?,
            val result: PortfolioValuationCalculator.HoldingValuationResult,
        )

        val results = all.map { holding ->
            val entries = (lotsByHolding[holding.id] ?: emptyList()).map { it.toEntry() }
            val state = PortfolioValuationCalculator.replay(entries, costMethod)
            val price = priceFor(holding, today)
            Row(
                holding, state, entries, price,
                PortfolioValuationCalculator.value(state, price, today, props.portfolio.stalePriceThresholdDays),
            )
        }

        val pricedValues = results
            .mapNotNull { row -> row.result.currentValueBase?.let { row.holding.id to it } }
            .toMap()
        val weights = PortfolioValuationCalculator.weights(pricedValues)

        val telegramActive = telegramSettings.findByHouseholdId(householdId)
            ?.let { it.active && it.isDeliverable() } == true
        val now = java.time.Instant.now()
        val activeAlertsByHolding = if (telegramActive) {
            priceAlerts.findAllByHouseholdIdOrderByCreatedAtDesc(householdId)
                .filter { it.status == AlertStatus.ACTIVE && (it.expiresAt == null || it.expiresAt!!.isAfter(now)) }
                .groupingBy { it.holdingId }
                .eachCount()
        } else {
            emptyMap()
        }
        val totalActiveAlerts = activeAlertsByHolding.values.sum()

        val holdingDtos = results.map { row ->
            HoldingSummaryDto(
                holding = withLotUnrealized(holdingService.toDto(row.holding), row.price),
                currentPrice = row.price?.price,
                priceCurrency = row.price?.currency,
                priceAsOf = row.result.priceAsOf,
                // Read off the same price the valuation used, so the row's age and its
                // price can never disagree. Null exactly when unpriced, like currentPrice.
                priceObservedAt = row.price?.observedAt,
                stale = row.result.stale,
                currentValue = row.result.currentValueBase,
                unrealizedPnl = row.result.unrealizedPnlAbs,
                unrealizedPnlPct = row.result.unrealizedPnlPct,
                realizedPnl = row.result.realizedPnlBase,
                soldCostBasis = row.result.soldCostBasisBase,
                totalReturn = row.result.totalReturnBase,
                weight = weights[row.holding.id],
                averageCostPriceCurrency = averageCostInPriceCurrency(
                    row.holding, lotsByHolding[row.holding.id].orEmpty(), row.entries, row.state, row.price, today,
                ),
                refreshCadence = RefreshCadenceDescriptor.forHolding(row.holding, props),
                activeAlertCount = activeAlertsByHolding[row.holding.id] ?: 0,
            )
        }

        val totalCostBasis = Money.normalize(results.fold(BigDecimal.ZERO) { acc, row -> acc + row.result.remainingCostBasisBase })
        val totalSoldCostBasis = Money.normalize(results.fold(BigDecimal.ZERO) { acc, row -> acc + row.result.soldCostBasisBase })
        val totalValue = Money.normalize(pricedValues.values.fold(BigDecimal.ZERO, BigDecimal::add))
        val totalRealized = Money.normalize(results.fold(BigDecimal.ZERO) { acc, row -> acc + row.result.realizedPnlBase })
        val anyUnpriced = results.any { it.result.currentValueBase == null }
        val totalUnrealized =
            if (results.any { it.result.unrealizedPnlAbs != null }) {
                Money.normalize(results.fold(BigDecimal.ZERO) { acc, row -> acc + (row.result.unrealizedPnlAbs ?: BigDecimal.ZERO) })
            } else {
                null
            }

        val byClass = results
            .groupBy { ASSET_CLASS_TO_SNAPSHOT_CODE.getValue(it.holding.assetClass) }
            .mapValues { (_, rows) ->
                Money.normalize(rows.fold(BigDecimal.ZERO) { acc, row -> acc + (row.result.currentValueBase ?: BigDecimal.ZERO) })
            }

        val totalReturn = totalUnrealized?.let { Money.normalize(totalRealized.add(it)) }
        return PortfolioSummaryDto(
            asOfDate = today,
            holdings = holdingDtos,
            totalCostBasis = totalCostBasis,
            totalValue = totalValue,
            totalRealizedPnl = totalRealized,
            totalUnrealizedPnl = totalUnrealized,
            totalReturn = totalReturn,
            totalSoldCostBasis = totalSoldCostBasis,
            // Each percentage over its own denominator: unrealized over the open-lots cost basis,
            // realized over the sold-lots cost basis, total return over all capital deployed.
            unrealizedPnlPct = PortfolioValuationCalculator.fraction(totalUnrealized, totalCostBasis),
            realizedPnlPct = PortfolioValuationCalculator.fraction(totalRealized, totalSoldCostBasis),
            totalReturnPct = PortfolioValuationCalculator.fraction(totalReturn, totalCostBasis.add(totalSoldCostBasis)),
            moneyWeightedReturn = moneyWeightedReturn(lotsByHolding.values.flatten(), totalValue, anyUnpriced, today),
            // Per class over that class's own lots and value: an unpriced holding only
            // blocks its own class (and the portfolio-wide figure), not the others.
            moneyWeightedReturnByClass = results
                .groupBy { it.holding.assetClass }
                .mapValues { (_, rows) ->
                    moneyWeightedReturn(
                        lots = rows.flatMap { lotsByHolding[it.holding.id] ?: emptyList() },
                        terminalValue = Money.normalize(
                            rows.fold(BigDecimal.ZERO) { acc, row -> acc + (row.result.currentValueBase ?: BigDecimal.ZERO) },
                        ),
                        anyUnpriced = rows.any { it.result.currentValueBase == null },
                        asOf = today,
                    )
                },
            byClass = byClass,
            anyStale = results.any { it.result.stale },
            anyUnpriced = anyUnpriced,
            telegramActive = telegramActive,
            activeAlertCount = totalActiveAlerts,
            displayTimezone = props.displayZoneId().id,
        )
    }

    /** Values the portfolio at an arbitrary date: the ledger is replayed up to it (net quantity is
     *  date-dependent) and priced with the last price and FX rate <= that date. Used for snapshot prefill.
     *  When [onlyTaxIncluded] is true, lots marked excluded from taxes are ignored before replaying. */
    @Transactional(readOnly = true)
    fun valuationAt(householdId: UUID, date: LocalDate, onlyTaxIncluded: Boolean = false): PortfolioValuationDto {
        val all = holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId).filter { it.active }
        val lotsByHolding = lotsByHolding(all)

        val rows = all.mapNotNull { holding ->
            val entries = (lotsByHolding[holding.id] ?: emptyList())
                .filter { !onlyTaxIncluded || it.includeInTaxes }
                .map { it.toEntry() }
                .filter { !it.tradedOn.isAfter(date) }
            if (entries.isEmpty()) return@mapNotNull null
            val netQty = PortfolioValuationCalculator.replay(entries, costMethod, upTo = date).netQuantity
            // Positions fully closed by this date (or oversold under a partial tax filter) hold nothing worth freezing.
            if (netQty.signum() <= 0) return@mapNotNull null
            val price = priceFor(holding, date)
            val value =
                if (price == null) BigDecimal.ZERO.setScale(Money.SCALE)
                else Money.normalize(
                    netQty.multiply(price.price, MathContext.DECIMAL64)
                        .multiply(price.fxToBase, MathContext.DECIMAL64)
                )
            HoldingValuationRowDto(
                holdingId = holding.id,
                assetClass = holding.assetClass,
                symbol = holding.symbol,
                label = holding.label,
                quantity = netQty,
                unitPrice = price?.price,
                priceCurrency = price?.currency,
                priceAsOf = price?.priceDate,
                fxRate = price?.fxToBase,
                valueBase = value,
                stale = price == null || price.priceDate.isBefore(date.minusDays(props.portfolio.stalePriceThresholdDays)),
            )
        }

        val byClass = rows
            .groupBy { ASSET_CLASS_TO_SNAPSHOT_CODE.getValue(it.assetClass) }
            .mapValues { (_, classRows) ->
                Money.normalize(classRows.fold(BigDecimal.ZERO) { acc, r -> acc + r.valueBase })
            }

        return PortfolioValuationDto(
            date = date,
            byClass = byClass,
            holdings = rows,
            anyStale = rows.any { it.stale },
        )
    }

    @Transactional(readOnly = true)
    fun evolution(
        householdId: UUID,
        from: LocalDate?,
        to: LocalDate?,
        assetClass: HoldingAssetClass? = null,
        holdingId: UUID? = null,
    ): PortfolioEvolutionDto = evolutionSeries(householdId, from, to, assetClass, holdingId, daily = false)

    /** TWR per calendar month and per year over the whole history, chained from a daily (never sampled) curve so
     *  month boundaries are exact. A month in which nothing was held yet is null, not 0 %. */
    @Transactional(readOnly = true)
    fun monthlyReturns(
        householdId: UUID,
        assetClass: HoldingAssetClass? = null,
        holdingId: UUID? = null,
    ): MonthlyReturnsDto {
        val points = evolutionSeries(householdId, null, null, assetClass, holdingId, daily = true).points
        val months = mutableListOf<MonthlyReturnDto>()
        val years = mutableListOf<YearlyReturnDto>()
        var monthStartFactor = BigDecimal.ONE
        var yearStartFactor = BigDecimal.ONE
        var yearHeld = false
        val byMonth = points.groupBy { java.time.YearMonth.from(it.date) }
        for ((month, monthPoints) in byMonth) {
            val endFactor = BigDecimal.ONE.add(monthPoints.last().twrPct)
            // Held at some point of the month, or carried in from the previous month-end.
            val held = monthPoints.any { it.value.signum() > 0 }
            months += MonthlyReturnDto(
                month.year, month.monthValue,
                if (held) ratio(endFactor, monthStartFactor) else null,
            )
            yearHeld = yearHeld || held
            if (month.monthValue == 12 || month == byMonth.keys.last()) {
                years += YearlyReturnDto(month.year, if (yearHeld) ratio(endFactor, yearStartFactor) else null)
                yearStartFactor = endFactor
                yearHeld = false
            }
            monthStartFactor = endFactor
        }
        return MonthlyReturnsDto(months, years)
    }

    private fun ratio(end: BigDecimal, start: BigDecimal): BigDecimal? =
        if (start.signum() <= 0) null
        else end.divide(start, MathContext.DECIMAL64).subtract(BigDecimal.ONE)
            .setScale(PortfolioValuationCalculator.FRACTION_SCALE, RoundingMode.HALF_EVEN)

    /** Signed base-currency cash flows (BUY +cost, SELL −proceeds) of the active holdings in scope, by trade date.
     *  What-if benchmark replays these same flows into an index. */
    @Transactional(readOnly = true)
    fun cashFlows(
        householdId: UUID,
        assetClass: HoldingAssetClass? = null,
        holdingId: UUID? = null,
        includeFees: Boolean = true,
        onlyTaxIncluded: Boolean = false,
    ): List<Pair<LocalDate, BigDecimal>> {
        val all = holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId)
            .filter { it.active }
            .filter { assetClass == null || it.assetClass == assetClass }
            .filter { holdingId == null || it.id == holdingId }
        return lotsByHolding(all).values.flatten()
            .filter { !onlyTaxIncluded || it.includeInTaxes }
            .map { it.tradedOn to cashFlowBase(it.toEntry(), includeFees) }
            .sortedBy { it.first }
    }

    private fun evolutionSeries(
        householdId: UUID,
        from: LocalDate?,
        to: LocalDate?,
        assetClass: HoldingAssetClass?,
        holdingId: UUID?,
        daily: Boolean,
    ): PortfolioEvolutionDto {
        val all = holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId)
            .filter { it.active }
            .filter { assetClass == null || it.assetClass == assetClass }
            .filter { holdingId == null || it.id == holdingId }
        val lotsByHolding = lotsByHolding(all)
        val allLots = lotsByHolding.values.flatten()
        if (allLots.isEmpty()) return PortfolioEvolutionDto(emptyList())

        val end = to ?: LocalDate.now()
        val start = from ?: allLots.minOf { it.tradedOn }
        if (start.isAfter(end)) return PortfolioEvolutionDto(emptyList())

        // One in-memory forward-fill cursor per holding and per foreign currency.
        val priceSeries = all.mapNotNull { holding ->
            val provider = holding.provider ?: return@mapNotNull null
            val providerSymbol = holding.providerSymbol ?: return@mapNotNull null
            val currency = priceCurrencyFor(holding)
            val head = prices.findFirstByProviderAndProviderSymbolAndCurrencyAndPriceDateLessThanEqualOrderByPriceDateDesc(
                provider.name, providerSymbol, currency, start.minusDays(1),
            )
            val range = prices.findAllByProviderAndProviderSymbolAndCurrencyAndPriceDateBetweenOrderByPriceDateAsc(
                provider.name, providerSymbol, currency, start, end,
            )
            holding.id to ForwardFill(
                (listOfNotNull(head) + range).map { it.priceDate to it.price },
            )
        }.toMap()
        val fxSeries = all
            .map { priceCurrencyFor(it) }
            .filter { it != baseCurrency }
            .distinct()
            .associateWith { currency -> fxForwardFill(currency, start, end) }

        val entriesByHolding = all.associate { holding ->
            holding.id to (lotsByHolding[holding.id] ?: emptyList()).map { it.toEntry() }
        }

        val sampleDates = if (daily) {
            generateSequence(start) { it.plusDays(1) }.takeWhile { !it.isAfter(end) }.toList()
        } else {
            buildSampleDates(start, end)
        }

        // Running TWR state chained across the sample dates (see the per-point comment).
        var prevValue: BigDecimal? = null
        var prevCumFlow = BigDecimal.ZERO
        var twrFactor = BigDecimal.ONE

        val points = sampleDates
            .map { date ->
                var value = BigDecimal.ZERO
                var invested = BigDecimal.ZERO
                var realized = BigDecimal.ZERO
                var unrealized = BigDecimal.ZERO
                // Net external cash flow into the filtered portfolio up to this date
                // (BUY = +cost, SELL = −proceeds, in base). Assumes priced holdings, in
                // line with `value`; TWR chains the same daily valuation below.
                var cumFlow = BigDecimal.ZERO
                var unitPrice: BigDecimal? = null
                var avgCost: BigDecimal? = null
                for (holding in all) {
                    if (holdingId != null) unitPrice = basePriceAt(holding, date, priceSeries, fxSeries)
                    val entries = entriesByHolding.getValue(holding.id).filter { !it.tradedOn.isAfter(date) }
                    if (entries.isEmpty()) continue
                    cumFlow = entries.fold(cumFlow) { acc, e -> acc.add(cashFlowBase(e), MathContext.DECIMAL64) }
                    val state = PortfolioValuationCalculator.replay(entries, costMethod, upTo = date)
                    // "Invested" is the remaining cost basis, so it steps down on sells.
                    invested += state.remainingCostBasisBase
                    realized += state.realizedPnlBase
                    if (state.netQuantity.signum() == 0) continue
                    if (holdingId != null) {
                        avgCost = state.remainingCostBasisBase.divide(state.netQuantity, MathContext.DECIMAL64)
                    }
                    val basePrice = basePriceAt(holding, date, priceSeries, fxSeries) ?: continue
                    val holdingValue = state.netQuantity.multiply(basePrice, MathContext.DECIMAL64)
                    value += holdingValue
                    // Only priced holdings contribute: unpriced ones would fake a full loss.
                    unrealized += holdingValue.subtract(state.remainingCostBasisBase, MathContext.DECIMAL64)
                }

                // Chain this segment's return with the cash flow since the previous sample
                // excluded: r = (Vₑ − F) / Vₛ. The base re-anchors whenever the prior value
                // is ≤ 0 — an unfunded range start, or a position fully sold then re-bought.
                val segmentFlow = cumFlow.subtract(prevCumFlow, MathContext.DECIMAL64)
                val prev = prevValue
                if (prev != null && prev.signum() > 0) {
                    val factor = value.subtract(segmentFlow, MathContext.DECIMAL64)
                        .divide(prev, MathContext.DECIMAL64)
                    if (factor.signum() > 0) twrFactor = twrFactor.multiply(factor, MathContext.DECIMAL64)
                }
                prevValue = value
                prevCumFlow = cumFlow

                PortfolioEvolutionPointDto(
                    date,
                    Money.normalize(value),
                    Money.normalize(invested),
                    Money.normalize(realized),
                    Money.normalize(unrealized),
                    twrFactor.subtract(BigDecimal.ONE)
                        .setScale(PortfolioValuationCalculator.FRACTION_SCALE, RoundingMode.HALF_EVEN),
                    unitPrice = unitPrice?.round(MathContext(10))?.stripTrailingZeros(),
                    avgCost = avgCost?.round(MathContext(10))?.stripTrailingZeros(),
                )
            }

        return PortfolioEvolutionDto(points)
    }

    /** Forward-filled market price per unit at [date], converted to base; null when unpriced or FX is missing. */
    private fun basePriceAt(
        holding: Holding,
        date: LocalDate,
        priceSeries: Map<UUID, ForwardFill>,
        fxSeries: Map<String, ForwardFill>,
    ): BigDecimal? {
        val price = priceSeries[holding.id]?.at(date) ?: return null
        val currency = priceCurrencyFor(holding)
        val fx = if (currency == baseCurrency) BigDecimal.ONE else fxSeries[currency]?.at(date) ?: return null
        return price.multiply(fx, MathContext.DECIMAL64)
    }

    /** The sample dates the [evolution] TWR curve would produce for the same filters, or null when there is no
     *  curve. Benchmark overlays call this so their X axis and 0 %-anchor line up exactly with the TWR curve. */
    @Transactional(readOnly = true)
    fun sampleWindow(
        householdId: UUID,
        from: LocalDate?,
        to: LocalDate?,
        assetClass: HoldingAssetClass? = null,
        holdingId: UUID? = null,
    ): List<LocalDate>? {
        val all = holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId)
            .filter { it.active }
            .filter { assetClass == null || it.assetClass == assetClass }
            .filter { holdingId == null || it.id == holdingId }
        val allLots = lotsByHolding(all).values.flatten()
        if (allLots.isEmpty()) return null
        val end = to ?: LocalDate.now()
        val start = from ?: allLots.minOf { it.tradedOn }
        if (start.isAfter(end)) return null
        return buildSampleDates(start, end)
    }

    /** Adaptive sampling that keeps long ("all time") ranges light: daily up to MAX_EVOLUTION_POINTS points,
     *  then every stepDays. The end date is always included. */
    private fun buildSampleDates(start: LocalDate, end: LocalDate): List<LocalDate> {
        val totalDays = java.time.temporal.ChronoUnit.DAYS.between(start, end) + 1
        val stepDays = maxOf(1L, (totalDays + MAX_EVOLUTION_POINTS - 1) / MAX_EVOLUTION_POINTS)
        val dates = generateSequence(start) { it.plusDays(stepDays) }
            .takeWhile { !it.isAfter(end) }
            .toMutableList()
        if (dates.lastOrNull() != end) dates.add(end)
        return dates
    }

    /** Freezes one valuation row per active holding with an open position at the snapshot date. */
    @Transactional
    fun freezeValuations(snapshotId: UUID, householdId: UUID, date: LocalDate): List<HoldingValuation> {
        valuations.deleteAllBySnapshotId(snapshotId)
        val rows = valuationAt(householdId, date).holdings.map {
            HoldingValuation(
                snapshotId = snapshotId,
                holdingId = it.holdingId,
                quantity = it.quantity,
                unitPrice = it.unitPrice,
                priceCurrency = it.priceCurrency,
                priceAsOf = it.priceAsOf,
                fxRate = it.fxRate,
                valueBase = it.valueBase,
                stale = it.stale,
            )
        }
        return valuations.saveAll(rows)
    }

    /** Currency the provider quotes this holding in: crypto is requested directly in base. */
    fun priceCurrencyFor(holding: Holding): String =
        if (holding.assetClass == HoldingAssetClass.crypto) baseCurrency else holding.nativeCurrency

    /** Last stored price <= date plus the FX rate into base; null when unpriced (unlinked, no data, no FX). */
    fun priceFor(holding: Holding, date: LocalDate): PortfolioValuationCalculator.PriceInput? {
        val provider = holding.provider ?: return null
        val providerSymbol = holding.providerSymbol ?: return null
        val currency = priceCurrencyFor(holding)
        val point = prices.findFirstByProviderAndProviderSymbolAndCurrencyAndPriceDateLessThanEqualOrderByPriceDateDesc(
            provider.name, providerSymbol, currency, date,
        ) ?: return null
        val fx = if (currency == baseCurrency) {
            BigDecimal.ONE
        } else {
            fxRates.findFirstByBaseCurrencyAndQuoteCurrencyAndRateDateLessThanEqualOrderByRateDateDesc(
                currency, baseCurrency, date,
            )?.rate ?: return null
        }
        return PortfolioValuationCalculator.PriceInput(point.price, point.priceDate, currency, fx, point.asOf)
    }

    /** Fills each BUY lot's unrealized P&L = remaining quantity × current price − remaining cost basis; null
     *  when the holding is unpriced. Summed over BUY lots these reconcile with the holding-level figure. */
    private fun withLotUnrealized(dto: HoldingDto, price: PortfolioValuationCalculator.PriceInput?): HoldingDto {
        if (price == null) return dto
        val perUnitBase = price.price.multiply(price.fxToBase, MathContext.DECIMAL64)
        val lots = dto.lots.map { lot ->
            val remainingQty = lot.remainingQty
            val remainingCostBasis = lot.remainingCostBasis
            if (lot.type != LotType.BUY || remainingQty == null || remainingCostBasis == null) {
                lot
            } else {
                val unrealized = Money.normalize(
                    remainingQty.multiply(perUnitBase, MathContext.DECIMAL64).subtract(remainingCostBasis, MathContext.DECIMAL64)
                )
                lot.copy(unrealizedPnl = unrealized)
            }
        }
        return dto.copy(lots = lots)
    }

    /** Money-weighted return over [lots] with [terminalValue] as the closing inflow at [asOf]. Every flow uses
     *  its own frozen trade-time FX rate; nothing is re-converted at today's rates. With [anyUnpriced] the
     *  terminal value is incomplete and the result is marked unavailable — never a wrong number. */
    internal fun moneyWeightedReturn(
        lots: List<HoldingLot>,
        terminalValue: BigDecimal,
        anyUnpriced: Boolean,
        asOf: LocalDate,
    ): MoneyWeightedReturnDto {
        val from = lots.minOfOrNull { it.tradedOn }
        val spanAnnualized =
            from == null || java.time.temporal.ChronoUnit.DAYS.between(from, asOf) >= MoneyWeightedReturn.MIN_ANNUALIZATION_DAYS
        fun unavailable(reason: MoneyWeightedReturnUnavailableReason, terminal: BigDecimal? = null) =
            MoneyWeightedReturnDto(
                value = null,
                annualized = spanAnnualized,
                from = from,
                to = asOf,
                flowCount = lots.size,
                terminalValue = terminal,
                unavailableReason = reason,
            )

        if (lots.isEmpty()) return unavailable(MoneyWeightedReturnUnavailableReason.no_flows)
        if (anyUnpriced) return unavailable(MoneyWeightedReturnUnavailableReason.unpriced_holdings)

        // XIRR sign convention is the inverse of cashFlowBase: a BUY puts money in (negative).
        val flows = lots.map { MoneyWeightedReturn.Flow(it.tradedOn, cashFlowBase(it.toEntry()).negate()) } +
            MoneyWeightedReturn.Flow(asOf, terminalValue)
        val result = MoneyWeightedReturn.compute(flows, asOf)
        if (result.value == null) return unavailable(MoneyWeightedReturnUnavailableReason.not_computable, terminalValue)
        return MoneyWeightedReturnDto(
            value = result.value,
            annualized = result.annualized,
            from = from,
            to = asOf,
            flowCount = lots.size,
            terminalValue = terminalValue,
            unavailableReason = null,
        )
    }

    /** Signed base-currency cash flow of a ledger entry: +cost for a BUY, −proceeds for a SELL. */
    private fun cashFlowBase(e: PortfolioValuationCalculator.LedgerEntry, includeFees: Boolean = true): BigDecimal {
        val gross = e.quantity.multiply(e.unitPrice, MathContext.DECIMAL64)
        val net = if (!includeFees) gross else when (e.type) {
            LotType.BUY -> gross.add(e.fee ?: BigDecimal.ZERO, MathContext.DECIMAL64)
            LotType.SELL -> gross.subtract(e.fee ?: BigDecimal.ZERO, MathContext.DECIMAL64)
        }
        val base = net.multiply(e.fxRateToBase, MathContext.DECIMAL64)
        return if (e.type == LotType.BUY) base else base.negate()
    }

    private fun lotsByHolding(all: List<Holding>): Map<UUID, List<HoldingLot>> =
        if (all.isEmpty()) emptyMap()
        else lots.findAllByHoldingIdIn(all.map { it.id }).groupBy { it.holdingId }

    private fun fxForwardFill(currency: String, start: LocalDate, end: LocalDate): ForwardFill {
        val head = fxRates.findFirstByBaseCurrencyAndQuoteCurrencyAndRateDateLessThanEqualOrderByRateDateDesc(
            currency, baseCurrency, start.minusDays(1),
        )
        val range = fxRates.findAllByBaseCurrencyAndQuoteCurrencyAndRateDateBetweenOrderByRateDateAsc(
            currency, baseCurrency, start, end,
        )
        return ForwardFill((listOfNotNull(head) + range).map { it.rateDate to it.rate })
    }

    /** Sorted (date, value) observations; at(d) returns the last value <= d. */
    private class ForwardFill(private val points: List<Pair<LocalDate, BigDecimal>>) {
        // Binary search: the daily monthly-returns curve calls this once per holding per day.
        fun at(date: LocalDate): BigDecimal? {
            var lo = 0
            var hi = points.size - 1
            var found = -1
            while (lo <= hi) {
                val mid = (lo + hi) ushr 1
                if (points[mid].first.isAfter(date)) hi = mid - 1 else { found = mid; lo = mid + 1 }
            }
            return if (found < 0) null else points[found].second
        }
    }

    companion object {
        // Evolution charts serve at most this many points; longer ranges sample coarser.
        const val MAX_EVOLUTION_POINTS: Long = 800
    }

    private fun averageCostInPriceCurrency(
        holding: Holding,
        holdingLots: List<HoldingLot>,
        entries: List<PortfolioValuationCalculator.LedgerEntry>,
        state: PortfolioValuationCalculator.LedgerState,
        price: PortfolioValuationCalculator.PriceInput?,
        today: LocalDate,
    ): BigDecimal? {
        if (state.netQuantity.signum() <= 0) return null
        val targetCurrency = priceCurrencyFor(holding)
        if (targetCurrency == baseCurrency) {
            return state.remainingCostBasisBase
                .divide(state.netQuantity, 12, RoundingMode.HALF_UP)
                .stripTrailingZeros()
        }
        val fxTargetToBase = price?.fxToBase
            ?: fxRates.findFirstByBaseCurrencyAndQuoteCurrencyAndRateDateLessThanEqualOrderByRateDateDesc(
                targetCurrency, baseCurrency, today,
            )?.rate
        val breakdown = PortfolioValuationCalculator.breakdownByLot(entries, costMethod)
        var totalCostInTarget = BigDecimal.ZERO
        for (lot in holdingLots) {
            if (lot.type != LotType.BUY) continue
            val b = breakdown[lot.id] ?: continue
            if (b.remainingQty.signum() <= 0) continue
            val ratio = b.remainingQty.divide(lot.quantity, MathContext.DECIMAL64)
            val lotCostTarget = if (lot.currency == targetCurrency) {
                val nativeTotal = lot.quantity.multiply(lot.unitPrice, MathContext.DECIMAL64)
                    .add(lot.fee ?: BigDecimal.ZERO, MathContext.DECIMAL64)
                nativeTotal.multiply(ratio, MathContext.DECIMAL64)
            } else {
                val fx = fxTargetToBase ?: return null
                b.remainingCostBasisBase.divide(fx, MathContext.DECIMAL64)
            }
            totalCostInTarget = totalCostInTarget.add(lotCostTarget, MathContext.DECIMAL64)
        }
        return totalCostInTarget.divide(state.netQuantity, 12, RoundingMode.HALF_UP).stripTrailingZeros()
    }
}
