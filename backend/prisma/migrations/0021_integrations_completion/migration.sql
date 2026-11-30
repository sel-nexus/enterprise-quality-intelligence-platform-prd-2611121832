BEGIN;
ALTER TABLE notification_events ADD COLUMN recipient_cursor uuid;
CREATE TABLE integration_notification_outbox (
 id bigserial PRIMARY KEY,
 source_key text NOT NULL UNIQUE,
 payload jsonb NOT NULL,
 processed_at timestamptz
);
CREATE INDEX integration_notification_outbox_pending ON integration_notification_outbox(id) WHERE processed_at IS NULL;
-- Transactional capture eliminates polling scans and late-commit cursor gaps.
CREATE FUNCTION capture_integration_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE key text; seg uuid; app uuid; resource_name text; entity uuid; trigger_name text;
BEGIN
 entity := NEW.id;
 IF TG_TABLE_NAME = 'executions' THEN
   IF NEW.status NOT IN ('Passed','Failed') THEN RETURN NEW; END IF;
   key := 'execution:' || NEW.id; seg := NEW.segment_id; app := NEW.application_id; resource_name := 'execution';
   trigger_name := CASE NEW.status WHEN 'Passed' THEN 'Test Execution Completed' ELSE 'Test Execution Failed' END;
 ELSIF TG_TABLE_NAME = 'release_evaluations' THEN
   SELECT segment_id, application_id INTO seg,app FROM releases WHERE id=NEW.release_id;
   entity := NEW.release_id; resource_name := 'releases'; key := 'release:' || NEW.id;
   trigger_name := CASE WHEN NEW.recommendation='Ready' THEN 'Release Ready' WHEN NEW.recommendation IN ('Not Ready','Blocked') THEN 'Release Blocked' ELSE NULL END;
 ELSIF TG_TABLE_NAME = 'gate_results' THEN
   IF NEW.status <> 'Fail' THEN RETURN NEW; END IF;
   SELECT segment_id,application_id INTO seg,app FROM releases WHERE id=NEW.release_id;
   entity:=NEW.release_id; resource_name:='releases';key:='gate:'||NEW.evaluation_id;trigger_name:='Quality Gate Failed';
 ELSIF TG_TABLE_NAME IN ('approvals','waivers') THEN
   IF NEW.status <> 'Pending' THEN RETURN NEW; END IF;
   seg:=NEW.segment_id;app:=NEW.application_id;resource_name:='governance';
   key:=CASE TG_TABLE_NAME WHEN 'approvals' THEN 'approval:' ELSE 'waiver:' END||NEW.id;
   trigger_name:=CASE TG_TABLE_NAME WHEN 'approvals' THEN 'Approval Required' ELSE 'Waiver Requested' END;
 ELSIF TG_TABLE_NAME = 'environments' THEN
   IF NEW.availability_status = 'Available' THEN RETURN NEW; END IF;
   seg:=NEW.segment_id;resource_name:='environments';key:='environment:'||NEW.id||':'||NEW.version;trigger_name:='Environment Unavailable';
 ELSIF TG_TABLE_NAME = 'data_operations' THEN
   IF NEW.action <> 'refresh' OR NEW.status <> 'Completed' OR NEW.dataset_id IS NULL THEN RETURN NEW; END IF;
   SELECT segment_id,application_id INTO seg,app FROM datasets WHERE id=NEW.dataset_id;
   entity:=NEW.dataset_id;resource_name:='testdata';key:='refresh:'||NEW.id;trigger_name:='Test Data Refresh Complete';
 END IF;
 IF trigger_name IS NOT NULL AND seg IS NOT NULL THEN
 INSERT INTO integration_notification_outbox(source_key,payload) VALUES(key,jsonb_build_object('sourceKey',key,'segmentId',seg,'applicationId',app,'resource',resource_name,'trigger',trigger_name,'entityId',entity)) ON CONFLICT(source_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON release_evaluations FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON gate_results FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON approvals FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON waivers FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON environments FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
CREATE TRIGGER integrations_notification_capture AFTER INSERT OR UPDATE ON data_operations FOR EACH ROW EXECUTE FUNCTION capture_integration_notification();
COMMIT;
-- Manual rollback: drop the seven integrations_notification_capture triggers, then
-- DROP FUNCTION capture_integration_notification(); DROP TABLE integration_notification_outbox;
-- ALTER TABLE notification_events DROP COLUMN recipient_cursor;
-- Retain delivered notifications/audits; rollback loses only pending collector work.
