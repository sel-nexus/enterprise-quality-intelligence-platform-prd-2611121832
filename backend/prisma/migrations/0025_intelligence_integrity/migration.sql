BEGIN;
ALTER TABLE metric_definitions ADD COLUMN base_key text, ADD COLUMN scope_key text NOT NULL DEFAULT 'global', ADD COLUMN segment_id uuid REFERENCES segments(id) ON DELETE RESTRICT, ADD COLUMN application_id uuid REFERENCES applications(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX metric_definitions_base_key_scope_key_key ON metric_definitions(base_key,scope_key);
ALTER TABLE metric_definitions ADD CONSTRAINT metric_scope CHECK ((scope_key = 'global' AND segment_id IS NULL AND application_id IS NULL) OR (scope_key <> 'global' AND segment_id IS NOT NULL AND base_key IS NOT NULL));
CREATE FUNCTION intelligence_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Intelligence history is append only' USING ERRCODE = '23514'; END $$;
CREATE TRIGGER metric_history_immutable BEFORE UPDATE OR DELETE ON metric_config_history FOR EACH ROW EXECUTE FUNCTION intelligence_append_only();
CREATE TRIGGER metric_observation_immutable BEFORE UPDATE OR DELETE ON metric_observations FOR EACH ROW EXECUTE FUNCTION intelligence_append_only();
CREATE TRIGGER usage_event_immutable BEFORE UPDATE OR DELETE ON usage_events FOR EACH ROW EXECUTE FUNCTION intelligence_append_only();
ALTER TABLE metric_config_history ADD CONSTRAINT metric_history_positive CHECK (version > 0);
CREATE UNIQUE INDEX metric_history_effective_unique ON metric_config_history(definition_id,effective_from);
CREATE FUNCTION intelligence_observation_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE config jsonb; effective timestamptz; next_effective timestamptz;
BEGIN
 SELECT snapshot,effective_from INTO config,effective FROM metric_config_history WHERE definition_id=NEW.definition_id AND version=NEW.config_version;
 SELECT min(effective_from) INTO next_effective FROM metric_config_history WHERE definition_id=NEW.definition_id AND effective_from>effective;
 IF config IS NULL OR NEW.observed_at<effective OR (next_effective IS NOT NULL AND NEW.observed_at>=next_effective) OR NEW.observed_at>now() OR NEW.unit<>config->>'unit' OR NEW.input_unit<>config->>'inputUnit' OR NEW.source<>'measured' THEN RAISE EXCEPTION 'Invalid effective observation' USING ERRCODE='23514'; END IF;
 IF config->>'formulaId'='ratio' AND (NEW.denominator IS NULL OR NEW.numerator>NEW.denominator) THEN RAISE EXCEPTION 'Invalid ratio' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER metric_observation_integrity BEFORE INSERT ON metric_observations FOR EACH ROW EXECUTE FUNCTION intelligence_observation_integrity();
COMMIT;
