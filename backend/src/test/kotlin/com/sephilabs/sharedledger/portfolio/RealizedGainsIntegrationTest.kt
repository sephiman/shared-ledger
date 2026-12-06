package com.sephilabs.sharedledger.portfolio

import com.sephilabs.sharedledger.IntegrationTestBase
import com.sephilabs.sharedledger.household.Household
import com.sephilabs.sharedledger.household.HouseholdRepository
import com.sephilabs.sharedledger.identity.user.User
import com.sephilabs.sharedledger.identity.user.UserRepository
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

class RealizedGainsIntegrationTest @Autowired constructor(
    private val users: UserRepository,
    private val households: HouseholdRepository,
    private val holdingService: HoldingService,
    private val service: RealizedGainsService,
) : IntegrationTestBase() {

    @Test
    fun `sales are grouped by year with a FIFO cost that reaches into earlier years`() {
        val (user, household) = seed()
        val fund = fund(household.id, user, "FND")
        lot(household.id, fund, user, LotType.BUY, LocalDate.of(2025, 1, 10), "10", "100", fee = "5")
        lot(household.id, fund, user, LotType.BUY, LocalDate.of(2026, 1, 10), "10", "200")
        lot(household.id, fund, user, LotType.SELL, LocalDate.of(2026, 3, 1), "15", "300", fee = "10")
        val other = fund(household.id, user, "OTH")
        lot(household.id, other, user, LotType.BUY, LocalDate.of(2025, 2, 1), "2", "50")
        lot(household.id, other, user, LotType.SELL, LocalDate.of(2025, 6, 1), "1", "30")

        val latest = service.forYear(household.id, null)
        assertThat(latest.years).containsExactly(2026, 2025)
        assertThat(latest.year).isEqualTo(2026)
        val sale = latest.rows.single()
        // 15 × 300 − 10 fee.
        assertThat(sale.proceeds).isEqualByComparingTo("4490")
        // FIFO: the 2025 lot with its fee (1005) plus 5 of the 2026 units (1000).
        assertThat(sale.costBasis).isEqualByComparingTo("2005")
        assertThat(sale.result).isEqualByComparingTo("2485")
        assertThat(latest.net).isEqualByComparingTo("2485")
        assertThat(latest.losses).isEqualByComparingTo("0")

        val earlier = service.forYear(household.id, 2025)
        assertThat(earlier.rows.map { it.symbol }).containsExactly("OTH")
        assertThat(earlier.costBasis).isEqualByComparingTo("50")
        assertThat(earlier.losses).isEqualByComparingTo("-20")
        assertThat(earlier.gains).isEqualByComparingTo("0")

        val csv = service.csv(household.id, 2026).lines()
        assertThat(csv[0]).startsWith("traded_on;asset_class;symbol")
        assertThat(csv[1]).isEqualTo("2026-03-01;fund;FND;;;15;300;EUR;10;4490,00;2005,00;2485,00")
    }

    @Test
    fun `a household without sales has no years`() {
        val (user, household) = seed()
        val fund = fund(household.id, user, "FND")
        lot(household.id, fund, user, LotType.BUY, LocalDate.of(2026, 1, 10), "1", "100")

        val dto = service.forYear(household.id, null)
        assertThat(dto.years).isEmpty()
        assertThat(dto.year).isNull()
        assertThat(dto.rows).isEmpty()
    }

    @Test
    fun `excluded lots are dropped before FIFO replay when filtering for taxes`() {
        val (user, household) = seed()
        val coin = holdingService.create(household.id, HoldingRequest(assetClass = HoldingAssetClass.crypto, symbol = "BTC"), user).id
        // Unreported earlier cheap buy + unreported sale.
        lot(household.id, coin, user, LotType.BUY, LocalDate.of(2024, 1, 1), "1", "1000", includeInTaxes = false)
        lot(household.id, coin, user, LotType.SELL, LocalDate.of(2026, 2, 1), "0.5", "5000", includeInTaxes = false)
        // Reported buy + reported sale.
        lot(household.id, coin, user, LotType.BUY, LocalDate.of(2025, 1, 1), "1", "3000", includeInTaxes = true)
        lot(household.id, coin, user, LotType.SELL, LocalDate.of(2026, 4, 1), "0.5", "4000", includeInTaxes = true)

        val taxView = service.forYear(household.id, 2026)
        assertThat(taxView.rows).hasSize(1)
        assertThat(taxView.proceeds).isEqualByComparingTo("2000")
        // Cost basis comes from the reported 3000 buy (1500), not the excluded 1000 buy (500).
        assertThat(taxView.costBasis).isEqualByComparingTo("1500")
        assertThat(taxView.net).isEqualByComparingTo("500")

        val allView = service.forYear(household.id, 2026, onlyTaxIncluded = false)
        assertThat(allView.rows).hasSize(2)
    }

    private fun fund(householdId: UUID, user: User, symbol: String): UUID =
        holdingService.create(householdId, HoldingRequest(assetClass = HoldingAssetClass.fund, symbol = symbol), user).id

    private fun lot(
        householdId: UUID,
        holdingId: UUID,
        user: User,
        type: LotType,
        on: LocalDate,
        quantity: String,
        unitPrice: String,
        fee: String? = null,
        includeInTaxes: Boolean = true,
    ) = holdingService.addLot(
        householdId, holdingId,
        LotRequest(
            type = type,
            tradedOn = on,
            quantity = BigDecimal(quantity),
            unitPrice = BigDecimal(unitPrice),
            fee = fee?.let(::BigDecimal),
            includeInTaxes = includeInTaxes,
        ),
        user,
    )

    private fun seed(): Pair<User, Household> {
        val user = users.save(User(email = "rg${System.nanoTime()}@example.com", passwordHash = "x", locale = "en"))
        val household = households.save(Household(name = "H", currency = "EUR", defaultLocale = "en"))
        return user to household
    }
}
