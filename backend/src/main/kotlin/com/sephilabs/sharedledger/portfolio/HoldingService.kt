package com.sephilabs.sharedledger.portfolio

import com.sephilabs.sharedledger.common.Csv
import com.sephilabs.sharedledger.common.Money
import com.sephilabs.sharedledger.common.errors.AppException
import com.sephilabs.sharedledger.config.AppProperties
import com.sephilabs.sharedledger.identity.user.User
import com.sephilabs.sharedledger.notification.NotifyAction
import com.sephilabs.sharedledger.notification.NotifyActor
import com.sephilabs.sharedledger.notification.NotificationPublisher
import com.sephilabs.sharedledger.portfolio.alert.AlertCancelReason
import com.sephilabs.sharedledger.portfolio.alert.PriceAlertRepository
import com.sephilabs.sharedledger.portfolio.price.FxRateRepository
import com.sephilabs.sharedledger.portfolio.price.HoldingBackfillRequested
import com.sephilabs.sharedledger.portfolio.price.HoldingReopened
import com.sephilabs.sharedledger.portfolio.price.PriceRefreshService
import org.slf4j.LoggerFactory
import org.springframework.context.ApplicationEventPublisher
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.math.MathContext
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

@Service
class HoldingService(
    private val holdings: HoldingRepository,
    private val lots: HoldingLotRepository,
    private val priceAlerts: PriceAlertRepository,
    private val fxRates: FxRateRepository,
    private val priceRefresh: PriceRefreshService,
    private val notifications: NotificationPublisher,
    private val events: ApplicationEventPublisher,
    private val props: AppProperties,
) {

    private val log = LoggerFactory.getLogger(javaClass)

    private val baseCurrency: String get() = props.portfolio.baseCurrency

    @Transactional(readOnly = true)
    fun list(householdId: UUID): List<HoldingDto> =
        holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId).map { toDto(it) }

    @Transactional(readOnly = true)
    fun get(householdId: UUID, id: UUID): HoldingDto = toDto(loadOwn(householdId, id))

    @Transactional
    fun create(householdId: UUID, request: HoldingRequest, by: User): HoldingDto {
        val symbol = normalizeSymbol(request.symbol)
        if ((request.provider == null) != (request.providerSymbol.isNullOrBlank())) {
            throw AppException.badRequest("HOLDING_LINK_INVALID")
        }
        if (holdings.existsByHouseholdIdAndAssetClassAndSymbol(householdId, request.assetClass, symbol)) {
            throw AppException.badRequest("HOLDING_DUPLICATE_SYMBOL")
        }
        val holding = Holding(
            householdId = householdId,
            assetClass = request.assetClass,
            symbol = symbol,
            label = request.label?.trim()?.takeIf { it.isNotEmpty() },
            nativeCurrency = normalizeCurrency(request.nativeCurrency) ?: baseCurrency,
            isin = normalizeIsin(request.isin),
            provider = request.provider,
            providerSymbol = request.providerSymbol?.trim()?.takeIf { it.isNotEmpty() },
            createdByUserId = by.id,
            updatedByUserId = by.id,
        )
        holdings.save(holding)
        // Backfill runs async after commit; a provider outage must never fail the create.
        if (holding.linked) events.publishEvent(HoldingBackfillRequested(holding.id))
        log.info(
            "holding_created holding={} asset_class={} linked={} provider={}",
            holding.id, holding.assetClass, holding.linked, holding.provider,
        )
        return toDto(holding)
    }

    @Transactional
    fun link(householdId: UUID, id: UUID, request: LinkRequest, by: User): HoldingDto {
        val holding = loadOwn(householdId, id)
        holding.provider = request.provider
        holding.providerSymbol = request.providerSymbol.trim()
        request.nativeCurrency?.let { currency ->
            normalizeCurrency(currency)?.let { holding.nativeCurrency = it }
        }
        request.isin?.let { holding.isin = normalizeIsin(it) }
        holding.providerNotFoundSince = null
        holding.updatedByUserId = by.id
        // Non-fatal: backfill runs async after commit; nightly jobs catch up on any failure.
        events.publishEvent(HoldingBackfillRequested(holding.id))
        log.info("holding_linked holding={} provider={}", holding.id, holding.provider)
        return toDto(holding)
    }

    @Transactional
    fun unlink(householdId: UUID, id: UUID, by: User): HoldingDto {
        val holding = loadOwn(householdId, id)
        if (!holding.linked) throw AppException.badRequest("HOLDING_NOT_LINKED")
        // Stored price history stays: it is keyed by provider coordinates and shareable.
        val providerBefore = holding.provider
        holding.provider = null
        holding.providerSymbol = null
        holding.providerNotFoundSince = null
        holding.updatedByUserId = by.id
        log.info("holding_unlinked holding={} provider={}", holding.id, providerBefore)
        return toDto(holding)
    }

    @Transactional
    fun update(householdId: UUID, id: UUID, request: HoldingUpdateRequest, by: User): HoldingDto {
        val holding = loadOwn(householdId, id)
        val wasActive = holding.active
        request.symbol?.let {
            val symbol = normalizeSymbol(it)
            if (symbol != holding.symbol &&
                holdings.existsByHouseholdIdAndAssetClassAndSymbol(householdId, holding.assetClass, symbol)
            ) {
                throw AppException.badRequest("HOLDING_DUPLICATE_SYMBOL")
            }
            holding.symbol = symbol
        }
        request.label?.let { holding.label = it.trim().takeIf { l -> l.isNotEmpty() } }
        request.isin?.let { holding.isin = normalizeIsin(it) }
        request.nativeCurrency?.let {
            val currency = normalizeCurrency(it) ?: return@let
            if (currency != holding.nativeCurrency) {
                // The provider dictates the price currency once linked.
                if (holding.linked) throw AppException.badRequest("HOLDING_ALREADY_LINKED")
                holding.nativeCurrency = currency
            }
        }
        request.active?.let { holding.active = it }
        holding.updatedByUserId = by.id
        log.info("holding_updated holding={} active={}->{}", holding.id, wasActive, holding.active)
        return toDto(holding)
    }

    @Transactional
    fun delete(householdId: UUID, id: UUID, by: User) {
        val holding = loadOwn(householdId, id)
        val now = Instant.now()
        val holdingLots = lots.findAllByHoldingIdOrderByTradedOnAscCreatedAtAsc(holding.id)
        holdingLots.forEach {
            it.deletedAt = now
            it.updatedByUserId = by.id
        }
        holding.deletedAt = now
        holding.updatedByUserId = by.id
        val alertsDeleted = priceAlerts.hardDeleteAllByHoldingId(holding.id)
        log.info("holding_deleted holding={} lots_deleted={} alerts_deleted={}", holding.id, holdingLots.size, alertsDeleted)
    }

    @Transactional
    fun addLot(householdId: UUID, holdingId: UUID, request: LotRequest, by: User, notify: Boolean = true): LotDto {
        val holding = loadOwn(householdId, holdingId)
        validateLot(request)
        val currency = normalizeCurrency(request.currency) ?: holding.nativeCurrency
        val previousEarliest = lots.findMinTradedOn(holding.id)
        val previousEntries = ledgerEntries(holding.id)
        val lot = HoldingLot(
            holdingId = holding.id,
            type = request.type,
            tradedOn = request.tradedOn,
            quantity = request.quantity,
            unitPrice = request.unitPrice,
            currency = currency,
            fee = request.fee,
            fxRateToBase = fxRateToBase(currency, request.tradedOn),
            note = request.note?.trim()?.takeIf { it.isNotEmpty() },
            includeInTaxes = request.includeInTaxes,
            createdByUserId = by.id,
            updatedByUserId = by.id,
        )
        val newEntries = previousEntries + lot.toEntry()
        validateLedger(newEntries)
        lots.save(lot)
        requestPriceBackfill(holding.id, previousEntries, newEntries, newHead(previousEarliest, request.tradedOn))
        // Imports pass notify=false and log one summary line instead of one per lot.
        if (notify) {
            notifyTrade(holding, lot, NotifyAction.CREATE, by)
            log.info("holding_lot_added holding={} lot={} type={}", holding.id, lot.id, lot.type)
        }
        return toDto(lot)
    }

    @Transactional
    fun updateLot(householdId: UUID, holdingId: UUID, lotId: UUID, request: LotRequest, by: User): LotDto {
        val holding = loadOwn(householdId, holdingId)
        validateLot(request)
        val lot = lots.findByIdAndHoldingId(lotId, holding.id)
            ?: throw AppException.notFound("HOLDING_LOT_NOT_FOUND")
        val currency = normalizeCurrency(request.currency) ?: holding.nativeCurrency
        val previousEarliest = lots.findMinTradedOn(holding.id)
        // Taken before the lot is mutated: the managed entity is what the ledger query returns.
        val previousEntries = ledgerEntries(holding.id)
        if (currency != lot.currency || request.tradedOn != lot.tradedOn) {
            lot.fxRateToBase = fxRateToBase(currency, request.tradedOn)
        }
        lot.type = request.type
        lot.tradedOn = request.tradedOn
        lot.quantity = request.quantity
        lot.unitPrice = request.unitPrice
        lot.currency = currency
        lot.fee = request.fee
        lot.note = request.note?.trim()?.takeIf { it.isNotEmpty() }
        lot.includeInTaxes = request.includeInTaxes
        lot.updatedByUserId = by.id
        val newEntries = ledgerEntries(holding.id, exclude = lot.id) + lot.toEntry()
        validateLedger(newEntries)
        requestPriceBackfill(holding.id, previousEntries, newEntries, newHead(previousEarliest, request.tradedOn))
        notifyTrade(holding, lot, NotifyAction.UPDATE, by)
        log.info("holding_lot_updated holding={} lot={} type={}", holding.id, lot.id, lot.type)
        return toDto(lot)
    }

    @Transactional
    fun deleteLot(householdId: UUID, holdingId: UUID, lotId: UUID, by: User) {
        val holding = loadOwn(householdId, holdingId)
        val lot = lots.findByIdAndHoldingId(lotId, holding.id)
            ?: throw AppException.notFound("HOLDING_LOT_NOT_FOUND")
        val previousEntries = ledgerEntries(holding.id)
        val remainingEntries = previousEntries.filter { it.id != lot.id }
        // Deleting a BUY must not leave later SELLs uncovered.
        validateLedger(remainingEntries)
        lot.deletedAt = Instant.now()
        lot.updatedByUserId = by.id
        requestPriceBackfill(holding.id, previousEntries, remainingEntries, newHead = null)
        notifyTrade(holding, lot, NotifyAction.DELETE, by)
        log.info("holding_lot_deleted holding={} lot={}", holding.id, lot.id)
    }

    /** Flips whether a lot counts in tax estimates without replaying or emitting a trade notification. */
    @Transactional
    fun setLotTaxInclusion(
        householdId: UUID,
        holdingId: UUID,
        lotId: UUID,
        includeInTaxes: Boolean,
        by: User,
    ): LotDto {
        val holding = loadOwn(householdId, holdingId)
        val lot = lots.findByIdAndHoldingId(lotId, holding.id)
            ?: throw AppException.notFound("HOLDING_LOT_NOT_FOUND")
        lot.includeInTaxes = includeInTaxes
        lot.updatedByUserId = by.id
        log.info("holding_lot_tax_inclusion_updated holding={} lot={} include_in_taxes={}", holding.id, lot.id, includeInTaxes)
        return toDto(lot)
    }

    /** Publishes a buy/sell notification (Telegram etc.); holding lifecycle stays silent. */
    private fun notifyTrade(holding: Holding, lot: HoldingLot, action: NotifyAction, by: User) {
        notifications.holdingTrade(
            householdId = holding.householdId,
            symbol = holding.symbol,
            typeName = lot.type.name,
            quantity = lot.quantity,
            unitPrice = lot.unitPrice,
            unitCurrency = lot.currency,
            tradedOn = lot.tradedOn,
            amountBase = lotAmountBase(lot),
            action = action,
            actor = NotifyActor.Human(by.email),
        )
    }

    private fun ledgerEntries(holdingId: UUID, exclude: UUID? = null): List<PortfolioValuationCalculator.LedgerEntry> =
        lots.findAllByHoldingIdOrderByTradedOnAscCreatedAtAsc(holdingId)
            .filter { it.id != exclude }
            .map { it.toEntry() }

    /** Rejects any mutation after which a SELL would exceed the quantity held on its date. */
    private fun validateLedger(entries: List<PortfolioValuationCalculator.LedgerEntry>) {
        try {
            PortfolioValuationCalculator.replay(entries, props.portfolio.costMethod, strict = true)
        } catch (ex: PortfolioValuationCalculator.OversellException) {
            throw AppException.badRequest("LOT_SELL_EXCEEDS_HOLDINGS", ex.tradedOn.toString())
        }
    }

    private fun newHead(previousEarliest: LocalDate?, tradedOn: LocalDate): LocalDate? =
        tradedOn.takeIf { previousEarliest == null || it.isBefore(previousEarliest) }

    /** Runs async after commit; nightly jobs catch up on any failure. A reopened position's series stops near the
     *  old close, and its coordinate gap-fill also covers a new head, so it supersedes the head-only backfill. */
    private fun requestPriceBackfill(
        holdingId: UUID,
        before: List<PortfolioValuationCalculator.LedgerEntry>,
        after: List<PortfolioValuationCalculator.LedgerEntry>,
        newHead: LocalDate?,
    ) {
        if (isOpen(before) && !isOpen(after)) {
            priceAlerts.cancelActiveForHolding(holdingId, AlertCancelReason.POSITION_CLOSED, Instant.now())
        }
        if (isClosed(before) && !isClosed(after)) {
            events.publishEvent(HoldingReopened(holdingId))
        } else if (newHead != null) {
            events.publishEvent(HoldingBackfillRequested(holdingId, newHead))
        }
    }

    private fun isOpen(entries: List<PortfolioValuationCalculator.LedgerEntry>): Boolean =
        entries.isNotEmpty() && PortfolioValuationCalculator.replay(entries, props.portfolio.costMethod).netQuantity.signum() > 0

    private fun isClosed(entries: List<PortfolioValuationCalculator.LedgerEntry>): Boolean =
        entries.isNotEmpty() && PortfolioValuationCalculator.replay(entries, props.portfolio.costMethod).netQuantity.signum() == 0

    @Transactional(readOnly = true)
    fun exportCsv(householdId: UUID): String {
        val sb = StringBuilder()
        sb.append(
            Csv.row(
                "type", "asset_class", "symbol", "label", "native_currency", "isin",
                "provider", "provider_symbol",
                "traded_on", "quantity", "unit_price", "cost_currency", "fee", "note", "include_in_taxes",
            )
        )
        for (holding in holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId)) {
            for (lot in lots.findAllByHoldingIdOrderByTradedOnAscCreatedAtAsc(holding.id)) {
                sb.append(
                    Csv.row(
                        lot.type.name,
                        holding.assetClass.name,
                        holding.symbol,
                        holding.label,
                        holding.nativeCurrency,
                        holding.isin,
                        // Provider coordinates round-trip so re-import restores the price link.
                        holding.provider?.name,
                        holding.providerSymbol,
                        lot.tradedOn,
                        Csv.decimal(lot.quantity),
                        Csv.decimal(lot.unitPrice),
                        lot.currency,
                        lot.fee?.let { Csv.decimal(it) },
                        lot.note,
                        lot.includeInTaxes,
                    )
                )
            }
        }
        return sb.toString()
    }

    fun loadOwn(householdId: UUID, id: UUID): Holding =
        holdings.findByIdAndHouseholdId(id, householdId)
            ?: throw AppException.notFound("HOLDING_NOT_FOUND")

    /** FX from the lot currency into the household base, frozen at registration time. */
    fun fxRateToBase(currency: String, on: LocalDate): BigDecimal {
        if (currency == baseCurrency) return BigDecimal.ONE
        val stored = fxRates.findFirstByBaseCurrencyAndQuoteCurrencyAndRateDateLessThanEqualOrderByRateDateDesc(
            currency, baseCurrency, on,
        )
        if (stored != null) return stored.rate
        // First time this currency (or this old a date) shows up: fetch on demand before giving up.
        runCatching { priceRefresh.refreshFxCurrency(currency, LocalDate.now(), earliestNeeded = on) }
        return fxRates.findFirstByBaseCurrencyAndQuoteCurrencyAndRateDateLessThanEqualOrderByRateDateDesc(
            currency, baseCurrency, on,
        )?.rate ?: throw AppException.badRequest("LOT_FX_RATE_UNAVAILABLE", currency)
    }

    fun toDto(holding: Holding): HoldingDto {
        val lotEntities = lots.findAllByHoldingIdOrderByTradedOnAscCreatedAtAsc(holding.id)
        val entries = lotEntities.map { it.toEntry() }
        val state = PortfolioValuationCalculator.replay(entries, props.portfolio.costMethod)
        val breakdown = PortfolioValuationCalculator.breakdownByLot(entries, props.portfolio.costMethod)
        val sortedLotEntities = lotEntities.sortedWith(
            compareByDescending<HoldingLot> { it.tradedOn }.thenByDescending { it.createdAt }
        )
        return HoldingDto(
            id = holding.id,
            assetClass = holding.assetClass,
            symbol = holding.symbol,
            label = holding.label,
            nativeCurrency = holding.nativeCurrency,
            isin = holding.isin,
            provider = holding.provider,
            providerSymbol = holding.providerSymbol,
            linked = holding.linked,
            providerNotFoundSince = holding.providerNotFoundSince,
            active = holding.active,
            lots = sortedLotEntities.map { toDto(it, breakdown[it.id]) },
            netQuantity = state.netQuantity,
            remainingCostBasis = state.remainingCostBasisBase,
            realizedPnl = state.realizedPnlBase,
            closed = state.netQuantity.signum() == 0 && lotEntities.isNotEmpty(),
            createdAt = holding.createdAt,
        )
    }

    private fun toDto(lot: HoldingLot, breakdown: PortfolioValuationCalculator.LotBreakdown? = null): LotDto = LotDto(
        id = lot.id,
        type = lot.type,
        tradedOn = lot.tradedOn,
        quantity = lot.quantity,
        unitPrice = lot.unitPrice,
        currency = lot.currency,
        fee = lot.fee,
        fxRateToBase = lot.fxRateToBase,
        note = lot.note,
        includeInTaxes = lot.includeInTaxes,
        amountBase = lotAmountBase(lot),
        // BUY carries a remaining position; SELL only a realized figure. Unrealized is filled
        // in later by the valuation service, which has the current price.
        remainingQty = breakdown?.takeIf { lot.type == LotType.BUY }?.remainingQty,
        remainingCostBasis = breakdown?.takeIf { lot.type == LotType.BUY }?.remainingCostBasisBase,
        realizedPnl = breakdown?.realizedPnlBase,
    )

    /** Cost of a BUY / proceeds of a SELL in base currency, fee included. */
    internal fun lotAmountBase(lot: HoldingLot): BigDecimal {
        val mc = MathContext.DECIMAL64
        val gross = lot.quantity.multiply(lot.unitPrice, mc)
        val withFee = when (lot.type) {
            LotType.BUY -> gross.add(lot.fee ?: BigDecimal.ZERO, mc)
            LotType.SELL -> gross.subtract(lot.fee ?: BigDecimal.ZERO, mc)
        }
        return Money.normalize(withFee.multiply(lot.fxRateToBase, mc))
    }

    private fun validateLot(request: LotRequest) {
        if (request.quantity.signum() <= 0) throw AppException.badRequest("LOT_QUANTITY_INVALID")
        if (request.unitPrice.signum() < 0) throw AppException.badRequest("LOT_UNIT_PRICE_INVALID")
        if (request.fee != null && request.fee.signum() < 0) throw AppException.badRequest("LOT_FEE_INVALID")
    }

    private fun normalizeSymbol(symbol: String): String {
        val normalized = symbol.trim().uppercase()
        if (normalized.isEmpty() || normalized.length > 32) throw AppException.badRequest("HOLDING_SYMBOL_INVALID")
        return normalized
    }

    private fun normalizeCurrency(currency: String?): String? =
        currency?.trim()?.uppercase()?.takeIf { it.isNotEmpty() }

    private fun normalizeIsin(isin: String?): String? =
        isin?.trim()?.uppercase()?.takeIf { it.isNotEmpty() }
}

fun HoldingLot.toEntry(): PortfolioValuationCalculator.LedgerEntry =
    PortfolioValuationCalculator.LedgerEntry(type, tradedOn, quantity, unitPrice, fee, fxRateToBase, id)
