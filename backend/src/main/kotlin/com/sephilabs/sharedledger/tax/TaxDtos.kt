package com.sephilabs.sharedledger.tax

import com.fasterxml.jackson.annotation.JsonFormat
import com.sephilabs.sharedledger.networth.liability.LiabilityType
import jakarta.validation.constraints.DecimalMax
import jakarta.validation.constraints.DecimalMin
import jakarta.validation.constraints.NotNull
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

data class TaxSettingsDto(
    val country: TaxCountry,
    val esRegion: String?,
    val partner: Boolean,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val firstSharePct: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherIncome: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val debtInterest: BigDecimal,
    // False while the year only inherits an earlier year's settings (or the defaults).
    val saved: Boolean,
)

data class TaxSettingsRequest(
    @field:NotNull val country: TaxCountry,
    val esRegion: String? = null,
    val partner: Boolean = false,
    @field:DecimalMin("0") @field:DecimalMax("100") val firstSharePct: BigDecimal = BigDecimal("50"),
    @field:DecimalMin("0") val otherIncome: BigDecimal = BigDecimal.ZERO,
    @field:DecimalMin("0") val debtInterest: BigDecimal = BigDecimal.ZERO,
)

data class TaxPreferencesDto(
    val countries: List<TaxCountry>,
    val defaultCountry: TaxCountry,
)

data class TaxPreferencesRequest(
    @field:NotNull val countries: List<TaxCountry>,
    @field:NotNull val defaultCountry: TaxCountry,
)

data class TaxWealthDto(
    val date: LocalDate,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val cash: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val investments: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val excludedInvestments: BigDecimal = BigDecimal.ZERO,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val lent: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val property: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val vehicles: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherAssets: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val pension: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val mortgage: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherDebts: BigDecimal,
    val debts: List<TaxDebtDto>,
)

data class TaxDebtDto(
    val id: UUID,
    val name: String,
    val type: LiabilityType,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val balance: BigDecimal,
)

fun TaxWealth.toDto() = TaxWealthDto(
    date, cash, investments, excludedInvestments, lent, property, vehicles, otherAssets, pension, mortgage, otherDebts,
    debts.map { TaxDebtDto(it.id, it.name, it.type, it.balance) },
)

data class PersonTaxDto(
    @JsonFormat(shape = JsonFormat.Shape.STRING) val sharePct: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
)

data class NlParamsDto(
    @JsonFormat(shape = JsonFormat.Shape.STRING) val exemptPerPerson: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val debtThresholdPerPerson: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val rateSavings: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val rateOther: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val rateDebts: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val taxRate: BigDecimal,
    // Which of the deemed rates are still provisional (set definitively after the year ends).
    val provisional: List<String>,
)

data class NlDeemedDto(
    @JsonFormat(shape = JsonFormat.Shape.STRING) val savings: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherAssets: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val debts: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val debtsCounted: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val base: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val exempt: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val taxableBase: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val deemedReturn: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val taxableShare: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val benefit: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
)

data class NlActualDto(
    val from: LocalDate,
    val to: LocalDate,
    // False while the year is still running: the figures are year to date.
    val complete: Boolean,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val portfolioReturn: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val lendingInterest: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherAssetsChange: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherIncome: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val debtInterest: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val total: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val taxable: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
)

data class NlTaxDto(
    val paramsYear: Int,
    val peildatum: LocalDate,
    val wealth: TaxWealthDto,
    val params: NlParamsDto,
    val deemed: NlDeemedDto,
    // Null for years the counter-evidence scheme does not cover.
    val actual: NlActualDto?,
    // True when the actual-return route pays less, so the estimate uses it.
    val actualApplies: Boolean,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
    val persons: List<PersonTaxDto>,
)

data class EsIncomeDto(
    @JsonFormat(shape = JsonFormat.Shape.STRING) val gains: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val otherIncome: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val lossesCarriedIn: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val lossesUsed: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val lossesOffsetAgainstIncome: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val base: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val lossesLeft: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
    val persons: List<PersonTaxDto>,
)

data class EsWealthPersonDto(
    @JsonFormat(shape = JsonFormat.Shape.STRING) val sharePct: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val net: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val homeExempt: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val base: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val quota: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val rebate: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val solidarity: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
)

data class EsRegionTaxDto(
    val region: String,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val exempt: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val rebate: BigDecimal,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
    // Figures not confirmed from a primary source (Navarra's savings scale and solidarity tax, some foral years).
    val approximate: Boolean,
)

data class EsWealthDto(
    val date: LocalDate,
    val wealth: TaxWealthDto,
    // The selected region, or "average" (then persons is empty and tax is the mean over [regions]).
    val region: String,
    val persons: List<EsWealthPersonDto>,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
    val regions: List<EsRegionTaxDto>,
)

data class EsTaxDto(
    val paramsYear: Int,
    // The selected region's figures are partly unconfirmed.
    val provisional: Boolean,
    val income: EsIncomeDto,
    val wealth: EsWealthDto,
    @JsonFormat(shape = JsonFormat.Shape.STRING) val tax: BigDecimal,
)

data class TaxOverviewDto(
    val year: Int,
    // Fiscal years with official parameters, newest first.
    val years: List<Int>,
    val inProgress: Boolean,
    // Countries enabled in the household's tax preferences; only these are computed.
    val countries: List<TaxCountry>,
    val settings: TaxSettingsDto,
    val nl: NlTaxDto?,
    val es: EsTaxDto?,
)
