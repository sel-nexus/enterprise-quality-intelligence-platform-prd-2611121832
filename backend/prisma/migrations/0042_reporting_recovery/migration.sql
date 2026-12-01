-- Add committed preparation evidence; never modify the immutable original migration.
ALTER TABLE report_exports ADD COLUMN prepared_checksum text, ADD COLUMN prepared_length integer, ADD COLUMN prepared_at timestamptz;
ALTER TABLE report_exports ADD CONSTRAINT report_preparation CHECK ((prepared_checksum IS NULL AND prepared_length IS NULL AND prepared_at IS NULL) OR (prepared_checksum ~ '^[a-f0-9]{64}$' AND prepared_length > 0 AND prepared_at IS NOT NULL));
-- Manual rollback before releasing this worker: ALTER TABLE report_exports DROP CONSTRAINT report_preparation, DROP COLUMN prepared_checksum, DROP COLUMN prepared_length, DROP COLUMN prepared_at;
