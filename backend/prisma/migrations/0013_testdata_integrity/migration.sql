-- Add exact, non-sensitive catalog requirement keys. Preserve applied migration 0012.
ALTER TABLE datasets ADD COLUMN requirement_keys TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE data_requests ADD COLUMN requirement_keys TEXT[] NOT NULL DEFAULT '{}';
CREATE TABLE execution_datasets (execution_id UUID NOT NULL REFERENCES executions(id) ON DELETE CASCADE, dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE RESTRICT, PRIMARY KEY (execution_id,dataset_id));
CREATE INDEX execution_datasets_dataset_id_idx ON execution_datasets(dataset_id);
CREATE TABLE schedule_datasets (schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE, dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE RESTRICT, PRIMARY KEY (schedule_id,dataset_id));
CREATE INDEX schedule_datasets_dataset_id_idx ON schedule_datasets(dataset_id);
CREATE TABLE request_suites (request_id UUID NOT NULL REFERENCES data_requests(id) ON DELETE CASCADE, suite_id UUID NOT NULL REFERENCES test_suites(id) ON DELETE RESTRICT, PRIMARY KEY (request_id,suite_id));
CREATE INDEX request_suites_suite_id_idx ON request_suites(suite_id);
-- Compatible arrays are validated and synchronized into FK-backed mappings in the same transaction.
CREATE FUNCTION sync_testdata_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item UUID;
BEGIN
 IF TG_TABLE_NAME='data_requests' THEN
  DELETE FROM request_suites WHERE request_id=NEW.id;
  FOREACH item IN ARRAY COALESCE(NEW.suite_ids,'{}'::uuid[]) LOOP
   IF NOT EXISTS(SELECT 1 FROM test_suites WHERE id=item AND application_id=NEW.application_id) THEN RAISE EXCEPTION 'Request suite scope mismatch' USING ERRCODE='23503'; END IF;
   INSERT INTO request_suites VALUES(NEW.id,item);
  END LOOP;
 ELSE
  IF TG_TABLE_NAME='executions' THEN DELETE FROM execution_datasets WHERE execution_id=NEW.id;
  ELSE DELETE FROM schedule_datasets WHERE schedule_id=NEW.id; END IF;
  FOREACH item IN ARRAY COALESCE(NEW.dataset_ids,'{}'::uuid[]) LOOP
   IF NOT EXISTS(SELECT 1 FROM datasets d JOIN dataset_suites s ON s.dataset_id=d.id WHERE d.id=item AND d.application_id=NEW.application_id AND d.environment_id=NEW.environment_id AND s.suite_id=NEW.suite_id) THEN RAISE EXCEPTION 'Consumer dataset scope mismatch' USING ERRCODE='23503'; END IF;
   IF TG_TABLE_NAME='executions' THEN INSERT INTO execution_datasets VALUES(NEW.id,item);
   ELSE INSERT INTO schedule_datasets VALUES(NEW.id,item); END IF;
  END LOOP;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER execution_data_links AFTER INSERT OR UPDATE OF dataset_ids,application_id,environment_id,suite_id ON executions FOR EACH ROW EXECUTE FUNCTION sync_testdata_links();
CREATE TRIGGER schedule_data_links AFTER INSERT OR UPDATE OF dataset_ids,application_id,environment_id,suite_id ON schedules FOR EACH ROW EXECUTE FUNCTION sync_testdata_links();
CREATE TRIGGER request_suite_links AFTER INSERT OR UPDATE OF suite_ids,application_id ON data_requests FOR EACH ROW EXECUTE FUNCTION sync_testdata_links();
-- Backfill through the same validator: inconsistent legacy references abort, never silently disappear.
UPDATE executions SET dataset_ids=dataset_ids;
UPDATE schedules SET dataset_ids=dataset_ids;
UPDATE data_requests SET suite_ids=suite_ids;

-- Validate direct mapping writes too; foreign keys alone do not establish contextual scope.
CREATE FUNCTION validate_testdata_link_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='request_suites' THEN
  IF NOT EXISTS(SELECT 1 FROM data_requests r JOIN test_suites s ON s.application_id=r.application_id WHERE r.id=NEW.request_id AND s.id=NEW.suite_id) THEN RAISE EXCEPTION 'Request suite scope mismatch' USING ERRCODE='23503'; END IF;
 ELSIF TG_TABLE_NAME='execution_datasets' THEN
  IF NOT EXISTS(SELECT 1 FROM executions e JOIN datasets d ON d.application_id=e.application_id AND d.environment_id=e.environment_id JOIN dataset_suites s ON s.dataset_id=d.id AND s.suite_id=e.suite_id WHERE e.id=NEW.execution_id AND d.id=NEW.dataset_id) THEN RAISE EXCEPTION 'Execution dataset scope mismatch' USING ERRCODE='23503'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM schedules e JOIN datasets d ON d.application_id=e.application_id AND d.environment_id=e.environment_id JOIN dataset_suites s ON s.dataset_id=d.id AND s.suite_id=e.suite_id WHERE e.id=NEW.schedule_id AND d.id=NEW.dataset_id) THEN RAISE EXCEPTION 'Schedule dataset scope mismatch' USING ERRCODE='23503'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER execution_link_scope BEFORE INSERT OR UPDATE ON execution_datasets FOR EACH ROW EXECUTE FUNCTION validate_testdata_link_scope();
CREATE TRIGGER schedule_link_scope BEFORE INSERT OR UPDATE ON schedule_datasets FOR EACH ROW EXECUTE FUNCTION validate_testdata_link_scope();
CREATE TRIGGER request_link_scope BEFORE INSERT OR UPDATE ON request_suites FOR EACH ROW EXECUTE FUNCTION validate_testdata_link_scope();
