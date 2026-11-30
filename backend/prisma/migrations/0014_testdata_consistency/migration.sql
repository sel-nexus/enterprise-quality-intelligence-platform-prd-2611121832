-- Preserve 0012/0013. Synchronize compatibility arrays in both directions.
CREATE OR REPLACE FUNCTION sync_testdata_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item UUID;
BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NEW; END IF;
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

CREATE FUNCTION sync_testdata_arrays() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent UUID; parents UUID[];
BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NULL; END IF;
 IF TG_TABLE_NAME='request_suites' THEN
  IF TG_OP<>'INSERT' THEN parents:=array_append(parents,OLD.request_id); END IF;
  IF TG_OP<>'DELETE' THEN parents:=array_append(parents,NEW.request_id); END IF;
 ELSIF TG_TABLE_NAME='execution_datasets' THEN
  IF TG_OP<>'INSERT' THEN parents:=array_append(parents,OLD.execution_id); END IF;
  IF TG_OP<>'DELETE' THEN parents:=array_append(parents,NEW.execution_id); END IF;
 ELSE
  IF TG_OP<>'INSERT' THEN parents:=array_append(parents,OLD.schedule_id); END IF;
  IF TG_OP<>'DELETE' THEN parents:=array_append(parents,NEW.schedule_id); END IF;
 END IF;
 FOREACH parent IN ARRAY parents LOOP
  IF TG_TABLE_NAME='request_suites' THEN
   UPDATE data_requests SET suite_ids=ARRAY(SELECT suite_id FROM request_suites WHERE request_id=parent ORDER BY suite_id) WHERE id=parent;
  ELSIF TG_TABLE_NAME='execution_datasets' THEN
   UPDATE executions SET dataset_ids=ARRAY(SELECT dataset_id FROM execution_datasets WHERE execution_id=parent ORDER BY dataset_id) WHERE id=parent;
  ELSE
   UPDATE schedules SET dataset_ids=ARRAY(SELECT dataset_id FROM schedule_datasets WHERE schedule_id=parent ORDER BY dataset_id) WHERE id=parent;
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER request_array_sync AFTER INSERT OR UPDATE OR DELETE ON request_suites FOR EACH ROW EXECUTE FUNCTION sync_testdata_arrays();
CREATE TRIGGER execution_array_sync AFTER INSERT OR UPDATE OR DELETE ON execution_datasets FOR EACH ROW EXECUTE FUNCTION sync_testdata_arrays();
CREATE TRIGGER schedule_array_sync AFTER INSERT OR UPDATE OR DELETE ON schedule_datasets FOR EACH ROW EXECUTE FUNCTION sync_testdata_arrays();

-- Serialize contextual graph writes, including direct SQL, before deferred validation.
CREATE FUNCTION lock_testdata_graph() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(9009);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
-- Check final transaction state so replacing suite links remains supported.
CREATE FUNCTION check_testdata_graph() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM datasets d JOIN applications a ON a.id=d.application_id JOIN environments e ON e.id=d.environment_id WHERE d.segment_id<>a.segment_id OR d.segment_id<>e.segment_id)
 OR EXISTS(SELECT 1 FROM data_requests d JOIN applications a ON a.id=d.application_id JOIN environments e ON e.id=d.environment_id WHERE d.segment_id<>a.segment_id OR d.segment_id<>e.segment_id)
 OR EXISTS(SELECT 1 FROM dataset_suites m JOIN datasets d ON d.id=m.dataset_id JOIN test_suites s ON s.id=m.suite_id WHERE d.application_id<>s.application_id)
 OR EXISTS(SELECT 1 FROM request_suites m JOIN data_requests d ON d.id=m.request_id JOIN test_suites s ON s.id=m.suite_id WHERE d.application_id<>s.application_id)
 OR EXISTS(SELECT 1 FROM data_requests r JOIN datasets d ON d.id=r.dataset_id WHERE (r.application_id,r.segment_id,r.environment_id) IS DISTINCT FROM (d.application_id,d.segment_id,d.environment_id))
 OR EXISTS(SELECT 1 FROM execution_datasets m JOIN executions c ON c.id=m.execution_id JOIN datasets d ON d.id=m.dataset_id WHERE c.application_id<>d.application_id OR c.environment_id IS DISTINCT FROM d.environment_id OR NOT EXISTS(SELECT 1 FROM dataset_suites s WHERE s.dataset_id=d.id AND s.suite_id=c.suite_id))
 OR EXISTS(SELECT 1 FROM schedule_datasets m JOIN schedules c ON c.id=m.schedule_id JOIN datasets d ON d.id=m.dataset_id WHERE c.application_id<>d.application_id OR c.environment_id IS DISTINCT FROM d.environment_id OR NOT EXISTS(SELECT 1 FROM dataset_suites s WHERE s.dataset_id=d.id AND s.suite_id=c.suite_id)) THEN
  RAISE EXCEPTION 'Test data parent remap invalidates retained references' USING ERRCODE='23503';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON datasets FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON datasets DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON data_requests FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON data_requests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON dataset_suites FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON dataset_suites DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON request_suites FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON request_suites DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON execution_datasets FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON execution_datasets DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON schedule_datasets FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON schedule_datasets DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON executions FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON executions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON schedules FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON schedules DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON test_suites FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON test_suites DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON applications FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON applications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON environments FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON environments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
CREATE TRIGGER testdata_graph_lock BEFORE INSERT OR UPDATE OR DELETE ON application_environments FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph();
CREATE CONSTRAINT TRIGGER testdata_graph_check AFTER INSERT OR UPDATE OR DELETE ON application_environments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_testdata_graph();
-- Relations are authoritative for pre-existing divergent compatibility arrays.
UPDATE executions c SET dataset_ids=ARRAY(SELECT dataset_id FROM execution_datasets WHERE execution_id=c.id ORDER BY dataset_id);
UPDATE schedules c SET dataset_ids=ARRAY(SELECT dataset_id FROM schedule_datasets WHERE schedule_id=c.id ORDER BY dataset_id);
UPDATE data_requests c SET suite_ids=ARRAY(SELECT suite_id FROM request_suites WHERE request_id=c.id ORDER BY suite_id);
