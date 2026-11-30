BEGIN;
-- Retained observations/history remain untouched. New writes fail closed.
CREATE FUNCTION intelligence_definition_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.scope_key <> COALESCE(NEW.application_id::text,NEW.segment_id::text,'global') OR (NEW.application_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM applications WHERE id=NEW.application_id AND segment_id=NEW.segment_id)) THEN
 RAISE EXCEPTION 'Definition scope mismatch' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND (NEW.id,NEW.key,NEW.base_key,NEW.scope_key,NEW.segment_id,NEW.application_id,NEW.unit,NEW.input_unit,NEW.formula_id) IS DISTINCT FROM (OLD.id,OLD.key,OLD.base_key,OLD.scope_key,OLD.segment_id,OLD.application_id,OLD.unit,OLD.input_unit,OLD.formula_id) THEN
 RAISE EXCEPTION 'Definition identity and units are immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER metric_definition_scope BEFORE INSERT OR UPDATE ON metric_definitions FOR EACH ROW EXECUTE FUNCTION intelligence_definition_scope();
CREATE FUNCTION intelligence_history_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d metric_definitions; previous metric_config_history;
BEGIN
 SELECT * INTO d FROM metric_definitions WHERE id=NEW.definition_id FOR UPDATE;
 SELECT * INTO previous FROM metric_config_history WHERE definition_id=NEW.definition_id ORDER BY version DESC LIMIT 1;
 IF d.id IS NULL OR NEW.version<>d.version OR NEW.effective_from<>d.effective_from OR
 (NEW.snapshot->>'id') IS DISTINCT FROM d.id::text OR (NEW.snapshot->>'version')::int IS DISTINCT FROM NEW.version OR
 abs(extract(epoch FROM ((NEW.snapshot->>'effectiveFrom')::timestamptz-NEW.effective_from)))>0.001 OR
 (NEW.snapshot->>'key') IS DISTINCT FROM d.key OR (NEW.snapshot->>'baseKey') IS DISTINCT FROM d.base_key OR
 COALESCE(NEW.snapshot->>'scopeKey','global') IS DISTINCT FROM d.scope_key OR
 (NEW.snapshot->>'segmentId') IS DISTINCT FROM d.segment_id::text OR (NEW.snapshot->>'applicationId') IS DISTINCT FROM d.application_id::text OR
 (NEW.snapshot->>'unit') IS DISTINCT FROM d.unit OR (NEW.snapshot->>'inputUnit') IS DISTINCT FROM d.input_unit OR
 (NEW.snapshot->>'formulaId') IS DISTINCT FROM d.formula_id OR
 (NEW.snapshot->'weights') IS DISTINCT FROM d.weights OR
 (NEW.snapshot->>'freshnessHours')::int IS DISTINCT FROM d.freshness_hours OR
 (NEW.snapshot->>'threshold')::numeric IS DISTINCT FROM d.threshold OR
 ARRAY(SELECT jsonb_array_elements_text(NEW.snapshot->'sourcePrecedence')) IS DISTINCT FROM d.source_precedence OR
 (previous.id IS NOT NULL AND (NEW.version<>previous.version+1 OR NEW.effective_from<=previous.effective_from)) OR
 EXISTS(SELECT 1 FROM metric_observations WHERE definition_id=NEW.definition_id AND observed_at>=NEW.effective_from)
 THEN RAISE EXCEPTION 'Invalid history snapshot or retroactive configuration' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER metric_history_integrity BEFORE INSERT ON metric_config_history FOR EACH ROW EXECUTE FUNCTION intelligence_history_integrity();
CREATE FUNCTION intelligence_observation_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d metric_definitions; config jsonb; segment uuid;
BEGIN
 SELECT * INTO d FROM metric_definitions WHERE id=NEW.definition_id FOR UPDATE;
 SELECT snapshot INTO config FROM metric_config_history WHERE definition_id=NEW.definition_id AND version=NEW.config_version;
 SELECT segment_id INTO segment FROM applications WHERE id=NEW.application_id;
 IF d.id IS NULL OR config IS NULL OR (config->>'id') IS DISTINCT FROM NEW.definition_id::text OR (config->>'version')::int IS DISTINCT FROM NEW.config_version OR
 (d.application_id IS NOT NULL AND d.application_id<>NEW.application_id) OR (d.segment_id IS NOT NULL AND d.segment_id<>segment) OR
 (config->>'applicationId') IS DISTINCT FROM d.application_id::text OR (config->>'segmentId') IS DISTINCT FROM d.segment_id::text OR
 COALESCE(config->>'scopeKey','global') IS DISTINCT FROM d.scope_key OR
 (config->>'formulaId'='weighted') OR (config->>'formulaId'<>'ratio' AND NEW.denominator IS NOT NULL)
 THEN RAISE EXCEPTION 'Observation definition scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER metric_observation_scope BEFORE INSERT ON metric_observations FOR EACH ROW EXECUTE FUNCTION intelligence_observation_scope();
CREATE TABLE usage_read_intents (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 resource text NOT NULL, request_id text NOT NULL UNIQUE, application_ids uuid[] NOT NULL,
 returned_item_count int NOT NULL CHECK(returned_item_count BETWEEN 0 AND 100), semantics text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_read_intents_user_id_occurred_at_idx ON usage_read_intents(user_id,occurred_at);
CREATE TRIGGER usage_read_intent_immutable BEFORE UPDATE OR DELETE ON usage_read_intents FOR EACH ROW EXECUTE FUNCTION intelligence_append_only();
CREATE TABLE intelligence_usage_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id bigint NOT NULL, source_table text NOT NULL,
 source_id uuid NOT NULL, application_id uuid NOT NULL, operation text NOT NULL,
 actor_id uuid REFERENCES users(id) ON DELETE RESTRICT, audit_id uuid REFERENCES audit_events(id) ON DELETE RESTRICT,
 request_id text, occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intelligence_usage_outbox_application_id_occurred_at_idx ON intelligence_usage_outbox(application_id,occurred_at);
CREATE INDEX intelligence_usage_outbox_transaction_id_source_id_idx ON intelligence_usage_outbox(transaction_id,source_id);
-- Capture actual changed domain rows, including writes whose audit follows the write.
CREATE FUNCTION intelligence_usage_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row jsonb; app uuid; a audit_events;
BEGIN
 IF TG_OP='UPDATE' AND to_jsonb(NEW)=to_jsonb(OLD) THEN RETURN NEW; END IF;
 row := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 app := CASE WHEN TG_TABLE_NAME='applications' THEN (row->>'id')::uuid ELSE (row->>'application_id')::uuid END;
 SELECT * INTO a FROM audit_events WHERE entity_id=(row->>'id')::uuid AND xmin::text=pg_current_xact_id()::text ORDER BY created_at DESC LIMIT 1;
 INSERT INTO intelligence_usage_outbox(transaction_id,source_table,source_id,application_id,operation,actor_id,audit_id,request_id)
 VALUES(txid_current(),TG_TABLE_NAME,(row->>'id')::uuid,app,TG_OP,a.actor_id,a.id,a.request_id);
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER intelligence_application_usage AFTER INSERT OR UPDATE OR DELETE ON applications FOR EACH ROW EXECUTE FUNCTION intelligence_usage_write();
CREATE TRIGGER intelligence_test_usage AFTER INSERT OR UPDATE OR DELETE ON test_cases FOR EACH ROW EXECUTE FUNCTION intelligence_usage_write();
CREATE TRIGGER intelligence_suite_usage AFTER INSERT OR UPDATE OR DELETE ON test_suites FOR EACH ROW EXECUTE FUNCTION intelligence_usage_write();
CREATE TRIGGER intelligence_execution_usage AFTER INSERT OR UPDATE OR DELETE ON executions FOR EACH ROW EXECUTE FUNCTION intelligence_usage_write();
CREATE TRIGGER intelligence_result_usage AFTER INSERT OR UPDATE OR DELETE ON execution_results FOR EACH ROW EXECUTE FUNCTION intelligence_usage_write();
CREATE FUNCTION intelligence_usage_attribute() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE intelligence_usage_outbox SET actor_id=NEW.actor_id,audit_id=NEW.id,request_id=NEW.request_id
 WHERE transaction_id=txid_current() AND source_id=NEW.entity_id AND audit_id IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER intelligence_audit_usage AFTER INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION intelligence_usage_attribute();
COMMIT;
-- Rollback requires approved evidence export and a NEW migration. Never erase retained histories or edit 0024/0025.
