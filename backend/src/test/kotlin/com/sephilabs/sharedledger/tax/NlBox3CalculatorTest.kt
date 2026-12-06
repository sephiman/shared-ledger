package com.sephilabs.sharedledger.tax

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.math.BigDecimal

class NlBox3CalculatorTest {

    @Test
    fun `matches the Belastingdienst 2025 single-person example`() {
        // €150k bank, €75k investments + €200k second home, €100k debt.
        val d = NlBox3Calculator.deemed(TaxTables.nl.getValue(2025), bd("150000"), bd("275000"), bd("100000"), 1)
        assertThat(d.debtsCounted).isEqualByComparingTo("96200")
        assertThat(d.deemedReturn).isEqualByComparingTo("15628")
        assertThat(d.taxableShare).isEqualByComparingTo("0.8245")
        assertThat(d.benefit).isEqualByComparingTo("12885")
        assertThat(d.tax).isEqualByComparingTo("4638")
    }

    @Test
    fun `partners double the allowance and the debt threshold`() {
        val d = NlBox3Calculator.deemed(TaxTables.nl.getValue(2025), bd("150000"), bd("275000"), bd("100000"), 2)
        assertThat(d.debtsCounted).isEqualByComparingTo("92400")
        assertThat(d.exempt).isEqualByComparingTo("115368")
    }

    @Test
    fun `actual return wins when it is below the deemed benefit (2023 memorie van toelichting example)`() {
        val rules = TaxTables.nl.getValue(2023)
        val d = NlBox3Calculator.deemed(rules, BigDecimal.ZERO, bd("100000"), BigDecimal.ZERO, 1)
        assertThat(d.benefit).isEqualByComparingTo("2653")
        assertThat(NlBox3Calculator.actualApplies(d, bd("2000"))).isTrue()
        assertThat(NlBox3Calculator.tax(rules, bd("2000"))).isEqualByComparingTo("640")
        assertThat(NlBox3Calculator.actualApplies(d, bd("3000"))).isFalse()
    }

    @Test
    fun `wealth under the allowance pays nothing`() {
        val d = NlBox3Calculator.deemed(TaxTables.nl.getValue(2026), bd("20000"), bd("30000"), BigDecimal.ZERO, 1)
        assertThat(d.tax).isEqualByComparingTo("0")
    }
}
