import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AxiosResponse } from "axios";
import { apiClient } from "@/api/client";
import i18n from "@/i18n";
import { TaxPreferencesCard } from "./TaxPreferencesCard";

const ok = <T,>(data: T) => Promise.resolve({ data } as AxiosResponse<T>);

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TaxPreferencesCard householdId="h1" />
    </QueryClientProvider>,
  );
}

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Tax preferences", () => {
  it("saves the chosen default country", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "get").mockImplementation(() => ok({ countries: ["NL", "ES"], defaultCountry: "NL" }));
    const put = vi.spyOn(apiClient, "put").mockImplementation(() => ok({ countries: ["NL", "ES"], defaultCountry: "ES" }));
    renderCard();

    await user.selectOptions(await screen.findByRole("combobox", { name: "Default country" }), "ES");

    expect(put).toHaveBeenCalledWith("/households/h1/taxes/preferences", { countries: ["NL", "ES"], defaultCountry: "ES" });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Default country" })).toHaveValue("ES"));
  });

  it("turning off the default country hands the default to the one left on", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "get").mockImplementation(() => ok({ countries: ["NL", "ES"], defaultCountry: "NL" }));
    const put = vi.spyOn(apiClient, "put").mockImplementation(() => ok({ countries: ["ES"], defaultCountry: "ES" }));
    renderCard();

    await user.click(await screen.findByRole("checkbox", { name: "Netherlands" }));

    expect(put).toHaveBeenCalledWith("/households/h1/taxes/preferences", { countries: ["ES"], defaultCountry: "ES" });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Spain" })).toBeDisabled());
    expect(screen.getByRole("checkbox", { name: "Netherlands" })).not.toBeChecked();
  });
});
