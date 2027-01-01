-- The duplicate check (#60) looks a company up by its SIREN, or by the first 9 digits of its SIRET, a range. No name
-- index: a name alone is never a duplicate.

CREATE INDEX ix_company_siren ON company (siren)
WHERE siren IS NOT NULL;
CREATE INDEX ix_company_siret ON company (siret)
WHERE siret IS NOT NULL;
