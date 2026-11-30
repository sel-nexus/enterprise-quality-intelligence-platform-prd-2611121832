BEGIN;
-- Backfill the release key before enforcing both composite foreign keys.
ALTER TABLE gate_results ADD COLUMN release_id uuid;
DROP TRIGGER immutable_gate_results ON gate_results;
UPDATE gate_results g SET release_id=e.release_id FROM release_evaluations e WHERE e.id=g.evaluation_id;
CREATE TRIGGER immutable_gate_results BEFORE UPDATE OR DELETE ON gate_results FOR EACH ROW EXECUTE FUNCTION immutable_release_history();
ALTER TABLE gate_results ALTER COLUMN release_id SET NOT NULL;
CREATE UNIQUE INDEX gate_definitions_id_release_id_key ON gate_definitions(id,release_id);
CREATE UNIQUE INDEX release_evaluations_id_release_id_key ON release_evaluations(id,release_id);
ALTER TABLE gate_results DROP CONSTRAINT gate_results_evaluation_id_fkey;
ALTER TABLE gate_results DROP CONSTRAINT gate_results_gate_id_fkey;
ALTER TABLE gate_results ADD CONSTRAINT gate_results_evaluation_id_release_id_fkey FOREIGN KEY(evaluation_id,release_id) REFERENCES release_evaluations(id,release_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE gate_results ADD CONSTRAINT gate_results_gate_id_release_id_fkey FOREIGN KEY(gate_id,release_id) REFERENCES gate_definitions(id,release_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE gate_results ADD CONSTRAINT governance_waiver_pending CHECK(status<>'Waived');

CREATE TABLE gate_config_history (
 gate_id uuid NOT NULL REFERENCES gate_definitions(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 version integer NOT NULL CHECK(version>0), snapshot jsonb NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT now(), PRIMARY KEY(gate_id,version)
);
-- Only the presently retained configuration can be recovered for existing gates.
INSERT INTO gate_config_history(gate_id,version,snapshot) SELECT id,version,to_jsonb(g) FROM gate_definitions g;
CREATE TRIGGER immutable_gate_config BEFORE UPDATE OR DELETE ON gate_config_history FOR EACH ROW EXECUTE FUNCTION immutable_release_history();
CREATE FUNCTION clear_release_summary(target uuid) RETURNS void LANGUAGE sql AS $$
 UPDATE releases SET overall_readiness_score=NULL,business_readiness_score=NULL,technical_readiness_score=NULL,quality_readiness_score=NULL,operational_readiness_score=NULL,deployment_confidence=NULL,risk_rating='Unavailable',quality_gate_status='Unavailable',recommendation='Blocked',open_defects=NULL,critical_defects=NULL,test_completion=NULL,automation_execution=NULL,regression_status='Unavailable',security_status='Unavailable',performance_status='Unavailable',accessibility_status='Unavailable' WHERE id=target;
$$;
CREATE FUNCTION capture_gate_config() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.id,NEW.release_id,NEW.name) IS DISTINCT FROM (OLD.id,OLD.release_id,OLD.name) OR NEW.version<>OLD.version+1 THEN
   RAISE EXCEPTION 'Gate identity retained and configuration version must advance' USING ERRCODE='23503';
  END IF;
 END IF;
 INSERT INTO gate_config_history(gate_id,version,snapshot) VALUES(NEW.id,NEW.version,to_jsonb(NEW));
 PERFORM clear_release_summary(NEW.release_id);
 IF TG_OP='UPDATE' THEN UPDATE releases SET version=version+1,updated_at=now() WHERE id=NEW.release_id; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER gate_config_capture AFTER INSERT OR UPDATE ON gate_definitions FOR EACH ROW EXECUTE FUNCTION capture_gate_config();
CREATE FUNCTION release_config_changed() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (NEW.code,NEW.name,NEW.owner_id,NEW.qe_owner_id,NEW.release_date,NEW.release_type,NEW.description,NEW.required_approvals) IS DISTINCT FROM (OLD.code,OLD.name,OLD.owner_id,OLD.qe_owner_id,OLD.release_date,OLD.release_type,OLD.description,OLD.required_approvals) THEN PERFORM clear_release_summary(NEW.id); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER release_config_invalidate AFTER UPDATE ON releases FOR EACH ROW EXECUTE FUNCTION release_config_changed();

-- Relations are authoritative for existing divergent compatibility arrays.
UPDATE test_suites s SET linked_release_ids=ARRAY(SELECT release_id FROM release_suites WHERE suite_id=s.id ORDER BY release_id);
CREATE FUNCTION sync_release_suite_array() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE sid uuid; BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NULL; END IF;
 FOR sid IN SELECT DISTINCT x FROM unnest(CASE WHEN TG_OP='INSERT' THEN ARRAY[NEW.suite_id] WHEN TG_OP='DELETE' THEN ARRAY[OLD.suite_id] ELSE ARRAY[OLD.suite_id,NEW.suite_id] END) x LOOP
 UPDATE test_suites SET linked_release_ids=ARRAY(SELECT release_id FROM release_suites WHERE suite_id=sid ORDER BY release_id) WHERE id=sid;
 END LOOP;
 IF TG_OP<>'INSERT' THEN PERFORM clear_release_summary(OLD.release_id); END IF;
 IF TG_OP<>'DELETE' THEN PERFORM clear_release_summary(NEW.release_id); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER release_suite_array AFTER INSERT OR UPDATE OR DELETE ON release_suites FOR EACH ROW EXECUTE FUNCTION sync_release_suite_array();
CREATE FUNCTION sync_suite_release_links() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NULL; END IF;
 IF cardinality(NEW.linked_release_ids)<>(SELECT count(DISTINCT x) FROM unnest(NEW.linked_release_ids) x) THEN RAISE EXCEPTION 'Duplicate release link' USING ERRCODE='23503'; END IF;
 DELETE FROM release_suites WHERE suite_id=NEW.id AND NOT(release_id=ANY(NEW.linked_release_ids));
 INSERT INTO release_suites(release_id,suite_id) SELECT x,NEW.id FROM unnest(NEW.linked_release_ids) x ON CONFLICT DO NOTHING;
 IF TG_OP='UPDATE' THEN
  PERFORM clear_release_summary(x) FROM unnest(OLD.linked_release_ids) x;
  PERFORM clear_release_summary(release_id) FROM release_suites WHERE suite_id=NEW.id;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER suite_release_links AFTER INSERT OR UPDATE OF linked_release_ids ON test_suites FOR EACH ROW EXECUTE FUNCTION sync_suite_release_links();
CREATE FUNCTION check_release_integrity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM releases r JOIN applications a ON a.id=r.application_id WHERE r.segment_id<>a.segment_id)
 OR EXISTS(SELECT 1 FROM release_suites m JOIN releases r ON r.id=m.release_id JOIN test_suites s ON s.id=m.suite_id WHERE r.application_id<>s.application_id)
 OR EXISTS(SELECT 1 FROM environments e JOIN releases r ON r.id=e.current_release_id WHERE e.segment_id<>r.segment_id OR NOT EXISTS(SELECT 1 FROM application_environments m WHERE m.application_id=r.application_id AND m.environment_id=e.id)) THEN
 RAISE EXCEPTION 'Release parent remap invalidates retained mapping' USING ERRCODE='23503'; END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION retain_release_scope() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (NEW.application_id,NEW.segment_id) IS DISTINCT FROM (OLD.application_id,OLD.segment_id) THEN RAISE EXCEPTION 'Release scope retained' USING ERRCODE='23503'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER release_scope_retained BEFORE UPDATE ON releases FOR EACH ROW EXECUTE FUNCTION retain_release_scope();
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['releases','release_suites','test_suites','applications','environments','application_environments','gate_definitions'] LOOP
 EXECUTE format('CREATE TRIGGER release_integrity_lock BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph()',tab);
 EXECUTE format('CREATE CONSTRAINT TRIGGER release_integrity_check AFTER INSERT OR UPDATE OR DELETE ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_release_integrity()',tab);
 END LOOP;
END $$;
COMMIT;
