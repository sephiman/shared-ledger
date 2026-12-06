package com.sephilabs.sharedledger.portfolio

import com.sephilabs.sharedledger.common.errors.AppException
import com.sephilabs.sharedledger.common.Csv
import com.sephilabs.sharedledger.household.HouseholdRepository
import com.sephilabs.sharedledger.household.getOrThrow
import com.sephilabs.sharedledger.identity.auth.CurrentUser
import com.sephilabs.sharedledger.observability.AppMetrics
import com.sephilabs.sharedledger.portfolio.benchmark.BenchmarkDto
import com.sephilabs.sharedledger.portfolio.benchmark.BenchmarkSeriesResponseDto
import com.sephilabs.sharedledger.portfolio.benchmark.BenchmarkWhatIfDto
import com.sephilabs.sharedledger.portfolio.benchmark.BenchmarkService
import com.sephilabs.sharedledger.portfolio.price.ManualPriceRefreshService
import com.sephilabs.sharedledger.portfolio.price.ManualRefreshOutcome
import com.sephilabs.sharedledger.portfolio.price.SymbolCandidate
import jakarta.validation.Valid
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PatchMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.time.LocalDate
import java.util.UUID

@RestController
@RequestMapping("/api/households/{householdId}/portfolio")
class PortfolioController(
    private val service: HoldingService,
    private val valuation: PortfolioValuationService,
    private val benchmarks: BenchmarkService,
    private val manualRefresh: ManualPriceRefreshService,
    private val symbolSearch: SymbolSearchService,
    private val currentUser: CurrentUser,
    private val households: HouseholdRepository,
    private val realizedGains: RealizedGainsService,
    private val metrics: AppMetrics,
) {

    @GetMapping("/export.csv")
    fun exportCsv(@PathVariable householdId: UUID): ResponseEntity<String> {
        val csv = service.exportCsv(householdId)
        return Csv.download(households.getOrThrow(householdId).name, "portfolio", csv)
    }

    @GetMapping("/realized-gains")
    fun realizedGains(
        @PathVariable householdId: UUID,
        @RequestParam(required = false) year: Int?,
        @RequestParam(defaultValue = "true") onlyTaxIncluded: Boolean,
    ): RealizedGainsDto = realizedGains.forYear(householdId, year, onlyTaxIncluded)

    @GetMapping("/realized-gains.csv")
    fun realizedGainsCsv(
        @PathVariable householdId: UUID,
        @RequestParam(required = false) year: Int?,
        @RequestParam(defaultValue = "true") onlyTaxIncluded: Boolean,
    ): ResponseEntity<String> {
        val csv = realizedGains.csv(householdId, year, onlyTaxIncluded)
        val suffix = year?.let { "realized-gains-$it" } ?: "realized-gains"
        return Csv.download(households.getOrThrow(householdId).name, suffix, csv)
    }

    @GetMapping("/symbol-search")
    fun searchSymbols(
        @PathVariable householdId: UUID,
        @RequestParam assetClass: HoldingAssetClass,
        @RequestParam q: String,
    ): List<SymbolCandidate> = symbolSearch.search(assetClass, q)

    @GetMapping("/summary")
    fun summary(@PathVariable householdId: UUID): PortfolioSummaryDto = valuation.summary(householdId)

    /** "Refresh now" for this household's series; 202 when a run started, 200 when it is already running or
     *  cooling down. The run is off-thread: poll the GET until `running` clears. */
    @PostMapping("/refresh-prices")
    fun refreshPrices(@PathVariable householdId: UUID): ResponseEntity<PriceRefreshTriggerDto> {
        val trigger = manualRefresh.trigger(householdId)
        val status = if (trigger.outcome == ManualRefreshOutcome.STARTED) 202 else 200
        return ResponseEntity.status(status).body(trigger.toDto())
    }

    @GetMapping("/refresh-prices")
    fun refreshPricesStatus(@PathVariable householdId: UUID): PriceRefreshStatusDto =
        manualRefresh.status(householdId).toDto()

    @GetMapping("/valuation")
    fun valuationAt(
        @PathVariable householdId: UUID,
        @RequestParam date: LocalDate,
    ): PortfolioValuationDto = valuation.valuationAt(householdId, date)

    @GetMapping("/evolution")
    fun evolution(
        @PathVariable householdId: UUID,
        @RequestParam(required = false) from: LocalDate?,
        @RequestParam(required = false) to: LocalDate?,
        @RequestParam(required = false) assetClass: HoldingAssetClass?,
        @RequestParam(required = false) holdingId: UUID?,
    ): PortfolioEvolutionDto = valuation.evolution(householdId, from, to, assetClass, holdingId)

    /** Enabled benchmarks plus their stored-data extent, for the ROI-chart overlay selector. */
    @GetMapping("/monthly-returns")
    fun monthlyReturns(
        @PathVariable householdId: UUID,
        @RequestParam(required = false) assetClass: HoldingAssetClass?,
        @RequestParam(required = false) holdingId: UUID?,
    ): MonthlyReturnsDto = metrics.analyticsTimer("portfolio_monthly_returns").record<MonthlyReturnsDto> {
        valuation.monthlyReturns(householdId, assetClass, holdingId)
    }

    /** The same cash flows replayed into one benchmark, for the "what if" line on the value chart. */
    @GetMapping("/benchmark-what-if")
    fun benchmarkWhatIf(
        @PathVariable householdId: UUID,
        @RequestParam key: String,
        @RequestParam(required = false) from: LocalDate?,
        @RequestParam(required = false) to: LocalDate?,
        @RequestParam(required = false) assetClass: HoldingAssetClass?,
        @RequestParam(required = false) holdingId: UUID?,
    ): BenchmarkWhatIfDto = benchmarks.whatIf(householdId, from, to, assetClass, holdingId, key)
        ?: throw AppException.notFound("BENCHMARK_NOT_FOUND")

    @GetMapping("/benchmarks")
    fun benchmarks(@PathVariable householdId: UUID): List<BenchmarkDto> = benchmarks.list()

    /** Normalized TWR (EUR terms) for the selected benchmarks over the same window the ROI curve covers.
     *  `keys` is comma-separated; empty returns all. */
    @GetMapping("/benchmark-series")
    fun benchmarkSeries(
        @PathVariable householdId: UUID,
        @RequestParam(required = false) from: LocalDate?,
        @RequestParam(required = false) to: LocalDate?,
        @RequestParam(required = false) assetClass: HoldingAssetClass?,
        @RequestParam(required = false) holdingId: UUID?,
        @RequestParam(required = false) keys: List<String>?,
    ): BenchmarkSeriesResponseDto = metrics.analyticsTimer("portfolio_benchmarks").record<BenchmarkSeriesResponseDto> {
        benchmarks.series(householdId, from, to, assetClass, holdingId, keys ?: emptyList())
    }

    @GetMapping("/holdings")
    fun list(@PathVariable householdId: UUID): List<HoldingDto> = service.list(householdId)

    @GetMapping("/holdings/{id}")
    fun get(@PathVariable householdId: UUID, @PathVariable id: UUID): HoldingDto =
        service.get(householdId, id)

    @PostMapping("/holdings")
    fun create(
        @PathVariable householdId: UUID,
        @Valid @RequestBody body: HoldingRequest,
    ): ResponseEntity<HoldingDto> =
        ResponseEntity.status(201).body(service.create(householdId, body, currentUser.requireUser()))

    @PatchMapping("/holdings/{id}")
    fun update(
        @PathVariable householdId: UUID,
        @PathVariable id: UUID,
        @Valid @RequestBody body: HoldingUpdateRequest,
    ): HoldingDto = service.update(householdId, id, body, currentUser.requireUser())

    @DeleteMapping("/holdings/{id}")
    fun delete(@PathVariable householdId: UUID, @PathVariable id: UUID): ResponseEntity<Void> {
        service.delete(householdId, id, currentUser.requireUser())
        return ResponseEntity.noContent().build()
    }

    @PostMapping("/holdings/{id}/link")
    fun link(
        @PathVariable householdId: UUID,
        @PathVariable id: UUID,
        @Valid @RequestBody body: LinkRequest,
    ): HoldingDto = service.link(householdId, id, body, currentUser.requireUser())

    @PostMapping("/holdings/{id}/unlink")
    fun unlink(@PathVariable householdId: UUID, @PathVariable id: UUID): HoldingDto =
        service.unlink(householdId, id, currentUser.requireUser())

    @PostMapping("/holdings/{id}/lots")
    fun addLot(
        @PathVariable householdId: UUID,
        @PathVariable id: UUID,
        @Valid @RequestBody body: LotRequest,
    ): ResponseEntity<LotDto> =
        ResponseEntity.status(201).body(service.addLot(householdId, id, body, currentUser.requireUser()))

    @PatchMapping("/holdings/{id}/lots/{lotId}")
    fun updateLot(
        @PathVariable householdId: UUID,
        @PathVariable id: UUID,
        @PathVariable lotId: UUID,
        @Valid @RequestBody body: LotRequest,
    ): LotDto = service.updateLot(householdId, id, lotId, body, currentUser.requireUser())

    @PatchMapping("/holdings/{id}/lots/{lotId}/tax-inclusion")
    fun setLotTaxInclusion(
        @PathVariable householdId: UUID,
        @PathVariable id: UUID,
        @PathVariable lotId: UUID,
        @Valid @RequestBody body: LotTaxInclusionRequest,
    ): LotDto = service.setLotTaxInclusion(householdId, id, lotId, body.includeInTaxes, currentUser.requireUser())

    @DeleteMapping("/holdings/{id}/lots/{lotId}")
    fun deleteLot(
        @PathVariable householdId: UUID,
        @PathVariable id: UUID,
        @PathVariable lotId: UUID,
    ): ResponseEntity<Void> {
        service.deleteLot(householdId, id, lotId, currentUser.requireUser())
        return ResponseEntity.noContent().build()
    }
}
