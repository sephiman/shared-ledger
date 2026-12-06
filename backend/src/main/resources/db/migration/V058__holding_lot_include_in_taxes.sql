-- Whether a lot counts toward capital and wealth tax estimates (default true).
ALTER TABLE holding_lots
    ADD COLUMN include_in_taxes BOOLEAN NOT NULL DEFAULT TRUE;
