package com.sephilabs.sharedledger.tax

import java.math.BigDecimal
import java.math.RoundingMode

data class NlYearRules(
    val year: Int,
    val exemptPerPerson: BigDecimal,
    val debtThresholdPerPerson: BigDecimal,
    val rateSavings: BigDecimal,
    val rateOther: BigDecimal,
    val rateDebts: BigDecimal,
    val taxRate: BigDecimal,
    // Names of the deemed rates not yet definitive ("savings", "debts", …).
    val provisional: List<String> = emptyList(),
    // Whether the counter-evidence (actual return) scheme covers this year.
    val actualReturnRoute: Boolean = true,
)

data class NlDeemed(
    val savings: BigDecimal,
    val other: BigDecimal,
    val debts: BigDecimal,
    val debtsCounted: BigDecimal,
    val base: BigDecimal,
    val exempt: BigDecimal,
    val taxableBase: BigDecimal,
    val deemedReturn: BigDecimal,
    // Share of the deemed return that is taxable (aandeel), e.g. 0.8245.
    val taxableShare: BigDecimal,
    val benefit: BigDecimal,
    val tax: BigDecimal,
)

object NlBox3Calculator {

    private val hundred = BigDecimal("100")

    /** Deemed-return Box 3 (overbruggingsstelsel) on the 1 January holdings, following the Belastingdienst's
     *  worked examples: whole-euro return, the taxable share truncated to two decimals of a percent, and the
     *  benefit and tax rounded down. [persons] is 1 or 2 fiscal partners (doubled allowance and threshold). */
    fun deemed(rules: NlYearRules, savings: BigDecimal, other: BigDecimal, debts: BigDecimal, persons: Int): NlDeemed {
        val n = BigDecimal(persons)
        val debtsCounted = (debts - rules.debtThresholdPerPerson.multiply(n)).max(BigDecimal.ZERO)
        val deemedReturn = (
            savings.multiply(rules.rateSavings, TAX_MC) +
                other.multiply(rules.rateOther, TAX_MC) -
                debtsCounted.multiply(rules.rateDebts, TAX_MC)
            ).max(BigDecimal.ZERO).setScale(0, RoundingMode.HALF_UP)
        val base = savings + other - debtsCounted
        val exempt = rules.exemptPerPerson.multiply(n)
        val taxableBase = (base - exempt).max(BigDecimal.ZERO)
        val share =
            if (base.signum() <= 0) BigDecimal.ZERO
            else taxableBase.multiply(hundred).divide(base, 2, RoundingMode.DOWN).divide(hundred)
        val benefit = deemedReturn.multiply(share, TAX_MC).setScale(0, RoundingMode.DOWN)
        return NlDeemed(
            savings = money(savings),
            other = money(other),
            debts = money(debts),
            debtsCounted = money(debtsCounted),
            base = money(base),
            exempt = money(exempt),
            taxableBase = money(taxableBase),
            deemedReturn = money(deemedReturn),
            taxableShare = share,
            benefit = money(benefit),
            tax = tax(rules, benefit),
        )
    }

    /** Box 3 tax on an income, rounded down to whole euros; a negative income pays nothing. */
    fun tax(rules: NlYearRules, income: BigDecimal): BigDecimal =
        money(income.max(BigDecimal.ZERO).multiply(rules.taxRate, TAX_MC).setScale(0, RoundingMode.DOWN))

    /** The counter-evidence route applies when the actual return (no allowance, no debt threshold) is below the
     *  deemed benefit computed after the allowance. Splitting partners in one ratio keeps the comparison total. */
    fun actualApplies(deemed: NlDeemed, actualReturn: BigDecimal): Boolean =
        actualReturn.max(BigDecimal.ZERO) < deemed.benefit
}
