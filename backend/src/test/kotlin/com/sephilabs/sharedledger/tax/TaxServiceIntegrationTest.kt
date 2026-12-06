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
import com.sephilabs.sharedledger.networth.snapshot.Snapshot
import com.sephilabs.sharedledger.networth.snapshot.SnapshotAssetValue
import com.sephilabs.sharedledger.networth.snapshot.SnapshotAssetValueId
import com.sephilabs.sharedledger.networth.snapshot.SnapshotRepository
import com.sephilabs.sharedledger.portfolio.HoldingAssetClass
import com.sephilabs.sharedledger.portfolio.HoldingProvider
import com.sephilabs.sharedledger.portfolio.HoldingRequest
import com.sephilabs.sharedledger.portfolio.HoldingService
import com.sephilabs.sharedledger.portfolio.LotRequest
import com.sephilabs.sharedledger.portfolio.LotType
import com.sephilabs.sharedledger.portfolio.price.PricePoint
import com.sephilabs.sharedledger.portfolio.price.PricePointRepository
import com.sephilabs.sharedledger.common.errors.AppException
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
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
    private val snapshots: SnapshotRepository,
    private val service: TaxService,
    private val preferences: TaxPreferencesService,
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
    fun `a year without settings shows the default country and inherits region and ownership but not amounts`() {
        val (user, household) = seed()
        service.saveSettings(
            household.id, 2024,
            TaxSettingsRequest(country = TaxCountry.ES, esRegion = "ct", partner = true, firstSharePct = BigDecimal("60"), otherIncome = BigDecimal("300")),
            user,
        )

        val s = service.overview(household.id, 2025).settings
        assertThat(s.saved).isFalse()
        assertThat(s.country).isEqualTo(TaxCountry.NL)
        assertThat(s.esRegion).isEqualTo("ct")
        assertThat(s.partner).isTrue()
        assertThat(s.firstSharePct).isEqualByComparingTo("60")
        assertThat(s.otherIncome).isEqualByComparingTo("0")
    }

    @Test
    fun `the household's default country is the residence of years it has not set`() {
        val (user, household) = seed()
        service.saveSettings(household.id, 2024, TaxSettingsRequest(country = TaxCountry.NL), user)
        preferences.save(household.id, TaxPreferencesRequest(TaxCountry.entries, TaxCountry.ES), user)

        val overview = service.overview(household.id, 2025)
        assertThat(overview.settings.country).isEqualTo(TaxCountry.ES)
        assertThat(overview.countries).containsExactly(TaxCountry.NL, TaxCountry.ES)
        assertThat(service.overview(household.id, 2024).settings.country).isEqualTo(TaxCountry.NL)
    }

    @Test
    fun `a disabled country is not computed and a residence saved there reads as the default`() {
        val (user, household) = seed()
        service.saveSettings(household.id, 2025, TaxSettingsRequest(country = TaxCountry.NL), user)
        preferences.save(household.id, TaxPreferencesRequest(listOf(TaxCountry.ES), TaxCountry.ES), user)

        val overview = service.overview(household.id, 2025)
        assertThat(overview.countries).containsExactly(TaxCountry.ES)
        assertThat(overview.settings.country).isEqualTo(TaxCountry.ES)
        assertThat(overview.nl).isNull()
        assertThat(overview.es).isNotNull()
    }

    @Test
    fun `tax preferences need an enabled country that includes the default`() {
        val (user, household) = seed()
        assertThat(preferences.forHousehold(household.id)).isEqualTo(TaxPreferencesDto(TaxCountry.entries, TaxCountry.NL))

        assertThatThrownBy { preferences.save(household.id, TaxPreferencesRequest(emptyList(), TaxCountry.NL), user) }
            .isInstanceOf(AppException::class.java).hasMessageContaining("TAX_COUNTRIES_EMPTY")
        assertThatThrownBy { preferences.save(household.id, TaxPreferencesRequest(listOf(TaxCountry.NL), TaxCountry.ES), user) }
            .isInstanceOf(AppException::class.java).hasMessageContaining("TAX_DEFAULT_COUNTRY_DISABLED")

        preferences.save(household.id, TaxPreferencesRequest(listOf(TaxCountry.ES, TaxCountry.NL, TaxCountry.ES), TaxCountry.ES), user)
        assertThat(preferences.forHousehold(household.id)).isEqualTo(TaxPreferencesDto(TaxCountry.entries, TaxCountry.ES))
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

    @Test
    fun `lots excluded from taxes stay out of box 3 wealth, actual return, and spanish gains`() {
        val (user, household) = seed()
        cash.save(CashAdjustment(householdId = household.id, adjustmentDate = LocalDate.of(2024, 12, 31), amount = BigDecimal("50000"), createdByUserId = user.id, updatedByUserId = user.id))
        val coin = "tax-split-${System.nanoTime()}"
        val holding = crypto(household.id, user, coin)
        // Hidden wallet: cheap 2023 buy + 2025 buy + 2025 sale — must not affect wealth, cash flows, or FIFO cost of reported lots.
        lot(household.id, holding, user, LotType.BUY, LocalDate.of(2023, 1, 1), "2", "1000", includeInTaxes = false)
        lot(household.id, holding, user, LotType.BUY, LocalDate.of(2025, 2, 1), "1", "22000", includeInTaxes = false)
        lot(household.id, holding, user, LotType.SELL, LocalDate.of(2025, 7, 1), "0.5", "28000", includeInTaxes = false)
        // Reported exchange: same BTC holding, 1 BTC bought at 10000, 0.5 sold at 26000 in 2025.
        val reportedBuy = lot(household.id, holding, user, LotType.BUY, LocalDate.of(2024, 6, 1), "1", "10000", includeInTaxes = true)
        lot(household.id, holding, user, LotType.SELL, LocalDate.of(2025, 6, 1), "0.5", "26000", includeInTaxes = true)
        price(coin, LocalDate.of(2024, 12, 31), "20000")
        price(coin, LocalDate.of(2025, 12, 31), "30000")

        val overview = service.overview(household.id, 2025)
        val nl = overview.nl!!
        // On 1 Jan 2025: 1 reported BTC (20000) included, 2 hidden BTC (40000) excluded.
        assertThat(nl.wealth.investments).isEqualByComparingTo("20000")
        assertThat(nl.wealth.excludedInvestments).isEqualByComparingTo("40000")
        // End value 0.5 × 30000 (15000) − start 20000 − net flows (−13000 sale) = +8000.
        assertThat(nl.actual!!.portfolioReturn).isEqualByComparingTo("8000")

        val es = overview.es!!
        // FIFO among included lots only: 0.5 × (26000 − 10000) = 8000 (not 12500 from the excluded 2023 lot).
        assertThat(es.income.gains).isEqualByComparingTo("8000")
        // On 31 Dec 2025: 0.5 reported BTC (15000) included, 2.5 hidden BTC (75000) excluded.
        assertThat(es.wealth.wealth.investments).isEqualByComparingTo("15000")
        assertThat(es.wealth.wealth.excludedInvestments).isEqualByComparingTo("75000")

        // Flipping the reported buy off excludes it immediately.
        holdingService.setLotTaxInclusion(household.id, holding, reportedBuy.id, false, user)
        val afterToggle = service.overview(household.id, 2025).nl!!
        assertThat(afterToggle.wealth.investments).isEqualByComparingTo("0")
        assertThat(afterToggle.wealth.excludedInvestments).isEqualByComparingTo("60000")
    }

    @Test
    fun `excluding all crypto lots yields zero instead of falling back to an older snapshot`() {
        val (user, household) = seed()
        val snap = Snapshot(
            householdId = household.id,
            snapshotDate = LocalDate.of(2024, 12, 15),
            createdByUserId = user.id,
            updatedByUserId = user.id,
        )
        snap.assetValues.add(SnapshotAssetValue(SnapshotAssetValueId(snap.id, "crypto"), BigDecimal("18000.00")))
        snapshots.save(snap)

        val coin = "tax-hidden-all-${System.nanoTime()}"
        val holding = crypto(household.id, user, coin)
        lot(household.id, holding, user, LotType.BUY, LocalDate.of(2024, 6, 1), "1", "10000", includeInTaxes = false)
        price(coin, LocalDate.of(2024, 12, 31), "20000")

        val nl = service.overview(household.id, 2025).nl!!
        assertThat(nl.wealth.investments).isEqualByComparingTo("0")
        assertThat(nl.wealth.excludedInvestments).isEqualByComparingTo("20000")
    }

    @Test
    fun `excluded crypto losses do not carry forward in spain`() {
        val (user, household) = seed()
        val coin = "tax-hidden-loss-${System.nanoTime()}"
        val holding = crypto(household.id, user, coin)
        lot(household.id, holding, user, LotType.BUY, LocalDate.of(2024, 2, 1), "1", "1000", includeInTaxes = false)
        lot(household.id, holding, user, LotType.SELL, LocalDate.of(2024, 3, 1), "1", "400", includeInTaxes = false)
        lot(household.id, holding, user, LotType.BUY, LocalDate.of(2025, 1, 1), "1", "1000", includeInTaxes = true)
        lot(household.id, holding, user, LotType.SELL, LocalDate.of(2025, 3, 1), "1", "1500", includeInTaxes = true)
        service.saveSettings(household.id, 2024, TaxSettingsRequest(country = TaxCountry.ES), user)

        val income = service.overview(household.id, 2025).es!!.income
        assertThat(income.lossesCarriedIn).isEqualByComparingTo("0")
        assertThat(income.base).isEqualByComparingTo("500")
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

    private fun lot(
        householdId: UUID,
        holdingId: UUID,
        user: User,
        type: LotType,
        on: LocalDate,
        qty: String,
        price: String,
        includeInTaxes: Boolean = true,
    ) = holdingService.addLot(
        householdId, holdingId,
        LotRequest(
            type = type,
            tradedOn = on,
            quantity = BigDecimal(qty),
            unitPrice = BigDecimal(price),
            includeInTaxes = includeInTaxes,
        ),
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
