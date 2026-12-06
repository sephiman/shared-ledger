package com.sephilabs.sharedledger.portfolio

import com.fasterxml.jackson.annotation.JsonFormat
import com.sephilabs.sharedledger.common.Csv
import com.sephilabs.sharedledger.common.Money
import com.sephilabs.sharedledger.config.AppProperties
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.math.MathContext
import java.time.LocalDate
import java.util.UUID

data class RealizedGainRowDto(
    val lotId: UUID,
    val holdingId: UUID,
    val symbol: String,
    val label: String?,
    val assetClass: HoldingAssetClass,
    val isin: String?,
    val tradedOn: LocalDate,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val quantity: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val unitPrice: BigDecimal,
    val currency: String,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val fee: BigDecimal?,
    // Transmission value: sale proceeds net of the sale fee, in base currency at the trade-time FX rate.
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val proceeds: BigDecimal,
    // Acquisition value: FIFO cost of the units sold, purchase fees included.
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val costBasis: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val result: BigDecimal,
)

data class RealizedGainsDto(
    // Every calendar year with at least one sale, newest first.
    val years: List<Int>,
    val year: Int?,
    val rows: List<RealizedGainRowDto>,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val proceeds: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val costBasis: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val gains: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val losses: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING)
    val net: BigDecimal,
)

/** Sales grouped by calendar (fiscal) year with their FIFO cost — the figures a capital-gains return asks for. */
@Service
class RealizedGainsService(
    private val holdings: HoldingRepository,
    private val lots: HoldingLotRepository,
    private val holdingService: HoldingService,
    private val props: AppProperties,
) {

    /** Sales of [year] (defaults to the latest year with sales), every holding included — closed and inactive too.
     *  When [onlyTaxIncluded] is true, lots marked excluded from taxes are dropped before FIFO replay. */
    @Transactional(readOnly = true)
    fun forYear(householdId: UUID, year: Int?, onlyTaxIncluded: Boolean = true): RealizedGainsDto {
        val all = allSales(householdId, onlyTaxIncluded)
        val years = all.map { it.tradedOn.year }.distinct().sortedDescending()
        val selected = year ?: years.firstOrNull()
        val rows = all.filter { it.tradedOn.year == selected }
        val mc = MathContext.DECIMAL64
        fun sum(pick: (RealizedGainRowDto) -> BigDecimal) =
            Money.normalize(rows.fold(BigDecimal.ZERO) { acc, r -> acc.add(pick(r), mc) })
        return RealizedGainsDto(
            years = years,
            year = selected,
            rows = rows,
            proceeds = sum { it.proceeds },
            costBasis = sum { it.costBasis },
            gains = sum { it.result.max(BigDecimal.ZERO) },
            losses = sum { it.result.min(BigDecimal.ZERO) },
            net = sum { it.result },
        )
    }

    @Transactional(readOnly = true)
    fun csv(householdId: UUID, year: Int?, onlyTaxIncluded: Boolean = true): String {
        val dto = forYear(householdId, year, onlyTaxIncluded)
        val sb = StringBuilder()
        sb.append(
            Csv.row(
                "traded_on", "asset_class", "symbol", "label", "isin", "quantity", "unit_price", "currency", "fee",
                "proceeds_base", "cost_basis_base", "result_base",
            )
        )
        for (r in dto.rows) {
            sb.append(
                Csv.row(
                    r.tradedOn, r.assetClass.name, r.symbol, r.label, r.isin,
                    Csv.decimal(r.quantity.stripTrailingZeros()), Csv.decimal(r.unitPrice.stripTrailingZeros()), r.currency,
                    r.fee?.let { Csv.decimal(it.stripTrailingZeros()) },
                    Csv.decimal(r.proceeds), Csv.decimal(r.costBasis), Csv.decimal(r.result),
                )
            )
        }
        return sb.toString()
    }

    private fun allSales(householdId: UUID, onlyTaxIncluded: Boolean): List<RealizedGainRowDto> {
        val all = holdings.findAllByHouseholdIdOrderBySymbolAsc(householdId)
        if (all.isEmpty()) return emptyList()
        val lotsByHolding = lots.findAllByHoldingIdIn(all.map { it.id }).groupBy { it.holdingId }
        return all.flatMap { holding ->
            val holdingLots = lotsByHolding[holding.id].orEmpty()
                .let { list -> if (onlyTaxIncluded) list.filter { it.includeInTaxes } else list }
            // FIFO needs the whole ledger: a sale's cost comes from buys of any earlier year.
            val breakdown = PortfolioValuationCalculator.breakdownByLot(holdingLots.map { it.toEntry() }, props.portfolio.costMethod)
            holdingLots.filter { it.type == LotType.SELL }.map { lot ->
                val proceeds = holdingService.lotAmountBase(lot)
                val result = breakdown[lot.id]?.realizedPnlBase ?: BigDecimal.ZERO
                RealizedGainRowDto(
                    lotId = lot.id,
                    holdingId = holding.id,
                    symbol = holding.symbol,
                    label = holding.label,
                    assetClass = holding.assetClass,
                    isin = holding.isin,
                    tradedOn = lot.tradedOn,
                    quantity = lot.quantity,
                    unitPrice = lot.unitPrice,
                    currency = lot.currency,
                    fee = lot.fee,
                    proceeds = proceeds,
                    costBasis = Money.normalize(proceeds.subtract(result, MathContext.DECIMAL64)),
                    result = Money.normalize(result),
                )
            }
        }.sortedWith(compareBy<RealizedGainRowDto> { it.tradedOn }.thenBy { it.symbol })
    }
}
