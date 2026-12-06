package com.sephilabs.sharedledger.tax

import com.sephilabs.sharedledger.common.Money
import com.sephilabs.sharedledger.lending.LendingBalanceCalculator
import com.sephilabs.sharedledger.lending.LendingPaymentRepository
import com.sephilabs.sharedledger.lending.LendingRepository
import com.sephilabs.sharedledger.lending.LendingStatus
import com.sephilabs.sharedledger.networth.asset.AssetRepository
import com.sephilabs.sharedledger.networth.asset.AssetType
import com.sephilabs.sharedledger.networth.liability.LiabilityRepository
import com.sephilabs.sharedledger.networth.liability.LiabilityType
import com.sephilabs.sharedledger.networth.snapshot.AutoSnapshotService
import com.sephilabs.sharedledger.networth.snapshot.CASH_CLASS
import com.sephilabs.sharedledger.portfolio.ASSET_CLASS_TO_SNAPSHOT_CODE
import com.sephilabs.sharedledger.portfolio.PortfolioValuationService
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

/** What the household owns and owes at a date, in the buckets both tax systems care about (base currency). */
data class TaxWealth(
    val date: LocalDate,
    val cash: BigDecimal,
    // Portfolio and manually tracked investment classes (ETFs, stocks, funds, crypto).
    val investments: BigDecimal,
    // Portfolio value belonging to lots marked excluded from taxes (shown for transparency, never taxed).
    val excludedInvestments: BigDecimal = BigDecimal.ZERO,
    // Outstanding money lent to others (principal + accrued interest).
    val lent: BigDecimal,
    val property: BigDecimal,
    val vehicles: BigDecimal,
    val otherAssets: BigDecimal,
    // Pension plans: outside both Box 3 and the Spanish wealth tax.
    val pension: BigDecimal,
    val mortgage: BigDecimal,
    val otherDebts: BigDecimal,
    // Each active liability's balance at the date, so its type (own-home mortgage or not) can be set from the page.
    val debts: List<TaxDebt> = emptyList(),
)

data class TaxDebt(val id: UUID, val name: String, val type: LiabilityType, val balance: BigDecimal)

private const val PENSION_CLASS = "pension"

@Service
class TaxWealthService(
    private val autoSnapshots: AutoSnapshotService,
    private val assets: AssetRepository,
    private val liabilities: LiabilityRepository,
    private val lendings: LendingRepository,
    private val lendingPayments: LendingPaymentRepository,
    private val valuation: PortfolioValuationService,
) {

    /** Reuses the scheduled-snapshot builder, so values come from the same sources (and fallbacks) a snapshot on
     *  [date] would record; lendings are added because snapshots do not track them. */
    @Transactional(readOnly = true)
    fun wealthAt(householdId: UUID, date: LocalDate): TaxWealth {
        val request = autoSnapshots.buildRequest(householdId, date)
        // Replace portfolio-priced classes with their tax-included valuation rather than filtering inside
        // AutoSnapshotService, so excluding all lots of a class yields 0 instead of falling back to an older snapshot.
        val fullValuation = valuation.valuationAt(householdId, date)
        val pricedClasses = fullValuation.holdings
            .filter { it.unitPrice != null }
            .mapNotNull { ASSET_CLASS_TO_SNAPSHOT_CODE[it.assetClass] }
            .toSet()
        val taxValuation = valuation.valuationAt(householdId, date, onlyTaxIncluded = true)
        val investmentAssets = request.assets.filter { it.assetClassCode != CASH_CLASS && it.assetClassCode != PENSION_CLASS }
        val fullInvestments = investmentAssets.sumOf { it.value }
        val taxInvestments = investmentAssets.sumOf {
            if (it.assetClassCode in pricedClasses) taxValuation.byClass[it.assetClassCode] ?: BigDecimal.ZERO
            else it.value
        }
        val excludedInvestments = (fullInvestments - taxInvestments).max(BigDecimal.ZERO)

        val assetTypes = assets.findAllByHouseholdIdAndActiveTrueOrderByNameAsc(householdId).associate { it.id to it.type }
        val activeLiabilities = liabilities.findAllByHouseholdIdAndActiveTrueOrderByNameAsc(householdId)
        val liabilityTypes = activeLiabilities.associate { it.id to it.type }
        val balances = request.liabilities.associate { it.liabilityId to it.balance }
        fun namedAssets(type: AssetType) =
            request.namedAssets.filter { assetTypes[it.assetId] == type }.sumOf { it.value }
        fun debts(type: LiabilityType) =
            request.liabilities.filter { liabilityTypes[it.liabilityId] == type }.sumOf { it.balance }
        return TaxWealth(
            date = date,
            cash = Money.normalize(request.assets.filter { it.assetClassCode == CASH_CLASS }.sumOf { it.value }),
            investments = Money.normalize(taxInvestments),
            excludedInvestments = Money.normalize(excludedInvestments),
            lent = lentAt(householdId, date),
            property = Money.normalize(namedAssets(AssetType.property)),
            vehicles = Money.normalize(namedAssets(AssetType.vehicle)),
            otherAssets = Money.normalize(namedAssets(AssetType.other)),
            pension = Money.normalize(request.assets.filter { it.assetClassCode == PENSION_CLASS }.sumOf { it.value }),
            mortgage = Money.normalize(debts(LiabilityType.mortgage)),
            otherDebts = Money.normalize(debts(LiabilityType.other_debt)),
            debts = activeLiabilities.map { TaxDebt(it.id, it.name, it.type, Money.normalize(balances[it.id] ?: BigDecimal.ZERO)) },
        )
    }

    /** Net money put into the portfolio between the two dates (buys − sale proceeds), so a change in value can be
     *  split into return and contributions. [from] exclusive, [to] inclusive, like the peildatum convention. Without
     *  [includeFees] trades count at gross value, so fees are not quietly deducted from the return. */
    @Transactional(readOnly = true)
    fun netContributions(householdId: UUID, from: LocalDate, to: LocalDate, includeFees: Boolean = true): BigDecimal =
        Money.normalize(
            valuation.cashFlows(householdId, includeFees = includeFees, onlyTaxIncluded = true)
                .filter { (d, _) -> d.isAfter(from) && !d.isAfter(to) }
                .sumOf { it.second },
        )

    /** Interest collected on lendings between the two dates ([from] exclusive, [to] inclusive). */
    @Transactional(readOnly = true)
    fun lendingInterest(householdId: UUID, from: LocalDate, to: LocalDate): BigDecimal {
        val all = lendings.findAllByHouseholdId(householdId)
        if (all.isEmpty()) return BigDecimal.ZERO
        val payments = lendingPayments.findAllByLendingIdsOrderByPaymentDateAsc(all.map { it.id }).groupBy { it.lendingId }
        return Money.normalize(
            all.sumOf { lending ->
                LendingBalanceCalculator.compute(lending, payments[lending.id] ?: emptyList(), to).allocations
                    .filter { it.paymentDate.isAfter(from) && !it.paymentDate.isAfter(to) }
                    .sumOf { it.interestPaid }
            },
        )
    }

    private fun lentAt(householdId: UUID, date: LocalDate): BigDecimal {
        val open = lendings.findAllByHouseholdId(householdId).filter { lending ->
            !lending.startDate.isAfter(date) &&
                // Settled or written off on/before the date: nothing left to claim.
                (lending.status == LendingStatus.active || lending.closedDate?.isAfter(date) == true)
        }
        if (open.isEmpty()) return BigDecimal.ZERO
        val payments = lendingPayments.findAllByLendingIdsOrderByPaymentDateAsc(open.map { it.id }).groupBy { it.lendingId }
        return Money.normalize(
            open.sumOf { LendingBalanceCalculator.compute(it, payments[it.id] ?: emptyList(), date).totalOutstanding },
        )
    }
}
