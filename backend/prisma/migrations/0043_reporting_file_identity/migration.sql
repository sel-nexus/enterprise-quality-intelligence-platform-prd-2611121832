-- Persist exclusive-created file identity before writing bytes; unknown files remain untouched.
ALTER TABLE report_exports ADD COLUMN prepared_device text, ADD COLUMN prepared_inode text;
ALTER TABLE report_exports ADD CONSTRAINT report_file_identity CHECK ((prepared_device IS NULL AND prepared_inode IS NULL) OR (prepared_device ~ '^[0-9]+$' AND prepared_inode ~ '^[0-9]+$' AND prepared_checksum IS NOT NULL));
-- Manual rollback: stop both processes; preserve private artifacts and evidence; deploy old worker;
-- ALTER TABLE report_exports DROP CONSTRAINT report_file_identity, DROP COLUMN prepared_device, DROP COLUMN prepared_inode;
