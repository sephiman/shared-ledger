package com.sephilabs.sharedledger.tax

import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode

/** One marginal bracket: [rate] applies to the slice of the base up to [upTo] (null = no upper bound). */
data class Bracket(val upTo: BigDecimal?, val rate: BigDecimal)

internal val TAX_MC: MathContext = MathContext.DECIMAL64

internal fun money(v: BigDecimal): BigDecimal = v.setScale(2, RoundingMode.HALF_EVEN)

internal fun bd(v: String) = BigDecimal(v)

/** Tax on [base] under a marginal scale; a non-positive base pays nothing. */
fun progressiveTax(base: BigDecimal, brackets: List<Bracket>): BigDecimal {
    if (base.signum() <= 0) return BigDecimal.ZERO.setScale(2)
    var tax = BigDecimal.ZERO
    var lower = BigDecimal.ZERO
    for (b in brackets) {
        val upper = b.upTo?.min(base) ?: base
        if (upper > lower) tax = tax.add(upper.subtract(lower).multiply(b.rate, TAX_MC), TAX_MC)
        if (b.upTo == null || b.upTo >= base) break
        lower = b.upTo
    }
    return money(tax)
}
