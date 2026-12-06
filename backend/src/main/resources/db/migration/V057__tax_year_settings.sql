-- Per household and fiscal year: tax residence and the inputs the tax estimate cannot derive from the ledger.
CREATE TABLE tax_year_settings (
    id                  UUID PRIMARY KEY,
    household_id        UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    year                INT NOT NULL,
    country             VARCHAR(2) NOT NULL,
    es_region           VARCHAR(16),
    partner             BOOLEAN NOT NULL DEFAULT FALSE,
    first_share_pct     NUMERIC(5,2) NOT NULL DEFAULT 50,
    other_income        NUMERIC(15,2) NOT NULL DEFAULT 0,
    debt_interest       NUMERIC(15,2) NOT NULL DEFAULT 0,
    updated_by_user_id  UUID REFERENCES users(id),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (household_id, year)
);
