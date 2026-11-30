BEGIN;
ALTER TABLE procedures ADD COLUMN weight double precision NOT NULL DEFAULT 1 CHECK(weight>0 AND weight<=100), ADD COLUMN component text NOT NULL DEFAULT 'Quality' CHECK(component IN ('Business','Technical','Quality','Operational')), ADD COLUMN provenance text NOT NULL DEFAULT 'Inferred equal-weight governance baseline' CHECK(length(trim(provenance))>0);
ALTER TABLE governance_history ADD COLUMN procedure_id uuid REFERENCES procedures(id) ON DELETE RESTRICT ON UPDATE RESTRICT, ADD COLUMN approval_id uuid REFERENCES approvals(id) ON DELETE RESTRICT ON UPDATE RESTRICT, ADD COLUMN waiver_id uuid REFERENCES waivers(id) ON DELETE RESTRICT ON UPDATE RESTRICT, ADD COLUMN risk_acceptance_id uuid REFERENCES risk_acceptances(id) ON DELETE RESTRICT ON UPDATE RESTRICT, ADD COLUMN policy_exception_id uuid REFERENCES policy_exceptions(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
-- Bind retained history to its actual entity without modifying snapshots or audit meaning.
ALTER TABLE governance_history DISABLE TRIGGER immutable_governance_history;
UPDATE governance_history SET procedure_id=CASE WHEN kind='procedures' THEN entity_id END, approval_id=CASE WHEN kind='approvals' THEN entity_id END, waiver_id=CASE WHEN kind='waivers' THEN entity_id END, risk_acceptance_id=CASE WHEN kind='risk-acceptances' THEN entity_id END, policy_exception_id=CASE WHEN kind='policy-exceptions' THEN entity_id END;
ALTER TABLE governance_history ENABLE TRIGGER immutable_governance_history;
ALTER TABLE governance_history ADD CONSTRAINT governance_history_entity CHECK(num_nonnulls(procedure_id,approval_id,waiver_id,risk_acceptance_id,policy_exception_id)=1 AND entity_id=coalesce(procedure_id,approval_id,waiver_id,risk_acceptance_id,policy_exception_id) AND kind=CASE WHEN procedure_id IS NOT NULL THEN 'procedures' WHEN approval_id IS NOT NULL THEN 'approvals' WHEN waiver_id IS NOT NULL THEN 'waivers' WHEN risk_acceptance_id IS NOT NULL THEN 'risk-acceptances' ELSE 'policy-exceptions' END);
CREATE INDEX ON governance_history(procedure_id);
CREATE INDEX ON governance_history(approval_id);
CREATE INDEX ON governance_history(waiver_id);
CREATE INDEX ON governance_history(risk_acceptance_id);
CREATE INDEX ON governance_history(policy_exception_id);
CREATE FUNCTION governance_history_bind() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 NEW.procedure_id:=CASE WHEN NEW.kind='procedures' THEN NEW.entity_id END;
 NEW.approval_id:=CASE WHEN NEW.kind='approvals' THEN NEW.entity_id END;
 NEW.waiver_id:=CASE WHEN NEW.kind='waivers' THEN NEW.entity_id END;
 NEW.risk_acceptance_id:=CASE WHEN NEW.kind='risk-acceptances' THEN NEW.entity_id END;
 NEW.policy_exception_id:=CASE WHEN NEW.kind='policy-exceptions' THEN NEW.entity_id END;
 RETURN NEW;
END $$;
CREATE TRIGGER governance_history_bind BEFORE INSERT ON governance_history FOR EACH ROW EXECUTE FUNCTION governance_history_bind();
CREATE FUNCTION governance_config_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (to_jsonb(NEW)-ARRAY['version','config_version','updated_at','created_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['version','config_version','updated_at','created_at']) THEN
  NEW.config_version:=OLD.config_version+1;
 ELSE NEW.config_version:=OLD.config_version;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER governance_config_version BEFORE UPDATE ON procedures FOR EACH ROW EXECUTE FUNCTION governance_config_version();
CREATE OR REPLACE FUNCTION governance_decision_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text; h record; f record; camel text;
BEGIN
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  k:=CASE TG_TABLE_NAME WHEN 'risk_acceptances' THEN 'risk-acceptances' WHEN 'policy_exceptions' THEN 'policy-exceptions' ELSE TG_TABLE_NAME END;
  SELECT * INTO h FROM governance_history WHERE kind=k AND entity_id=NEW.id AND version=NEW.version;
  IF NOT FOUND OR h.action<>NEW.status OR length(trim(h.reason))=0 OR h.actor_id<>(CASE WHEN NEW.status='Withdrawn' THEN NEW.requester_id ELSE NEW.reviewer_id END) OR (NEW.status<>'Withdrawn' AND h.reason IS DISTINCT FROM NEW.decision_reason) THEN RAISE EXCEPTION 'Matching decision history required in transaction' USING ERRCODE='23514'; END IF;
  FOR f IN SELECT key,value FROM jsonb_each(to_jsonb(NEW)) LOOP
   SELECT string_agg(CASE WHEN ord=1 THEN part ELSE initcap(part) END,'' ORDER BY ord) INTO camel FROM unnest(string_to_array(f.key,'_')) WITH ORDINALITY AS x(part,ord);
   IF f.key IN ('created_at','updated_at','expires_at','decided_at') AND f.value<>'null'::jsonb THEN
    IF h.snapshot->>camel IS NULL OR abs(extract(epoch FROM ((h.snapshot->>camel)::timestamptz-(f.value#>>'{}')::timestamptz)))>0.001 THEN RAISE EXCEPTION 'Decision timestamp snapshot mismatch' USING ERRCODE='23514'; END IF;
   ELSIF h.snapshot->camel IS DISTINCT FROM f.value THEN RAISE EXCEPTION 'Decision snapshot mismatch: %',camel USING ERRCODE='23514'; END IF;
  END LOOP;
 END IF;
 RETURN NULL;
END $$;
COMMIT;
