package com.sephilabs.sharedledger.household.admin

import com.sephilabs.sharedledger.analytics.review.AnalyticsAiReviewRunRepository
import com.sephilabs.sharedledger.analytics.review.SpendingReviewDecisionRepository
import com.sephilabs.sharedledger.bank.BankAuthSessionRepository
import com.sephilabs.sharedledger.bank.BankConnectionRepository
import com.sephilabs.sharedledger.bank.BankCredentialsRepository
import com.sephilabs.sharedledger.bank.CategorizationRuleRepository
import com.sephilabs.sharedledger.bank.PendingMovementRepository
import com.sephilabs.sharedledger.bank.aisuggestion.AiSuggestionRunRepository
import com.sephilabs.sharedledger.bank.aisuggestion.AiSuggestionSettingsRepository
import com.sephilabs.sharedledger.bank.rulegeneralisation.RuleGeneralisationRunRepository
import com.sephilabs.sharedledger.bank.syncschedule.BankSyncScheduleRepository
import com.sephilabs.sharedledger.budget.BudgetRepository
import com.sephilabs.sharedledger.catalog.CustomCategoryRepository
import com.sephilabs.sharedledger.fire.FireSettingsRepository
import com.sephilabs.sharedledger.fire.FireTaxBracketRepository
import com.sephilabs.sharedledger.fire.ai.FireAiAnalysisRunRepository
import com.sephilabs.sharedledger.lending.LendingRepository
import com.sephilabs.sharedledger.networth.asset.AssetRepository
import com.sephilabs.sharedledger.networth.cash.CashAdjustmentRepository
import com.sephilabs.sharedledger.networth.cash.CashEstimateSettingsRepository
import com.sephilabs.sharedledger.networth.liability.LiabilityRepository
import com.sephilabs.sharedledger.networth.movement.MovementRepository
import com.sephilabs.sharedledger.networth.snapshot.AutoSnapshotSettingsRepository
import com.sephilabs.sharedledger.networth.snapshot.SnapshotRepository
import com.sephilabs.sharedledger.notification.TelegramSettingsRepository
import com.sephilabs.sharedledger.portfolio.HoldingRepository
import com.sephilabs.sharedledger.portfolio.alert.PriceAlertRepository
import com.sephilabs.sharedledger.recurring.RecurringTemplateRepository
import com.sephilabs.sharedledger.tax.TaxPreferencesRepository
import com.sephilabs.sharedledger.tax.TaxYearSettingsRepository
import com.sephilabs.sharedledger.transaction.TransactionRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.util.UUID

/** Hard-deletes every piece of a household's financial data, leaving the household, memberships and
 *  invitations. Root tables go via native queries that bypass @SQLRestriction; children go by ON DELETE
 *  CASCADE. Delete order respects the non-cascading FKs between roots: transactions before
 *  recurring_templates, snapshots/movements before liabilities & assets, pending/auth before connections. */
@Service
class HouseholdDataWipeService(
    private val transactions: TransactionRepository,
    private val snapshots: SnapshotRepository,
    private val movements: MovementRepository,
    private val recurringTemplates: RecurringTemplateRepository,
    private val budgets: BudgetRepository,
    private val customCategories: CustomCategoryRepository,
    private val holdings: HoldingRepository,
    private val priceAlerts: PriceAlertRepository,
    private val assets: AssetRepository,
    private val liabilities: LiabilityRepository,
    private val lendings: LendingRepository,
    private val pendingMovements: PendingMovementRepository,
    private val categorizationRules: CategorizationRuleRepository,
    private val bankAuthSessions: BankAuthSessionRepository,
    private val bankConnections: BankConnectionRepository,
    private val bankCredentials: BankCredentialsRepository,
    private val fireSettings: FireSettingsRepository,
    private val fireTaxBrackets: FireTaxBracketRepository,
    private val telegramSettings: TelegramSettingsRepository,
    private val autoSnapshotSettings: AutoSnapshotSettingsRepository,
    private val taxYearSettings: TaxYearSettingsRepository,
    private val taxPreferences: TaxPreferencesRepository,
    private val bankSyncSchedules: BankSyncScheduleRepository,
    private val cashAdjustments: CashAdjustmentRepository,
    private val cashEstimateSettings: CashEstimateSettingsRepository,
    private val aiSuggestionRuns: AiSuggestionRunRepository,
    private val ruleGeneralisationRuns: RuleGeneralisationRunRepository,
    private val fireAiAnalysisRuns: FireAiAnalysisRunRepository,
    private val analyticsAiReviewRuns: AnalyticsAiReviewRunRepository,
    private val spendingReviewDecisions: SpendingReviewDecisionRepository,
    private val aiSuggestionSettings: AiSuggestionSettingsRepository,
) {

    private val log = LoggerFactory.getLogger(javaClass)

    @Transactional
    fun wipe(householdId: UUID, byUserId: UUID) {
        // 1. Transactions & net-worth ledger. Must precede recurring_templates / liabilities.
        val txCount = transactions.hardDeleteAllByHouseholdId(householdId)
        val movementCount = movements.hardDeleteAllByHouseholdId(householdId)
        val balanceCount = snapshots.deleteAllLiabilityBalancesByHouseholdId(householdId)
        val snapshotCount = snapshots.hardDeleteAllByHouseholdId(householdId)
        val cashAdjustmentCount = cashAdjustments.hardDeleteAllByHouseholdId(householdId)

        // 2. Planning / catalog data referencing transactions or category codes.
        val recurringCount = recurringTemplates.hardDeleteAllByHouseholdId(householdId)
        val budgetCount = budgets.hardDeleteAllByHouseholdId(householdId)
        val customCategoryCount = customCategories.hardDeleteAllByHouseholdId(householdId)

        // 3. Assets & liabilities (children cascade). Liabilities after snapshots/movements above.
        val priceAlertCount = priceAlerts.hardDeleteAllByHouseholdId(householdId)
        val holdingCount = holdings.hardDeleteAllByHouseholdId(householdId)
        val assetCount = assets.hardDeleteAllByHouseholdId(householdId)
        val liabilityCount = liabilities.hardDeleteAllByHouseholdId(householdId)
        val lendingCount = lendings.hardDeleteAllByHouseholdId(householdId)

        // 4. Bank ingestion. Pending movements (and the AI suggestions stored on them) & auth sessions before
        // connections cascade the rest.
        val pendingCount = pendingMovements.hardDeleteAllByHouseholdId(householdId)
        val aiRunCount = aiSuggestionRuns.hardDeleteAllByHouseholdId(householdId)
        val ruleGeneralisationRunCount = ruleGeneralisationRuns.hardDeleteAllByHouseholdId(householdId)
        val fireAiRunCount = fireAiAnalysisRuns.hardDeleteAllByHouseholdId(householdId)
        val analyticsAiRunCount = analyticsAiReviewRuns.hardDeleteAllByHouseholdId(householdId)
        val spendingReviewDecisionCount = spendingReviewDecisions.hardDeleteAllByHouseholdId(householdId)
        val ruleCount = categorizationRules.hardDeleteAllByHouseholdId(householdId)
        val authSessionCount = bankAuthSessions.hardDeleteAllByHouseholdId(householdId)
        val connectionCount = bankConnections.hardDeleteAllByHouseholdId(householdId)
        // As telegram_settings below: a wiped household starts over, application included.
        val bankCredentialCount = bankCredentials.hardDeleteAllByHouseholdId(householdId)
        val bankSyncScheduleCount = bankSyncSchedules.hardDeleteAllByHouseholdId(householdId)

        // 5. Per-household settings.
        val fireCount = fireSettings.hardDeleteAllByHouseholdId(householdId)
        val fireBracketCount = fireTaxBrackets.hardDeleteAllByHouseholdId(householdId)
        val telegramCount = telegramSettings.hardDeleteAllByHouseholdId(householdId)
        val autoSnapshotCount = autoSnapshotSettings.hardDeleteAllByHouseholdId(householdId)
        val cashSettingsCount = cashEstimateSettings.hardDeleteAllByHouseholdId(householdId)
        val aiSettingsCount = aiSuggestionSettings.hardDeleteAllByHouseholdId(householdId)
        val taxSettingsCount = taxYearSettings.hardDeleteAllByHouseholdId(householdId)
        val taxPreferencesCount = taxPreferences.hardDeleteAllByHouseholdId(householdId)

        log.info(
            "household_data_wipe household={} by_user={} tx={} mv={} snap={} snap_liab_balances={} cash_adj={} " +
                "recurring={} budgets={} custom_categories={} price_alerts={} holdings={} assets={} liabilities={} lendings={} " +
                "pending={} rules={} auth_sessions={} bank_connections={} bank_credentials={} bank_sync_schedule={} fire={} fire_brackets={} telegram={} auto_snapshot={} cash_settings={} " +
                "ai_runs={} rule_generalisation_runs={} fire_ai_runs={} analytics_ai_runs={} review_decisions={} ai_settings={} tax_settings={} tax_preferences={}",
            householdId, byUserId, txCount, movementCount, snapshotCount, balanceCount, cashAdjustmentCount,
            recurringCount, budgetCount, customCategoryCount, priceAlertCount, holdingCount, assetCount, liabilityCount, lendingCount,
            pendingCount, ruleCount, authSessionCount, connectionCount, bankCredentialCount, bankSyncScheduleCount, fireCount, fireBracketCount, telegramCount, autoSnapshotCount, cashSettingsCount,
            aiRunCount, ruleGeneralisationRunCount, fireAiRunCount, analyticsAiRunCount, spendingReviewDecisionCount, aiSettingsCount, taxSettingsCount, taxPreferencesCount,
        )
    }
}
