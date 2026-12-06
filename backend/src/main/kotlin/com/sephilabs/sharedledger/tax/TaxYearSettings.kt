package com.sephilabs.sharedledger.tax

import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.EnumType
import jakarta.persistence.Enumerated
import jakarta.persistence.Id
import jakarta.persistence.Table
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import java.math.BigDecimal
import java.time.Instant
import java.util.UUID

enum class TaxCountry { NL, ES }

/** Tax residence and manual inputs of one fiscal year. A year without a row inherits the closest earlier one. */
@Entity
@Table(name = "tax_year_settings")
class TaxYearSettings(
    @Id
    @Column(name = "id", nullable = false, updatable = false)
    var id: UUID = UUID.randomUUID(),

    @Column(name = "household_id", nullable = false)
    var householdId: UUID,

    @Column(name = "year", nullable = false)
    var year: Int,

    @Enumerated(EnumType.STRING)
    @Column(name = "country", nullable = false, length = 2)
    var country: TaxCountry,

    // A region code from [EsTaxTables], or "average"; null until chosen.
    @Column(name = "es_region", length = 16)
    var esRegion: String? = null,

    @Column(name = "partner", nullable = false)
    var partner: Boolean = false,

    // Share of everything owned by the first person when [partner]; the second owns the rest.
    @Column(name = "first_share_pct", nullable = false, precision = 5, scale = 2)
    var firstSharePct: BigDecimal = BigDecimal("50"),

    // Interest and dividends received in the year (the ledger does not tag them).
    @Column(name = "other_income", nullable = false, precision = 15, scale = 2)
    var otherIncome: BigDecimal = BigDecimal.ZERO,

    // Interest paid on non-mortgage debts in the year.
    @Column(name = "debt_interest", nullable = false, precision = 15, scale = 2)
    var debtInterest: BigDecimal = BigDecimal.ZERO,

    @Column(name = "updated_by_user_id")
    var updatedByUserId: UUID? = null,

    @Column(name = "updated_at", nullable = false)
    var updatedAt: Instant = Instant.now(),
)

interface TaxYearSettingsRepository : JpaRepository<TaxYearSettings, UUID> {
    fun findAllByHouseholdIdOrderByYearAsc(householdId: UUID): List<TaxYearSettings>

    fun findByHouseholdIdAndYear(householdId: UUID, year: Int): TaxYearSettings?

    @Modifying
    @Query(value = "DELETE FROM tax_year_settings WHERE household_id = :hid", nativeQuery = true)
    fun hardDeleteAllByHouseholdId(@Param("hid") householdId: UUID): Int
}
