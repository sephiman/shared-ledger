package com.sephilabs.sharedledger.tax

import com.sephilabs.sharedledger.common.errors.AppException
import com.sephilabs.sharedledger.identity.user.User
import com.sephilabs.sharedledger.portfolio.RealizedGainsService
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

const val AVERAGE_REGION = "average"

/** Capital and wealth tax estimate of one fiscal year for the Netherlands (Box 3) and Spain (savings income +
 *  wealth tax), from the ledger's own wealth and realized gains. Both countries are computed so either can be
 *  shown; the settings say which one is the tax residence. */
@Service
class TaxService(
    private val settingsRepo: TaxYearSettingsRepository,
    private val preferences: TaxPreferencesService,
    private val wealth: TaxWealthService,
    private val realizedGains: RealizedGainsService,
    private val clock: Clock,
) {
    private val hundred = BigDecimal("100")

    @Transactional(readOnly = true)
    fun overview(householdId: UUID, requestedYear: Int?): TaxOverviewDto {
        val today = LocalDate.now(clock)
        val years = TaxTables.years().filter { it <= today.year }.sortedDescending()
        val year = requestedYear ?: years.firstOrNull() ?: today.year
        if (year !in years) throw AppException.badRequest("TAX_YEAR_UNSUPPORTED")
        val prefs = preferences.forHousehold(householdId)
        val all = settingsRepo.findAllByHouseholdIdOrderByYearAsc(householdId)
        val settings = resolve(all, year, prefs)
        val shares = shares(settings)
        val inProgress = year == today.year
        return TaxOverviewDto(
            year = year,
            years = years,
            inProgress = inProgress,
            countries = prefs.countries,
            settings = settings,
            nl = TaxTables.nl[year]?.takeIf { TaxCountry.NL in prefs.countries }?.let { nl(householdId, it, settings, shares, today) },
            es = TaxTables.es[year]?.takeIf { TaxCountry.ES in prefs.countries }?.let { es(householdId, it, settings, shares, today, all, prefs) },
        )
    }

    @Transactional
    fun saveSettings(householdId: UUID, year: Int, request: TaxSettingsRequest, by: User): TaxSettingsDto {
        if (year !in TaxTables.years()) throw AppException.badRequest("TAX_YEAR_UNSUPPORTED")
        val region = request.esRegion
        if (region != null && region != AVERAGE_REGION && TaxTables.es.values.none { region in it.wealth }) {
            throw AppException.badRequest("TAX_REGION_UNKNOWN")
        }
        val row = settingsRepo.findByHouseholdIdAndYear(householdId, year)
            ?: TaxYearSettings(householdId = householdId, year = year, country = request.country)
        row.country = request.country
        row.esRegion = region
        row.partner = request.partner
        row.firstSharePct = request.firstSharePct.setScale(2, RoundingMode.HALF_EVEN)
        row.otherIncome = money(request.otherIncome)
        row.debtInterest = money(request.debtInterest)
        row.updatedByUserId = by.id
        row.updatedAt = Instant.now(clock)
        return settingsRepo.save(row).toDto(saved = true)
    }

    private fun nl(
        householdId: UUID,
        rules: NlYearRules,
        settings: TaxSettingsDto,
        shares: List<BigDecimal>,
        today: LocalDate,
    ): NlTaxDto {
        val peildatum = LocalDate.of(rules.year, 1, 1)
        val start = wealth.wealthAt(householdId, peildatum)
        // Main home and its mortgage are Box 1, cars for own use and pension rights are outside Box 3.
        val other = start.investments + start.lent + start.otherAssets
        val deemed = NlBox3Calculator.deemed(rules, start.cash, other, start.otherDebts, shares.size)
        val actual = if (!rules.actualReturnRoute) null else {
            val end = minOf(LocalDate.of(rules.year + 1, 1, 1), today)
            val endWealth = wealth.wealthAt(householdId, end)
            val portfolioReturn = endWealth.investments - start.investments -
                wealth.netContributions(householdId, peildatum, end, includeFees = false)
            val lendingInterest = wealth.lendingInterest(householdId, peildatum, end)
            val otherChange = endWealth.otherAssets - start.otherAssets
            val total = portfolioReturn + lendingInterest + otherChange + settings.otherIncome - settings.debtInterest
            NlActualDto(
                from = peildatum,
                to = end,
                complete = end.year > rules.year,
                portfolioReturn = money(portfolioReturn),
                lendingInterest = lendingInterest,
                otherAssetsChange = money(otherChange),
                otherIncome = settings.otherIncome,
                debtInterest = settings.debtInterest,
                total = money(total),
                taxable = money(total.max(BigDecimal.ZERO)),
                tax = NlBox3Calculator.tax(rules, total),
            )
        }
        val actualApplies = actual != null && NlBox3Calculator.actualApplies(deemed, actual.total)
        val tax = if (actualApplies) actual.tax else deemed.tax
        return NlTaxDto(
            paramsYear = rules.year,
            peildatum = peildatum,
            wealth = start.toDto(),
            params = NlParamsDto(
                rules.exemptPerPerson, rules.debtThresholdPerPerson, rules.rateSavings, rules.rateOther,
                rules.rateDebts, rules.taxRate, rules.provisional,
            ),
            deemed = deemed.toDto(),
            actual = actual,
            actualApplies = actualApplies,
            tax = tax,
            persons = shares.map { PersonTaxDto(it, money(tax.multiply(it, TAX_MC).divide(hundred, TAX_MC))) },
        )
    }

    private fun es(
        householdId: UUID,
        rules: EsYearRules,
        settings: TaxSettingsDto,
        shares: List<BigDecimal>,
        today: LocalDate,
        all: List<TaxYearSettings>,
        prefs: TaxPreferencesDto,
    ): EsTaxDto {
        val region = settings.esRegion?.takeIf { it in rules.wealth } ?: AVERAGE_REGION
        val regionRule = rules.wealth[region]
        val carried = carriedLosses(householdId, rules.year, all, prefs)
        val income = EsTaxCalculator.income(
            savingsScale(rules, region), netGains(householdId, rules.year), settings.otherIncome, carried, shares,
        )

        // Wealth tax accrues on 31 December; a running year uses today's wealth.
        val date = minOf(LocalDate.of(rules.year, 12, 31), today)
        val w = wealth.wealthAt(householdId, date)
        val taxable = w.cash + w.investments + w.lent + w.vehicles + w.otherAssets
        val homeNet = w.property - w.mortgage
        fun persons(rule: EsWealthRule) = EsTaxCalculator.wealth(rule, taxable, homeNet, w.otherDebts, shares)
        val regions = rules.wealth.map { (code, rule) ->
            EsRegionTaxDto(code, rule.exempt, rule.rebate, money(persons(rule).sumOf { it.tax }), rule.approximate)
        }
        val selected = regionRule?.let { persons(it) } ?: emptyList()
        val wealthTax =
            if (region == AVERAGE_REGION) money(regions.sumOf { it.tax }.divide(BigDecimal(regions.size), TAX_MC))
            else money(selected.sumOf { it.tax })
        return EsTaxDto(
            paramsYear = rules.year,
            provisional = regionRule?.approximate ?: false,
            income = EsIncomeDto(
                gains = income.gains,
                otherIncome = income.otherIncome,
                lossesCarriedIn = money(carried),
                lossesUsed = income.lossesUsed,
                lossesOffsetAgainstIncome = income.lossesOffsetAgainstIncome,
                base = income.base,
                lossesLeft = income.lossesLeft,
                tax = income.tax,
                persons = income.persons.map { (share, tax) -> PersonTaxDto(share, tax) },
            ),
            wealth = EsWealthDto(
                date = date,
                wealth = w.toDto(),
                region = region,
                persons = selected.map {
                    EsWealthPersonDto(it.sharePct, it.net, it.homeExempt, it.base, it.quota, it.rebate, it.solidarity, it.tax)
                },
                tax = wealthTax,
                regions = regions,
            ),
            tax = money(income.tax + wealthTax),
        )
    }

    /** Capital losses from the previous four years still unused at the start of [year], replaying only years the
     *  household was resident in Spain and the tables cover. */
    private fun carriedLosses(householdId: UUID, year: Int, all: List<TaxYearSettings>, prefs: TaxPreferencesDto): BigDecimal {
        val pending = ArrayDeque<Pair<Int, BigDecimal>>()
        for (y in (year - 4) until year) {
            val rules = TaxTables.es[y] ?: continue
            val s = resolve(all, y, prefs)
            if (s.country != TaxCountry.ES) continue
            pending.removeAll { it.first < y - 4 }
            val carried = pending.sumOf { it.second }
            val net = netGains(householdId, y)
            val r = EsTaxCalculator.income(savingsScale(rules, s.esRegion), net, s.otherIncome, carried, listOf(hundred))
            var used = r.lossesUsed
            while (used.signum() > 0 && pending.isNotEmpty()) {
                val (origin, amount) = pending.removeFirst()
                if (amount > used) pending.addFirst(origin to amount - used)
                used -= amount.min(used)
            }
            if (net.signum() < 0) pending.addLast(y to net.negate() - r.lossesOffsetAgainstIncome)
        }
        pending.removeAll { it.first < year - 4 }
        return pending.sumOf { it.second }
    }

    /** Foral territories tax savings on their own scale; everywhere else (and the average) uses the common one. */
    private fun savingsScale(rules: EsYearRules, region: String?): List<Bracket> =
        region?.let { rules.wealth[it]?.savingsBrackets } ?: rules.savingsBrackets

    private fun netGains(householdId: UUID, year: Int): BigDecimal = realizedGains.forYear(householdId, year).net

    private fun shares(s: TaxSettingsDto): List<BigDecimal> =
        if (s.partner) listOf(s.firstSharePct, hundred - s.firstSharePct) else listOf(hundred)

    /** The year's own row, else the default country with region and ownership inherited from the closest earlier
     *  (then later) year; the money inputs are never inherited since they belong to one year. A residence in a
     *  country that is no longer enabled also reads as the default. */
    private fun resolve(all: List<TaxYearSettings>, year: Int, prefs: TaxPreferencesDto): TaxSettingsDto {
        all.firstOrNull { it.year == year }?.let { own ->
            val dto = own.toDto(saved = true)
            return if (own.country in prefs.countries) dto else dto.copy(country = prefs.defaultCountry)
        }
        val near = all.lastOrNull { it.year < year } ?: all.firstOrNull { it.year > year }
        return TaxSettingsDto(
            country = prefs.defaultCountry,
            esRegion = near?.esRegion,
            partner = near?.partner ?: false,
            firstSharePct = near?.firstSharePct ?: BigDecimal("50.00"),
            otherIncome = BigDecimal.ZERO.setScale(2),
            debtInterest = BigDecimal.ZERO.setScale(2),
            saved = false,
        )
    }

    private fun TaxYearSettings.toDto(saved: Boolean) =
        TaxSettingsDto(country, esRegion, partner, firstSharePct, otherIncome, debtInterest, saved)

    private fun NlDeemed.toDto() =
        NlDeemedDto(savings, other, debts, debtsCounted, base, exempt, taxableBase, deemedReturn, taxableShare, benefit, tax)
}
