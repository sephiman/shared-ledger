package com.sephilabs.sharedledger.tax

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.math.BigDecimal

class EsTaxCalculatorTest {
    private val y2025 = TaxTables.es.getValue(2025)

    @Test
    fun `state wealth scale matches the official cumulative cuota column`() {
        val state = y2025.wealth.getValue("ar").brackets
        assertThat(progressiveTax(bd("334252.88"), state)).isEqualByComparingTo("835.63")
        assertThat(progressiveTax(bd("1336999.51"), state)).isEqualByComparingTo("8523.36")
        assertThat(progressiveTax(bd("2673999.01"), state)).isEqualByComparingTo("25904.35")
    }

    @Test
    fun `madrid forgives the wealth tax but the solidarity tax takes it back above 3,7M`() {
        // 4M net, no home: base 3.3M; solidarity base 3.3M → 300000 × 1.7 %.
        val madrid = EsTaxCalculator.wealth(y2025.wealth.getValue("md"), bd("4000000"), BigDecimal.ZERO, BigDecimal.ZERO, listOf(bd("100"))).single()
        assertThat(madrid.rebate).isEqualByComparingTo(madrid.quota)
        assertThat(madrid.solidarity).isEqualByComparingTo("5100")
        assertThat(madrid.tax).isEqualByComparingTo("5100")
        // Aragón charges the wealth tax, which the solidarity tax then deducts.
        val aragon = EsTaxCalculator.wealth(y2025.wealth.getValue("ar"), bd("4000000"), BigDecimal.ZERO, BigDecimal.ZERO, listOf(bd("100"))).single()
        assertThat(aragon.solidarity).isEqualByComparingTo("0")
        assertThat(aragon.tax).isEqualByComparingTo(aragon.quota)
    }

    @Test
    fun `home is exempt up to the limit net of its mortgage, per owner`() {
        val p = EsTaxCalculator.wealth(y2025.wealth.getValue("ar"), bd("600000"), bd("500000"), BigDecimal.ZERO, listOf(bd("50"), bd("50")))
        // Each owns 250000 of net home (fully exempt) and 300000 of other assets, under the 700k allowance.
        assertThat(p.map { it.homeExempt }).allSatisfy { assertThat(it).isEqualByComparingTo("250000") }
        assertThat(p.map { it.tax }).allSatisfy { assertThat(it).isEqualByComparingTo("0") }
    }

    @Test
    fun `losses offset interest only up to 25 percent and carry the rest`() {
        val r = EsTaxCalculator.income(y2025.savingsBrackets, bd("-1000"), bd("2000"), BigDecimal.ZERO, listOf(bd("100")))
        assertThat(r.lossesOffsetAgainstIncome).isEqualByComparingTo("500")
        assertThat(r.base).isEqualByComparingTo("1500")
        assertThat(r.lossesLeft).isEqualByComparingTo("500")
        assertThat(r.tax).isEqualByComparingTo("285")
    }
}
