package com.sephilabs.sharedledger.tax

import com.sephilabs.sharedledger.common.errors.AppException
import com.sephilabs.sharedledger.identity.user.User
import org.springframework.data.repository.findByIdOrNull
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Clock
import java.time.Instant
import java.util.UUID

@Service
class TaxPreferencesService(
    private val repo: TaxPreferencesRepository,
    private val clock: Clock,
) {

    /** Both countries with the Netherlands as default until the household saves its own choice. */
    @Transactional(readOnly = true)
    fun forHousehold(householdId: UUID): TaxPreferencesDto {
        val row = repo.findByIdOrNull(householdId) ?: return TaxPreferencesDto(TaxCountry.entries, TaxCountry.NL)
        val countries = parse(row.countries).ifEmpty { TaxCountry.entries }
        val default = row.defaultCountry.takeIf { it in countries } ?: countries.first()
        return TaxPreferencesDto(countries, default)
    }

    @Transactional
    fun save(householdId: UUID, request: TaxPreferencesRequest, by: User): TaxPreferencesDto {
        val countries = TaxCountry.entries.filter { it in request.countries }
        if (countries.isEmpty()) throw AppException.badRequest("TAX_COUNTRIES_EMPTY")
        if (request.defaultCountry !in countries) throw AppException.badRequest("TAX_DEFAULT_COUNTRY_DISABLED")
        val row = repo.findByIdOrNull(householdId)
            ?: TaxPreferences(householdId = householdId, countries = "", defaultCountry = request.defaultCountry)
        row.countries = countries.joinToString(",") { it.name }
        row.defaultCountry = request.defaultCountry
        row.updatedByUserId = by.id
        row.updatedAt = Instant.now(clock)
        repo.save(row)
        return TaxPreferencesDto(countries, request.defaultCountry)
    }

    private fun parse(csv: String): List<TaxCountry> {
        val names = csv.split(',').toSet()
        return TaxCountry.entries.filter { it.name in names }
    }
}
