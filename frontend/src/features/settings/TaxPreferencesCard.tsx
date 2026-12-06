import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSaveTaxPreferences, useTaxPreferences, type TaxCountry, type TaxPreferences } from "@/api/taxes";
import { apiErrorMessage } from "@/api/client";
import { Card, CardBody, CardHeader, FieldError, Label, Select } from "@/components/ui/primitives";

const COUNTRIES: TaxCountry[] = ["NL", "ES"];

export function TaxPreferencesCard({ householdId }: { householdId: string }) {
  const { t } = useTranslation();
  const { data } = useTaxPreferences(householdId);
  const save = useSaveTaxPreferences(householdId);
  const [error, setError] = useState<string | null>(null);

  const commit = (next: TaxPreferences) => {
    setError(null);
    save.mutate(next, { onError: (err) => setError(apiErrorMessage(err, t)) });
  };

  const toggle = (country: TaxCountry, enabled: boolean) => {
    if (!data) return;
    const countries = COUNTRIES.filter((c) => (c === country ? enabled : data.countries.includes(c)));
    // Turning off the default hands it to the country that stays on.
    const defaultCountry = countries.includes(data.defaultCountry) ? data.defaultCountry : countries[0];
    commit({ countries, defaultCountry });
  };

  return (
    <Card id="tax-preferences" className="scroll-mt-6">
      <CardHeader>
        <p className="font-medium">{t("settings.tax_preferences_title")}</p>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("settings.tax_preferences_description")}</p>
      </CardHeader>
      {data && (
        <CardBody className="space-y-4">
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t("settings.tax_preferences_countries")}</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {COUNTRIES.map((c) => {
                const enabled = data.countries.includes(c);
                return (
                  <label key={c} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={enabled}
                      // At least one country stays on.
                      disabled={save.isPending || (enabled && data.countries.length === 1)}
                      onChange={(e) => toggle(c, e.target.checked)}
                    />
                    {t(`taxes.country.${c}`)}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div>
            <Label htmlFor="tax-default-country">{t("settings.tax_preferences_default")}</Label>
            <Select
              id="tax-default-country"
              className="w-full sm:w-auto"
              value={data.defaultCountry}
              disabled={save.isPending || data.countries.length < 2}
              onChange={(e) => commit({ countries: data.countries, defaultCountry: e.target.value as TaxCountry })}
            >
              {data.countries.map((c) => (
                <option key={c} value={c}>
                  {t(`taxes.country.${c}`)}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("settings.tax_preferences_default_help")}</p>
          </div>
          {error && <FieldError message={error} />}
        </CardBody>
      )}
    </Card>
  );
}
