import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "./client";

export type TaxCountry = "NL" | "ES";

export interface TaxSettings {
  country: TaxCountry;
  esRegion: string | null;
  partner: boolean;
  firstSharePct: string;
  otherIncome: string;
  debtInterest: string;
  saved: boolean;
}

export type TaxSettingsInput = Omit<TaxSettings, "saved">;

export interface TaxWealth {
  date: string;
  cash: string;
  investments: string;
  excludedInvestments: string;
  lent: string;
  property: string;
  vehicles: string;
  otherAssets: string;
  pension: string;
  mortgage: string;
  otherDebts: string;
  debts: { id: string; name: string; type: "mortgage" | "other_debt"; balance: string }[];
}

export interface PersonTax {
  sharePct: string;
  tax: string;
}

export interface NlTax {
  paramsYear: number;
  peildatum: string;
  wealth: TaxWealth;
  params: {
    exemptPerPerson: string;
    debtThresholdPerPerson: string;
    rateSavings: string;
    rateOther: string;
    rateDebts: string;
    taxRate: string;
    provisional: string[];
  };
  deemed: {
    savings: string;
    otherAssets: string;
    debts: string;
    debtsCounted: string;
    base: string;
    exempt: string;
    taxableBase: string;
    deemedReturn: string;
    taxableShare: string;
    benefit: string;
    tax: string;
  };
  actual: {
    from: string;
    to: string;
    complete: boolean;
    portfolioReturn: string;
    lendingInterest: string;
    otherAssetsChange: string;
    otherIncome: string;
    debtInterest: string;
    total: string;
    taxable: string;
    tax: string;
  } | null;
  actualApplies: boolean;
  tax: string;
  persons: PersonTax[];
}

export interface EsWealthPerson {
  sharePct: string;
  net: string;
  homeExempt: string;
  base: string;
  quota: string;
  rebate: string;
  solidarity: string;
  tax: string;
}

export interface EsTax {
  paramsYear: number;
  provisional: boolean;
  income: {
    gains: string;
    otherIncome: string;
    lossesCarriedIn: string;
    lossesUsed: string;
    lossesOffsetAgainstIncome: string;
    base: string;
    lossesLeft: string;
    tax: string;
    persons: PersonTax[];
  };
  wealth: {
    date: string;
    wealth: TaxWealth;
    region: string;
    persons: EsWealthPerson[];
    tax: string;
    regions: { region: string; exempt: string; rebate: string; tax: string; approximate: boolean }[];
  };
  tax: string;
}

export interface TaxOverview {
  year: number;
  years: number[];
  inProgress: boolean;
  countries: TaxCountry[];
  settings: TaxSettings;
  nl: NlTax | null;
  es: EsTax | null;
}

export function useTaxOverview(householdId: string, year: number | null) {
  return useQuery({
    queryKey: ["taxes", householdId, year],
    queryFn: async () =>
      (await apiClient.get<TaxOverview>(`/households/${householdId}/taxes`, { params: year == null ? {} : { year } })).data,
    placeholderData: (prev) => prev,
  });
}

export function useSaveTaxSettings(householdId: string, year: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: TaxSettingsInput) =>
      (await apiClient.put<TaxSettings>(`/households/${householdId}/taxes/settings/${year}`, input)).data,
    // Other years may inherit this one, so every cached year is stale.
    onSuccess: () => qc.invalidateQueries({ queryKey: ["taxes", householdId] }),
  });
}

export interface TaxPreferences {
  countries: TaxCountry[];
  defaultCountry: TaxCountry;
}

export function useTaxPreferences(householdId: string) {
  return useQuery({
    queryKey: ["tax-preferences", householdId],
    queryFn: async () => (await apiClient.get<TaxPreferences>(`/households/${householdId}/taxes/preferences`)).data,
  });
}

export function useSaveTaxPreferences(householdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: TaxPreferences) =>
      (await apiClient.put<TaxPreferences>(`/households/${householdId}/taxes/preferences`, input)).data,
    onSuccess: (saved) => {
      qc.setQueryData(["tax-preferences", householdId], saved);
      // The enabled countries and the default residence shape every cached year.
      return qc.invalidateQueries({ queryKey: ["taxes", householdId] });
    },
  });
}
