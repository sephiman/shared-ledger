package com.sephilabs.sharedledger.tax

import java.math.BigDecimal

/** Spanish rules of one territory and year: wealth tax ([rebate] = share of the cuota forgiven, 1 = 100 %), the
 *  solidarity tax that applies there (null where none is in force or known) and, for the foral territories, their
 *  own savings scale. [approximate] marks figures not confirmed from a primary source. */
data class EsWealthRule(
    val exempt: BigDecimal,
    val homeExempt: BigDecimal,
    val brackets: List<Bracket>,
    val rebate: BigDecimal = BigDecimal.ZERO,
    val savingsBrackets: List<Bracket>? = null,
    val solidarity: EsSolidarityRule? = null,
    val approximate: Boolean = false,
)

/** Impuesto Temporal de Solidaridad de las Grandes Fortunas: same base as the wealth tax, its own minimum and
 *  scale, minus the wealth tax actually paid. */
data class EsSolidarityRule(val exempt: BigDecimal, val brackets: List<Bracket>)

data class EsYearRules(
    val year: Int,
    val savingsBrackets: List<Bracket>,
    // Region code -> rule. Codes are stable keys stored in tax_year_settings.es_region.
    val wealth: Map<String, EsWealthRule>,
)

data class EsWealthPerson(
    val sharePct: BigDecimal,
    val net: BigDecimal,
    val homeExempt: BigDecimal,
    val base: BigDecimal,
    val quota: BigDecimal,
    val rebate: BigDecimal,
    val solidarity: BigDecimal,
    val tax: BigDecimal,
)

data class EsIncomeResult(
    val gains: BigDecimal,
    val otherIncome: BigDecimal,
    val lossesUsed: BigDecimal,
    val lossesOffsetAgainstIncome: BigDecimal,
    val base: BigDecimal,
    val lossesLeft: BigDecimal,
    val persons: List<Pair<BigDecimal, BigDecimal>>,
    val tax: BigDecimal,
)

object EsTaxCalculator {
    private val HUNDRED = BigDecimal("100")
    private val CROSS_LIMIT = BigDecimal("0.25")

    /** Savings-income tax for one year: the year's net capital gains plus interest/dividends, with capital losses
     *  (this year's or [carriedLosses] from earlier years) offsetting gains fully and interest up to 25 %. */
    fun income(
        savingsBrackets: List<Bracket>,
        netGains: BigDecimal,
        otherIncome: BigDecimal,
        carriedLosses: BigDecimal,
        shares: List<BigDecimal>,
    ): EsIncomeResult {
        var gains = netGains
        var interest = otherIncome.max(BigDecimal.ZERO)
        val crossRoom = interest.multiply(CROSS_LIMIT, TAX_MC)
        var lossesLeft = carriedLosses
        var lossesUsed = BigDecimal.ZERO
        var crossUsed = BigDecimal.ZERO
        if (gains.signum() < 0) {
            val offset = gains.negate().min(crossRoom)
            interest -= offset
            crossUsed += offset
            lossesLeft += gains.negate() - offset
            gains = BigDecimal.ZERO
        } else {
            val againstGains = lossesLeft.min(gains)
            gains -= againstGains
            lossesLeft -= againstGains
            lossesUsed += againstGains
            val againstInterest = lossesLeft.min(crossRoom)
            interest -= againstInterest
            lossesLeft -= againstInterest
            lossesUsed += againstInterest
        }
        val base = gains + interest
        val persons = shares.map { share ->
            share to progressiveTax(base.multiply(share, TAX_MC).divide(HUNDRED, TAX_MC), savingsBrackets)
        }
        return EsIncomeResult(
            gains = money(netGains),
            otherIncome = money(otherIncome),
            lossesUsed = money(lossesUsed),
            lossesOffsetAgainstIncome = money(crossUsed),
            base = money(base),
            lossesLeft = money(lossesLeft),
            persons = persons,
            tax = money(persons.fold(BigDecimal.ZERO) { acc, p -> acc + p.second }),
        )
    }

    /** Wealth tax (plus solidarity tax) per person. [taxableAssets] excludes the home, which is passed net of its
     *  mortgage in [homeNet] so the main-home exemption applies to that net value, as the AEAT manual does. */
    fun wealth(
        rule: EsWealthRule,
        taxableAssets: BigDecimal,
        homeNet: BigDecimal,
        debts: BigDecimal,
        shares: List<BigDecimal>,
    ): List<EsWealthPerson> = shares.map { share ->
        fun part(v: BigDecimal) = v.multiply(share, TAX_MC).divide(HUNDRED, TAX_MC)
        val home = part(homeNet)
        val homeExempt = home.max(BigDecimal.ZERO).min(rule.homeExempt)
        val net = part(taxableAssets) + home - part(debts)
        val taxableNet = net - homeExempt
        val base = (taxableNet - rule.exempt).max(BigDecimal.ZERO)
        val quota = progressiveTax(base, rule.brackets)
        val rebate = money(quota.multiply(rule.rebate, TAX_MC))
        val paid = quota - rebate
        val solidarityTax = rule.solidarity?.let {
            val sBase = (taxableNet - it.exempt).max(BigDecimal.ZERO)
            (progressiveTax(sBase, it.brackets) - paid).max(BigDecimal.ZERO)
        } ?: BigDecimal.ZERO
        EsWealthPerson(
            sharePct = share,
            net = money(net),
            homeExempt = money(homeExempt),
            base = money(base),
            quota = quota,
            rebate = rebate,
            solidarity = money(solidarityTax),
            tax = money(paid + solidarityTax),
        )
    }
}
