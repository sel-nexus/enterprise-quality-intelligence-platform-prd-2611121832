BEGIN;
ALTER TABLE procedures ADD COLUMN config_version integer NOT NULL DEFAULT 1 CHECK(config_version > 0);
ALTER TABLE approvals ADD COLUMN procedure_version integer;
-- Existing decisions lack captured configuration provenance: leave them unbound, never infer approval.
ALTER TABLE approvals ADD CHECK(procedure_id IS NOT NULL OR procedure_version IS NULL);
ALTER TABLE procedures ADD CHECK(compliance_rule IN ('EvidenceAndApproval','Evidence','Approval','Framework','Tool'));
CREATE FUNCTION governance_parent_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM (
 SELECT segment_id,application_id,release_id FROM procedures UNION ALL SELECT segment_id,application_id,release_id FROM approvals UNION ALL SELECT segment_id,application_id,release_id FROM waivers UNION ALL SELECT segment_id,application_id,release_id FROM risk_acceptances UNION ALL SELECT segment_id,application_id,release_id FROM policy_exceptions
 ) g LEFT JOIN applications a ON a.id=g.application_id LEFT JOIN releases r ON r.id=g.release_id WHERE (g.application_id IS NOT NULL AND a.segment_id IS DISTINCT FROM g.segment_id) OR (g.release_id IS NOT NULL AND (r.application_id IS DISTINCT FROM g.application_id OR r.segment_id IS DISTINCT FROM g.segment_id))) THEN RAISE EXCEPTION 'Governance parent remap mismatch' USING ERRCODE='23503'; END IF;
 IF EXISTS(SELECT 1 FROM governance_evidence l JOIN evidence e ON e.id=l.evidence_id JOIN executions ex ON ex.id=e.execution_id JOIN (
 SELECT id,segment_id,application_id,release_id FROM procedures UNION ALL SELECT id,segment_id,application_id,release_id FROM approvals UNION ALL SELECT id,segment_id,application_id,release_id FROM waivers UNION ALL SELECT id,segment_id,application_id,release_id FROM risk_acceptances UNION ALL SELECT id,segment_id,application_id,release_id FROM policy_exceptions
 ) g ON g.id=coalesce(l.procedure_id,l.approval_id,l.waiver_id,l.risk_acceptance_id,l.policy_exception_id) WHERE ex.segment_id IS DISTINCT FROM g.segment_id OR (g.application_id IS NOT NULL AND ex.application_id IS DISTINCT FROM g.application_id) OR (g.release_id IS NOT NULL AND ex.release_id IS DISTINCT FROM g.release_id)) THEN RAISE EXCEPTION 'Governance evidence parent remap mismatch' USING ERRCODE='23503'; END IF;
 RETURN NULL;
END $$;
DO $$ DECLARE tab text; BEGIN FOREACH tab IN ARRAY ARRAY['applications','releases','executions','evidence','governance_evidence','procedures','approvals','waivers','risk_acceptances','policy_exceptions'] LOOP
 EXECUTE format('CREATE CONSTRAINT TRIGGER governance_parent_check AFTER INSERT OR UPDATE OR DELETE ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION governance_parent_integrity()',tab);
END LOOP; END $$;
CREATE FUNCTION governance_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE permitted boolean;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'Pending' THEN RAISE EXCEPTION 'Create pending review first' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='approvals' AND NEW.procedure_id IS NOT NULL THEN
   IF NEW.procedure_version IS DISTINCT FROM (SELECT config_version FROM procedures WHERE id=NEW.procedure_id) THEN RAISE EXCEPTION 'Capture current procedure version' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF (NEW.requester_id,NEW.reviewer_id,NEW.procedure_id) IS DISTINCT FROM (OLD.requester_id,OLD.reviewer_id,OLD.procedure_id) THEN RAISE EXCEPTION 'Review routing retained' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='approvals' THEN
  IF NEW.procedure_version IS DISTINCT FROM OLD.procedure_version THEN RAISE EXCEPTION 'Approval configuration retained' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  IF OLD.status<>'Pending' OR NEW.status NOT IN ('Approved','Rejected','Withdrawn') OR NEW.version<>OLD.version+1 OR NEW.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Invalid versioned review transition' USING ERRCODE='23514'; END IF;
  IF NEW.status IN ('Approved','Rejected') THEN
   SELECT EXISTS(SELECT 1 FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=NEW.reviewer_id AND u.status='Active' AND ((r.name='Platform Administrator' AND EXISTS(SELECT 1 FROM role_permissions p WHERE p.role_id=r.id AND p.resource='governance' AND p.permission=CASE WHEN TG_TABLE_NAME='waivers' THEN 'Waive' ELSE 'Approve' END) AND EXISTS(SELECT 1 FROM role_permissions p WHERE p.role_id=r.id AND p.resource='governance' AND p.permission='View')) OR EXISTS(SELECT 1 FROM user_scopes s JOIN roles sr ON sr.id=s.role_id WHERE s.user_id=u.id AND s.segment_id=NEW.segment_id AND (s.application_id IS NULL OR s.application_id=NEW.application_id) AND sr.name NOT IN ('Read Only User','Auditor','Vendor Partner') AND EXISTS(SELECT 1 FROM role_permissions p WHERE p.role_id=sr.id AND p.resource='governance' AND p.permission=CASE WHEN TG_TABLE_NAME='waivers' THEN 'Waive' ELSE 'Approve' END) AND EXISTS(SELECT 1 FROM role_permissions p WHERE p.role_id=sr.id AND p.resource='governance' AND p.permission='View')))) INTO permitted;
   IF NOT permitted OR length(trim(NEW.decision_reason))=0 OR NEW.decided_at IS NULL THEN RAISE EXCEPTION 'Current authorized justified reviewer required' USING ERRCODE='23514'; END IF;
   IF TG_TABLE_NAME='approvals' AND NEW.procedure_id IS NOT NULL THEN
    IF NEW.procedure_version IS DISTINCT FROM (SELECT config_version FROM procedures WHERE id=NEW.procedure_id AND status='Active') THEN RAISE EXCEPTION 'Procedure configuration changed' USING ERRCODE='23514'; END IF;
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
-- Session identity is not a database login identity. The source service transaction must reload it.
CREATE FUNCTION governance_decision_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text; h record;
BEGIN
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  k:=CASE TG_TABLE_NAME WHEN 'risk_acceptances' THEN 'risk-acceptances' WHEN 'policy_exceptions' THEN 'policy-exceptions' ELSE TG_TABLE_NAME END;
  SELECT * INTO h FROM governance_history WHERE kind=k AND entity_id=NEW.id AND version=NEW.version;
  IF NOT FOUND OR h.action<>NEW.status OR length(trim(h.reason))=0 OR h.actor_id<>(CASE WHEN NEW.status='Withdrawn' THEN NEW.requester_id ELSE NEW.reviewer_id END) OR h.snapshot->>'status'<>NEW.status OR (h.snapshot->>'version')::integer<>NEW.version THEN RAISE EXCEPTION 'Matching decision history required in transaction' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NULL;
END $$;
DO $$ DECLARE tab text; BEGIN FOREACH tab IN ARRAY ARRAY['approvals','waivers','risk_acceptances','policy_exceptions'] LOOP
 EXECUTE format('CREATE TRIGGER governance_decision_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION governance_decision_guard()',tab);
 EXECUTE format('CREATE CONSTRAINT TRIGGER governance_decision_history AFTER UPDATE ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION governance_decision_history()',tab);
END LOOP; END $$;
COMMIT;
