package com.sephilabs.sharedledger.tax

/** Official parameters per fiscal year. Adding a year means adding its entries here (and to the README). */
object TaxTables {

    // Belastingdienst "berekening box 3 inkomen" pages; definitive rates from Stcrt. 2025, 8295 (2024) and
    // Stcrt. 2026, 3708 (2025). 2026 savings and debt rates stay provisional until early 2027.
    val nl: Map<Int, NlYearRules> = listOf(
        NlYearRules(2023, bd("57000"), bd("3400"), bd("0.0092"), bd("0.0617"), bd("0.0246"), bd("0.32")),
        NlYearRules(2024, bd("57000"), bd("3700"), bd("0.0144"), bd("0.0604"), bd("0.0261"), bd("0.36")),
        NlYearRules(2025, bd("57684"), bd("3800"), bd("0.0137"), bd("0.0588"), bd("0.0270"), bd("0.36")),
        NlYearRules(
            2026, bd("59357"), bd("3800"), bd("0.0128"), bd("0.0600"), bd("0.0270"), bd("0.36"),
            provisional = listOf("savings", "debts"),
        ),
    ).associateBy { it.year }

    val es: Map<Int, EsYearRules> = EsTables.years

    fun years(): Set<Int> = nl.keys + es.keys
}
