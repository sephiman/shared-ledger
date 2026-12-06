package com.sephilabs.sharedledger.tax

import com.sephilabs.sharedledger.IntegrationTestBase
import com.sephilabs.sharedledger.household.Household
import com.sephilabs.sharedledger.household.HouseholdRepository
import com.sephilabs.sharedledger.identity.user.User
import com.sephilabs.sharedledger.identity.user.UserRepository
import com.sephilabs.sharedledger.networth.cash.CashAdjustment
import com.sephilabs.sharedledger.networth.cash.CashAdjustmentRepository
import com.sephilabs.sharedledger.networth.liability.Liability
import com.sephilabs.sharedledger.networth.liability.LiabilityBalanceEntry
import com.sephilabs.sharedledger.networth.liability.LiabilityBalanceEntryRepository
import com.sephilabs.sharedledger.networth.liability.LiabilityRepository
import com.sephilabs.sharedledger.networth.liability.LiabilityType
import com.sephilabs.sharedledger.portfolio.HoldingAssetClass
import com.sephilabs.sharedledger.portfolio.HoldingProvider
import com.sephilabs.sharedledger.portfolio.HoldingRequest
import com.sephilabs.sharedledger.portfolio.HoldingService
import com.sephilabs.sharedledger.portfolio.LotRequest
import com.sephilabs.sharedledger.portfolio.LotType
import com.sephilabs.sharedledger.portfolio.price.PricePoint
import com.sephilabs.sharedledger.portfolio.price.PricePointRepository
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

class TaxServiceIntegrationTest @Autowired constructor(
    private val users: UserRepository,
    private val households: HouseholdRepository,
    private val holdingService: HoldingService,
    private val prices: PricePointRepository,
    private val cash: CashAdjustmentRepository,
    private val liabilities: LiabilityRepository,
    private val liabilityBalances: LiabilityBalanceEntryRepository,
    private val service: TaxService,
) : IntegrationTestBase() {

    @Test
    fun `box 3 uses the 1 January wealth and compares it with the actual return`() {
        val (user, household) = seed()
        portfolio(household.id, user)

        val nl = service.overview(household.id, 2025).nl!!
        assertThat(nl.wealth.cash).isEqualByComparingTo("50000")
        assertThat(nl.wealth.investments).isEqualByComparingTo("20000")
        // 50000 × 1.37 % + 20000 × 5.88 % = 1861; taxable share (70000 − 57684) / 70000 = 17.59 %.
        assertThat(nl.deemed.deemedReturn).isEqualByComparingTo("1861")
        assertThat(nl.deemed.taxableShare).isEqualByComparingTo("0.1759")
        assertThat(nl.deemed.benefit).isEqualByComparingTo("327")
        assertThat(nl.deemed.tax).isEqualByComparingTo("117")
        // End value 1.5 × 30000 − start 20000 − net trades (25000 bought − 13000 sold).
        assertThat(nl.actual!!.portfolioReturn).isEqualByComparingTo("13000")
        assertThat(nl.actualApplies).isFalse()
        assertThat(nl.tax).isEqualByComparingTo("117")
    }

    @Test
    fun `a debt typed as the home mortgage stays out of box 3 while other debts count`() {
        val (user, household) = seed()
        portfolio(household.id, user)
        debt(household.id, user, "Hipoteca", LiabilityType.mortgage, "200000")
        debt(household.id, user, "Préstamo coche", LiabilityType.other_debt, "10000")

        val nl = service.overview(household.id, 2025).nl!!
        assertThat(nl.wealth.debts.map { it.name to it.type })
            .containsExactlyInAnyOrder("Hipoteca" to LiabilityType.mortgage, "Préstamo coche" to LiabilityType.other_debt)
        assertThat(nl.deemed.debts).isEqualByComparingTo("10000")
        // Above the 3800 threshold only.
        assertThat(nl.deemed.debtsCounted).isEqualByComparingTo("6200")
    }

    @Test
    fun `spain taxes the year's realized gains on the savings scale`() {
        val (user, household) = seed()
        portfolio(household.id, user)
        service.saveSettings(household.id, 2025, TaxSettingsRequest(country = TaxCountry.ES, esRegion = "md"), user)

        val overview = service.overview(household.id, 2025)
        assertThat(overview.settings.country).isEqualTo(TaxCountry.ES)
        val es = overview.es!!
        // FIFO: 0.5 × (26000 − 10000) = 8000 → 6000 × 19 % + 2000 × 21 %.
        assertThat(es.income.base).isEqualByComparingTo("8000")
        assertThat(es.income.tax).isEqualByComparingTo("1560")
        assertThat(es.wealth.region).isEqualTo("md")
        assertThat(es.wealth.tax).isEqualByComparingTo("0")
        assertThat(es.wealth.regions).isNotEmpty()
    }

    @Test
    fun `a year without settings inherits residence from the closest earlier year but not its amounts`() {
        val (user, household) = seed()
        service.saveSettings(
            household.id, 2024,
            TaxSettingsRequest(country = TaxCountry.ES, esRegion = "ct", partner = true, firstSharePct = BigDecimal("60"), otherIncome = BigDecimal("300")),
            user,
        )

        val s = service.overview(household.id, 2025).settings
        assertThat(s.saved).isFalse()
        assertThat(s.country).isEqualTo(TaxCountry.ES)
        assertThat(s.esRegion).isEqualTo("ct")
        assertThat(s.partner).isTrue()
        assertThat(s.firstSharePct).isEqualByComparingTo("60")
        assertThat(s.otherIncome).isEqualByComparingTo("0")
    }

    @Test
    fun `spanish losses carry forward into later spanish years`() {
        val (user, household) = seed()
        val coin = "tax-loss-${System.nanoTime()}"
        val holding = crypto(household.id, user, coin)
        lot(household.id, holding, user, LotType.BUY, LocalDate.of(2024, 2, 1), "2", "1000")
        lot(household.id, holding, user, LotType.SELL, LocalDate.of(2024, 3, 1), "1", "400")
        lot(household.id, holding, user, LotType.SELL, LocalDate.of(2025, 3, 1), "1", "1500")
        service.saveSettings(household.id, 2024, TaxSettingsRequest(country = TaxCountry.ES), user)

        val income = service.overview(household.id, 2025).es!!.income
        // 2024 lost 600; 2025 gains 500 absorb 500 of it and 100 remains.
        assertThat(income.lossesCarriedIn).isEqualByComparingTo("600")
        assertThat(income.lossesUsed).isEqualByComparingTo("500")
        assertThat(income.base).isEqualByComparingTo("0")
        assertThat(income.lossesLeft).isEqualByComparingTo("100")
    }

    /** Cash 50000 throughout; 1 BTC bought in 2024 worth 20000 on 1 Jan 2025; another bought at 25000 in March,
     *  half a coin sold at 26000 in June, 30000 a coin on 1 Jan 2026. */
    private fun portfolio(householdId: UUID, user: User) {
        cash.save(CashAdjustment(householdId = householdId, adjustmentDate = LocalDate.of(2024, 12, 31), amount = BigDecimal("50000"), createdByUserId = user.id, updatedByUserId = user.id))
        val coin = "tax-btc-${System.nanoTime()}"
        val holding = crypto(householdId, user, coin)
        lot(householdId, holding, user, LotType.BUY, LocalDate.of(2024, 6, 1), "1", "10000")
        lot(householdId, holding, user, LotType.BUY, LocalDate.of(2025, 3, 1), "1", "25000")
        lot(householdId, holding, user, LotType.SELL, LocalDate.of(2025, 6, 1), "0.5", "26000")
        price(coin, LocalDate.of(2024, 12, 31), "20000")
        price(coin, LocalDate.of(2025, 12, 31), "30000")
    }

    private fun debt(householdId: UUID, user: User, name: String, type: LiabilityType, balance: String) {
        val l = liabilities.save(Liability(householdId = householdId, name = name, type = type, createdByUserId = user.id, updatedByUserId = user.id))
        liabilityBalances.save(LiabilityBalanceEntry(liabilityId = l.id, balanceDate = LocalDate.of(2024, 12, 1), balance = BigDecimal(balance), createdByUserId = user.id, updatedByUserId = user.id))
    }

    private fun crypto(householdId: UUID, user: User, coin: String): UUID =
        holdingService.create(
            householdId,
            HoldingRequest(assetClass = HoldingAssetClass.crypto, symbol = "BTC", provider = HoldingProvider.coingecko, providerSymbol = coin),
            user,
        ).id

    private fun lot(householdId: UUID, holdingId: UUID, user: User, type: LotType, on: LocalDate, qty: String, price: String) =
        holdingService.addLot(
            householdId, holdingId,
            LotRequest(type = type, tradedOn = on, quantity = BigDecimal(qty), unitPrice = BigDecimal(price)),
            user,
        )

    private fun price(coin: String, on: LocalDate, value: String) {
        prices.save(PricePoint(provider = "coingecko", providerSymbol = coin, currency = "EUR", price = BigDecimal(value), priceDate = on, asOf = Instant.now()))
    }

    private fun seed(): Pair<User, Household> {
        val user = users.save(User(email = "tax${System.nanoTime()}@example.com", passwordHash = "x", locale = "en"))
        val household = households.save(Household(name = "H", currency = "EUR", defaultLocale = "en"))
        return user to household
    }
}
