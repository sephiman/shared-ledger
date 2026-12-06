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
import java.time.Instant
import java.util.UUID

@Entity
@Table(name = "tax_preferences")
class TaxPreferences(
    @Id
    @Column(name = "household_id", nullable = false, updatable = false)
    var householdId: UUID,

    // CSV of enabled TaxCountry names.
    @Column(name = "countries", nullable = false, length = 16)
    var countries: String,

    @Enumerated(EnumType.STRING)
    @Column(name = "default_country", nullable = false, length = 2)
    var defaultCountry: TaxCountry,

    @Column(name = "updated_by_user_id")
    var updatedByUserId: UUID? = null,

    @Column(name = "updated_at", nullable = false)
    var updatedAt: Instant = Instant.now(),
)

interface TaxPreferencesRepository : JpaRepository<TaxPreferences, UUID> {
    @Modifying
    @Query(value = "DELETE FROM tax_preferences WHERE household_id = :hid", nativeQuery = true)
    fun hardDeleteAllByHouseholdId(@Param("hid") householdId: UUID): Int
}
