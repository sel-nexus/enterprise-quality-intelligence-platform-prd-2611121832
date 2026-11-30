-- Keep applied migrations immutable. Replace only the legacy future-resource null check.
DO $$
DECLARE constraint_name text;
BEGIN
 FOR constraint_name IN
  SELECT conname FROM pg_constraint
  WHERE conrelid='executions'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%release_id IS NULL%'
    AND pg_get_constraintdef(oid) LIKE '%environment_id IS NULL%'
 LOOP
  EXECUTE format('ALTER TABLE executions DROP CONSTRAINT %I',constraint_name);
 END LOOP;
END $$;
ALTER TABLE executions ADD CONSTRAINT execution_release_pending CHECK(release_id IS NULL);
-- Environment ID is now governed by restrictive resource and application mapping FKs in 0009.
