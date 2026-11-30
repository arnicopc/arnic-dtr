-- Payroll phase 2: append-only pay data, and seeded rule and statutory versions. Safe to run more than once.
-- Rates, go-live totals, rule sets and statutory tables are history: new rows only, never edits or deletes.
CREATE OR REPLACE TRIGGER pay_rates_append_only
  BEFORE UPDATE OR DELETE ON pay_rates
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER payroll_opening_balances_append_only
  BEFORE UPDATE OR DELETE ON payroll_opening_balances
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER pay_rule_sets_append_only
  BEFORE UPDATE OR DELETE ON pay_rule_sets
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER statutory_tables_append_only
  BEFORE UPDATE OR DELETE ON statutory_tables
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON pay_rates, payroll_opening_balances, pay_rule_sets, statutory_tables FROM arnic_app;
--> statement-breakpoint
-- Reference versions, to be confirmed by the accountant (src/server/payroll/seed-tables.ts holds the same values).
INSERT INTO pay_rule_sets (effective_from, rules, source_note) VALUES ('2025-01-01', '{"multipliersBp":{"ordinary":{"regular":10000,"overtime":12500},"rest_day":{"regular":13000,"overtime":16900},"special":{"regular":13000,"overtime":16900},"special_rest":{"regular":15000,"overtime":19500},"regular":{"regular":20000,"overtime":26000},"regular_rest":{"regular":26000,"overtime":33800},"double":{"regular":30000,"overtime":39000},"double_rest":{"regular":39000,"overtime":50700}},"nightDiffBp":1000,"unworkedRegularHolidayBp":10000,"unworkedSpecialDayBp":10000}'::jsonb, 'Seeded reference values: to verify with the accountant before the first payroll run.')
ON CONFLICT (effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_tables (kind, effective_from, "table", source_note) VALUES
  ('sss', '2025-01-01', '{"eeBp":500,"erBp":1000,"mscMinCentavos":500000,"mscMaxCentavos":3500000,"mscStepCentavos":50000,"ecLowCentavos":1000,"ecHighCentavos":3000,"ecThresholdCentavos":1500000}'::jsonb, 'Seeded reference values: to verify with the accountant before the first payroll run.'),
  ('philhealth', '2025-01-01', '{"rateBp":500,"floorCentavos":1000000,"ceilingCentavos":10000000}'::jsonb, 'Seeded reference values: to verify with the accountant before the first payroll run.'),
  ('pagibig', '2025-01-01', '{"eeBp":200,"eeLowBp":100,"lowThresholdCentavos":150000,"erBp":200,"capCentavos":1000000}'::jsonb, 'Seeded reference values: to verify with the accountant before the first payroll run.'),
  ('withholding_semi_monthly', '2025-01-01', '{"brackets":[{"overCentavos":0,"baseCentavos":0,"rateBp":0},{"overCentavos":1041700,"baseCentavos":0,"rateBp":1500},{"overCentavos":1666700,"baseCentavos":93750,"rateBp":2000},{"overCentavos":3333300,"baseCentavos":427070,"rateBp":2500},{"overCentavos":8333300,"baseCentavos":1677070,"rateBp":3000},{"overCentavos":33333300,"baseCentavos":9177070,"rateBp":3500}]}'::jsonb, 'Seeded reference values: to verify with the accountant before the first payroll run.'),
  ('withholding_annual', '2025-01-01', '{"brackets":[{"overCentavos":0,"baseCentavos":0,"rateBp":0},{"overCentavos":25000000,"baseCentavos":0,"rateBp":1500},{"overCentavos":40000000,"baseCentavos":2250000,"rateBp":2000},{"overCentavos":80000000,"baseCentavos":10250000,"rateBp":2500},{"overCentavos":200000000,"baseCentavos":40250000,"rateBp":3000},{"overCentavos":800000000,"baseCentavos":220250000,"rateBp":3500}]}'::jsonb, 'Seeded reference values: to verify with the accountant before the first payroll run.')
ON CONFLICT (kind, effective_from) DO NOTHING;
