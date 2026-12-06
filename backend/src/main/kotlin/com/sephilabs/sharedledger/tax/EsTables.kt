package com.sephilabs.sharedledger.tax

// Generated from the 2026-12-06 research (BOE, AEAT Manual Renta y Patrimonio, regional and foral bulletins).
// Rebates: "bonificación hasta igualar el ITSGF" (Madrid, Andalucía, …) is modelled as 100 % with the solidarity
// tax charging the rest, which gives the same total; Ceuta/Melilla assume every asset is located there.

internal object EsTables {
    private val S1 = listOf(Bracket(bd("167150.00"), bd("0.0020")), Bracket(bd("334250.00"), bd("0.0030")), Bracket(bd("668500.00"), bd("0.0050")), Bracket(bd("1337000.00"), bd("0.0090")), Bracket(bd("2674000.00"), bd("0.0130")), Bracket(bd("5348000.00"), bd("0.0170")), Bracket(bd("10696000.00"), bd("0.0210")), Bracket(null, bd("0.0250")))
    private val S2 = listOf(Bracket(bd("167129.45"), bd("0.0020")), Bracket(bd("334252.88"), bd("0.0030")), Bracket(bd("668499.75"), bd("0.0050")), Bracket(bd("1336999.51"), bd("0.0090")), Bracket(bd("2673999.01"), bd("0.0130")), Bracket(bd("5347998.03"), bd("0.0170")), Bracket(bd("10695996.06"), bd("0.0210")), Bracket(null, bd("0.0350")))
    private val S3 = listOf(Bracket(bd("167129.45"), bd("0.0022")), Bracket(bd("334252.88"), bd("0.0033")), Bracket(bd("668499.75"), bd("0.0056")), Bracket(bd("1336999.51"), bd("0.0102")), Bracket(bd("2673999.01"), bd("0.0148")), Bracket(bd("5347998.03"), bd("0.0197")), Bracket(bd("10695996.06"), bd("0.0248")), Bracket(null, bd("0.0300")))
    private val S4 = listOf(Bracket(bd("170472.04"), bd("0.0028")), Bracket(bd("340937.04"), bd("0.0041")), Bracket(bd("681869.75"), bd("0.0069")), Bracket(bd("1336739.51"), bd("0.0124")), Bracket(bd("2727479.00"), bd("0.0179")), Bracket(bd("5454958.00"), bd("0.0235")), Bracket(bd("10909915.99"), bd("0.0290")), Bracket(null, bd("0.0345")))
    private val S5 = listOf(Bracket(bd("167129.45"), bd("0.0024")), Bracket(bd("334252.88"), bd("0.0036")), Bracket(bd("668499.75"), bd("0.0061")), Bracket(bd("1336999.51"), bd("0.0109")), Bracket(bd("2673999.01"), bd("0.0157")), Bracket(bd("5347998.03"), bd("0.0206")), Bracket(bd("10695996.06"), bd("0.0254")), Bracket(null, bd("0.0303")))
    private val S6 = listOf(Bracket(bd("167129.45"), bd("0.0021")), Bracket(bd("334252.88"), bd("0.00315")), Bracket(bd("668499.75"), bd("0.00525")), Bracket(bd("1336999.75"), bd("0.00945")), Bracket(bd("2673999.01"), bd("0.01365")), Bracket(bd("5347998.03"), bd("0.01785")), Bracket(bd("10695996.06"), bd("0.02205")), Bracket(bd("20000000.00"), bd("0.0275")), Bracket(null, bd("0.0348")))
    private val S7 = listOf(Bracket(bd("167129.45"), bd("0.0030")), Bracket(bd("334252.88"), bd("0.0045")), Bracket(bd("668499.75"), bd("0.0075")), Bracket(bd("1336999.51"), bd("0.0135")), Bracket(bd("2673999.01"), bd("0.0195")), Bracket(bd("5347998.03"), bd("0.0255")), Bracket(bd("10695996.06"), bd("0.0315")), Bracket(null, bd("0.0375")))
    private val S8 = listOf(Bracket(bd("167129.45"), bd("0.0024")), Bracket(bd("334252.88"), bd("0.0036")), Bracket(bd("668499.75"), bd("0.0060")), Bracket(bd("1336999.51"), bd("0.0108")), Bracket(bd("2673999.01"), bd("0.0156")), Bracket(bd("5347998.03"), bd("0.0204")), Bracket(bd("10695996.06"), bd("0.0252")), Bracket(null, bd("0.0300")))
    private val S9 = listOf(Bracket(bd("167129.45"), bd("0.0025")), Bracket(bd("334252.88"), bd("0.0037")), Bracket(bd("668499.75"), bd("0.0062")), Bracket(bd("1336999.51"), bd("0.0112")), Bracket(bd("2673999.01"), bd("0.0162")), Bracket(bd("5347998.03"), bd("0.0212")), Bracket(bd("10695996.06"), bd("0.0262")), Bracket(null, bd("0.0350")))
    private val S10 = listOf(Bracket(bd("155511.88"), bd("0.0016")), Bracket(bd("311023.76"), bd("0.0024")), Bracket(bd("622047.53"), bd("0.0040")), Bracket(bd("1244095.06"), bd("0.0072")), Bracket(bd("2488190.11"), bd("0.0104")), Bracket(bd("4976380.22"), bd("0.0136")), Bracket(bd("9952760.45"), bd("0.0168")), Bracket(null, bd("0.0200")))
    private val S11 = listOf(Bracket(bd("2500.00"), bd("0.20")), Bracket(bd("10000.00"), bd("0.21")), Bracket(bd("15000.00"), bd("0.22")), Bracket(bd("30000.00"), bd("0.23")), Bracket(null, bd("0.25")))
    private val S12 = listOf(Bracket(bd("3200000.00"), bd("0.0000")), Bracket(bd("6400000.00"), bd("0.0170")), Bracket(bd("12800000.00"), bd("0.0210")), Bracket(bd("14500000.00"), bd("0.0250")), Bracket(null, bd("0.0350")))
    private val S13 = listOf(Bracket(bd("200000.00"), bd("0.0020")), Bracket(bd("400000.00"), bd("0.0030")), Bracket(bd("800000.00"), bd("0.0050")), Bracket(bd("1600000.00"), bd("0.0090")), Bracket(bd("3200000.00"), bd("0.0130")), Bracket(bd("6400000.00"), bd("0.0170")), Bracket(bd("12800000.00"), bd("0.0210")), Bracket(null, bd("0.0250")))
    private val S14 = listOf(Bracket(bd("3200000.00"), bd("0.0000")), Bracket(bd("6400000.00"), bd("0.0150")), Bracket(bd("12800000.00"), bd("0.0175")), Bracket(bd("14500000.00"), bd("0.0200")), Bracket(null, bd("0.0350")))
    private val S15 = listOf(Bracket(bd("800000.00"), bd("0.0020")), Bracket(bd("1600000.00"), bd("0.0060")), Bracket(bd("3200000.00"), bd("0.0100")), Bracket(bd("6400000.00"), bd("0.0150")), Bracket(bd("12800000.00"), bd("0.0175")), Bracket(null, bd("0.0200")))
    private val S16 = listOf(Bracket(bd("6000.00"), bd("0.19")), Bracket(bd("50000.00"), bd("0.21")), Bracket(bd("200000.00"), bd("0.23")), Bracket(bd("300000.00"), bd("0.27")), Bracket(null, bd("0.28")))
    private val S17 = listOf(Bracket(bd("155511.88"), bd("0.0016")), Bracket(bd("311023.76"), bd("0.0024")), Bracket(bd("622047.53"), bd("0.0040")), Bracket(bd("1244095.06"), bd("0.0072")), Bracket(bd("2488190.11"), bd("0.0104")), Bracket(bd("4976380.22"), bd("0.0136")), Bracket(bd("9952760.45"), bd("0.0168")), Bracket(bd("11003784.50"), bd("0.0200")), Bracket(null, bd("0.0350")))
    private val S18 = listOf(Bracket(bd("6000.00"), bd("0.19")), Bracket(bd("50000.00"), bd("0.21")), Bracket(bd("200000.00"), bd("0.23")), Bracket(bd("300000.00"), bd("0.27")), Bracket(null, bd("0.30")))
    private val S19 = listOf(Bracket(bd("7500.00"), bd("0.19")), Bracket(bd("15000.00"), bd("0.20")), Bracket(bd("30000.00"), bd("0.22")), Bracket(bd("50000.00"), bd("0.24")), Bracket(bd("90000.00"), bd("0.255")), Bracket(bd("120000.00"), bd("0.26")), Bracket(bd("240000.00"), bd("0.265")), Bracket(bd("300000.00"), bd("0.27")), Bracket(null, bd("0.28")))
    private val S20 = listOf(Bracket(bd("3000000.00"), bd("0.0000")), Bracket(bd("5347998.03"), bd("0.0170")), Bracket(bd("10695996.06"), bd("0.0210")), Bracket(null, bd("0.0350")))

    val years: Map<Int, EsYearRules> = listOf(
        EsYearRules(
            2023,
            savingsBrackets = S16,
            wealth = linkedMapOf(
            "an" to EsWealthRule(bd("700000.00"), bd("300000.00"), S1, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ar" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "as" to EsWealthRule(bd("700000.00"), bd("300000.00"), S3, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ib" to EsWealthRule(bd("700000.00"), bd("300000.00"), S4, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cn" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cb" to EsWealthRule(bd("700000.00"), bd("300000.00"), S5, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cm" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cl" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ct" to EsWealthRule(bd("500000.00"), bd("300000.00"), S6, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ex" to EsWealthRule(bd("500000.00"), bd("300000.00"), S7, bd("1.00"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ga" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.50"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "md" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "mc" to EsWealthRule(bd("3700000.00"), bd("300000.00"), S8, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ri" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "vc" to EsWealthRule(bd("500000.00"), bd("300000.00"), S9, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ce" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ml" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "nc" to EsWealthRule(bd("550000.00"), bd("250000.00"), S10, bd("0"), solidarity = null, approximate = true),
            "pv_al" to EsWealthRule(bd("800000.00"), bd("400000.00"), S13, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("800000.00"), S12)),
            "pv_bi" to EsWealthRule(bd("800000.00"), bd("400000.00"), S15, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("800000.00"), S14)),
            "pv_gi" to EsWealthRule(bd("700000.00"), bd("300000.00"), S13, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("700000.00"), S12)),
            ),
        ),
        EsYearRules(
            2024,
            savingsBrackets = S16,
            wealth = linkedMapOf(
            "an" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ar" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "as" to EsWealthRule(bd("700000.00"), bd("300000.00"), S3, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ib" to EsWealthRule(bd("3000000.00"), bd("300000.00"), S4, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cn" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cb" to EsWealthRule(bd("700000.00"), bd("300000.00"), S5, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cm" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cl" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ct" to EsWealthRule(bd("500000.00"), bd("300000.00"), S6, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ex" to EsWealthRule(bd("500000.00"), bd("300000.00"), S7, bd("1.00"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ga" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.50"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "md" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "mc" to EsWealthRule(bd("3700000.00"), bd("300000.00"), S8, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ri" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "vc" to EsWealthRule(bd("500000.00"), bd("300000.00"), S9, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ce" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ml" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "nc" to EsWealthRule(bd("550000.00"), bd("250000.00"), S17, bd("0"), solidarity = null, approximate = true),
            "pv_al" to EsWealthRule(bd("800000.00"), bd("400000.00"), S13, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("800000.00"), S12)),
            "pv_bi" to EsWealthRule(bd("800000.00"), bd("400000.00"), S15, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("800000.00"), S14)),
            "pv_gi" to EsWealthRule(bd("700000.00"), bd("300000.00"), S13, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("700000.00"), S12)),
            ),
        ),
        EsYearRules(
            2025,
            savingsBrackets = S18,
            wealth = linkedMapOf(
            "an" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ar" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "as" to EsWealthRule(bd("700000.00"), bd("300000.00"), S3, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ib" to EsWealthRule(bd("3000000.00"), bd("300000.00"), S4, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cn" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cb" to EsWealthRule(bd("700000.00"), bd("300000.00"), S5, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cm" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cl" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ct" to EsWealthRule(bd("500000.00"), bd("300000.00"), S6, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ex" to EsWealthRule(bd("500000.00"), bd("300000.00"), S7, bd("1.00"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ga" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.50"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "md" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "mc" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ri" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "vc" to EsWealthRule(bd("1000000.00"), bd("300000.00"), S9, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ce" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ml" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "nc" to EsWealthRule(bd("550000.00"), bd("250000.00"), S17, bd("0"), solidarity = null, approximate = true),
            "pv_al" to EsWealthRule(bd("800000.00"), bd("400000.00"), S13, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("800000.00"), S12)),
            "pv_bi" to EsWealthRule(bd("800000.00"), bd("400000.00"), S15, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("800000.00"), S14), approximate = true),
            "pv_gi" to EsWealthRule(bd("700000.00"), bd("300000.00"), S13, bd("0"), savingsBrackets = S11, solidarity = EsSolidarityRule(bd("700000.00"), S12), approximate = true),
            ),
        ),
        EsYearRules(
            2026,
            savingsBrackets = S18,
            wealth = linkedMapOf(
            "an" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ar" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "as" to EsWealthRule(bd("700000.00"), bd("300000.00"), S3, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ib" to EsWealthRule(bd("3000000.00"), bd("300000.00"), S4, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cn" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cb" to EsWealthRule(bd("700000.00"), bd("300000.00"), S5, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cm" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "cl" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ct" to EsWealthRule(bd("500000.00"), bd("300000.00"), S6, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ex" to EsWealthRule(bd("500000.00"), bd("300000.00"), S7, bd("1.00"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ga" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.50"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "md" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "mc" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ri" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("1"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "vc" to EsWealthRule(bd("2000000.00"), bd("300000.00"), S9, bd("0"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ce" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "ml" to EsWealthRule(bd("700000.00"), bd("300000.00"), S2, bd("0.75"), solidarity = EsSolidarityRule(bd("700000.00"), S20)),
            "nc" to EsWealthRule(bd("550000.00"), bd("250000.00"), S17, bd("0"), solidarity = null, approximate = true),
            "pv_al" to EsWealthRule(bd("800000.00"), bd("400000.00"), S13, bd("0"), savingsBrackets = S19, solidarity = EsSolidarityRule(bd("800000.00"), S12), approximate = true),
            "pv_bi" to EsWealthRule(bd("800000.00"), bd("400000.00"), S15, bd("0"), savingsBrackets = S19, solidarity = EsSolidarityRule(bd("800000.00"), S14), approximate = true),
            "pv_gi" to EsWealthRule(bd("700000.00"), bd("300000.00"), S13, bd("0"), savingsBrackets = S19, solidarity = EsSolidarityRule(bd("700000.00"), S12), approximate = true),
            ),
        ),
    ).associateBy { it.year }
}
