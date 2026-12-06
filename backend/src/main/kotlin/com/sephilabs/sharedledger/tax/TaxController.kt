package com.sephilabs.sharedledger.tax

import com.sephilabs.sharedledger.identity.auth.CurrentUser
import jakarta.validation.Valid
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.util.UUID

@RestController
@RequestMapping("/api/households/{householdId}/taxes")
class TaxController(
    private val service: TaxService,
    private val preferences: TaxPreferencesService,
    private val currentUser: CurrentUser,
) {

    @GetMapping
    fun overview(
        @PathVariable householdId: UUID,
        @RequestParam(required = false) year: Int?,
    ): TaxOverviewDto = service.overview(householdId, year)

    @PutMapping("/settings/{year}")
    fun saveSettings(
        @PathVariable householdId: UUID,
        @PathVariable year: Int,
        @Valid @RequestBody request: TaxSettingsRequest,
    ): TaxSettingsDto = service.saveSettings(householdId, year, request, currentUser.requireUser())

    @GetMapping("/preferences")
    fun preferences(@PathVariable householdId: UUID): TaxPreferencesDto = preferences.forHousehold(householdId)

    @PutMapping("/preferences")
    fun savePreferences(
        @PathVariable householdId: UUID,
        @Valid @RequestBody request: TaxPreferencesRequest,
    ): TaxPreferencesDto = preferences.save(householdId, request, currentUser.requireUser())
}
