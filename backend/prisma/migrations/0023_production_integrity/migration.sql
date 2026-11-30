BEGIN;
CREATE FUNCTION production_terminal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.status='RolledBack' AND NEW.status<>'RolledBack') OR (OLD.status='Failed' AND NEW.status='Succeeded') THEN
 RAISE EXCEPTION 'Terminal deployment cannot reopen' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_terminal BEFORE UPDATE ON deployments FOR EACH ROW EXECUTE FUNCTION production_terminal_guard();
CREATE FUNCTION production_lesson_chronology_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='lessons' THEN
 PERFORM id FROM post_deployment_events WHERE id=NEW.event_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM post_deployment_events WHERE id=NEW.event_id AND occurred_at>NEW.learned_at) THEN
 RAISE EXCEPTION 'Lesson predates event' USING ERRCODE='23514'; END IF;
 ELSE
 IF EXISTS(SELECT 1 FROM lessons WHERE event_id=NEW.id AND learned_at<NEW.occurred_at) THEN
 RAISE EXCEPTION 'Event moved after linked lesson' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_lesson_chronology BEFORE INSERT OR UPDATE ON lessons FOR EACH ROW EXECUTE FUNCTION production_lesson_chronology_guard();
CREATE TRIGGER production_event_chronology BEFORE UPDATE ON post_deployment_events FOR EACH ROW EXECUTE FUNCTION production_lesson_chronology_guard();
ALTER TABLE lessons ADD CONSTRAINT production_feedback_pair CHECK ((feedback_test_id IS NULL)=(feedback_key IS NULL));
COMMIT;
-- Manual rollback, only after approved history export: drop these three triggers,
-- their two functions and production_feedback_pair in a new reviewed migration.
