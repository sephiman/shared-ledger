-- Per household: which tax countries the Taxes tab offers and which one a year without its own residence shows.
CREATE TABLE tax_preferences (
    household_id        UUID PRIMARY KEY REFERENCES households(id) ON DELETE CASCADE,
    countries           VARCHAR(16) NOT NULL,
    default_country     VARCHAR(2) NOT NULL,
    updated_by_user_id  UUID REFERENCES users(id),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
