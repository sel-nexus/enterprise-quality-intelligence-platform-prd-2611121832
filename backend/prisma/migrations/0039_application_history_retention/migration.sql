-- Retain identity independently of live inventory; never rewrite history rows.
BEGIN;
LOCK TABLE applications, audit_events, usage_events IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE application_history_contexts (
 id uuid PRIMARY KEY,
 code text NOT NULL,
 name text NOT NULL,
 segment_id uuid NOT NULL,
 application_created_at timestamptz NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT now(),
 capture_source text NOT NULL CHECK (capture_source IN ('MigrationCurrentState','ApplicationCreated'))
);
-- Existing context is current state at migration, not fabricated event-time history.
INSERT INTO application_history_contexts(id,code,name,segment_id,application_created_at,capture_source)
 SELECT id,code,name,segment_id,created_at,'MigrationCurrentState' FROM applications;
CREATE FUNCTION application_history_capture() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO application_history_contexts(id,code,name,segment_id,application_created_at,capture_source)
 VALUES(NEW.id,NEW.code,NEW.name,NEW.segment_id,NEW.created_at,'ApplicationCreated');
 RETURN NEW;
END $$;
CREATE TRIGGER application_history_capture AFTER INSERT ON applications
 FOR EACH ROW EXECUTE FUNCTION application_history_capture();
CREATE TRIGGER application_history_immutable BEFORE UPDATE OR DELETE ON application_history_contexts
 FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();
ALTER TABLE audit_events DROP CONSTRAINT audit_events_application_id_fkey;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_application_id_fkey
 FOREIGN KEY(application_id) REFERENCES application_history_contexts(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE usage_events DROP CONSTRAINT usage_events_application_id_fkey;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_application_id_fkey
 FOREIGN KEY(application_id) REFERENCES application_history_contexts(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
-- A retained identity is not authority for new access to a removed application.
CREATE FUNCTION application_usage_live_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM id FROM applications WHERE id=NEW.application_id FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Usage requires a live application' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER application_usage_live_context BEFORE INSERT ON usage_events
 FOR EACH ROW EXECUTE FUNCTION application_usage_live_context();
COMMIT;
-- Rollback needs a NEW approved migration and preserved evidence. Restoring live FKs
-- is impossible while history references deleted inventory; never purge to force it.
