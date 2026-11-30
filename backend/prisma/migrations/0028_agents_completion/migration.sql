-- Add separately identifiable immutable deterministic critic runs; never alter 0027.
CREATE TABLE agent_critic_runs (
 id uuid PRIMARY KEY,
 run_id uuid NOT NULL UNIQUE REFERENCES agent_runs(id) ON DELETE RESTRICT,
 engine text NOT NULL DEFAULT 'DeterministicPolicyCritic',
 engine_version integer NOT NULL DEFAULT 1 CHECK(engine_version > 0),
 policy_version integer NOT NULL CHECK(policy_version > 0),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER agent_critic_run_immutable BEFORE UPDATE OR DELETE ON agent_critic_runs FOR EACH ROW EXECUTE FUNCTION agents_immutable();
CREATE FUNCTION agents_critic_context() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM agent_runs WHERE id=NEW.run_id AND status='Running' AND policy_version=NEW.policy_version) OR NEW.engine!='DeterministicPolicyCritic' OR (NEW.result->>'label') IS DISTINCT FROM 'SIMULATED' THEN RAISE EXCEPTION 'Invalid deterministic critic context'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER agent_critic_context BEFORE INSERT ON agent_critic_runs FOR EACH ROW EXECUTE FUNCTION agents_critic_context();
CREATE FUNCTION agents_completion_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status='Completed' AND NOT EXISTS(SELECT 1 FROM agent_critic_runs WHERE run_id=NEW.id AND policy_version=NEW.policy_version) THEN RAISE EXCEPTION 'Separate critic run required'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER agent_completion_guard BEFORE INSERT OR UPDATE ON agent_runs FOR EACH ROW EXECUTE FUNCTION agents_completion_guard();
CREATE FUNCTION agents_acceptance_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status IN ('Accepted','Rejected','Escalated') AND (NEW.reviewer_id IS NULL OR NEW.reviewed_at IS NULL OR NEW.review_reason IS NULL OR length(trim(NEW.review_reason))<3) THEN RAISE EXCEPTION 'Complete human review required'; END IF;
 IF NEW.status='Accepted' AND NOT EXISTS(SELECT 1 FROM agent_runs r JOIN agent_critic_runs c ON c.run_id=r.id WHERE r.id=NEW.run_id AND r.status='Completed' AND r.policy_compliant AND r.confidence>=r.confidence_threshold AND c.policy_version=r.policy_version AND c.result->>'blocking'='false' AND EXISTS(SELECT 1 FROM critic_findings f WHERE f.run_id=r.id AND f.kind='HumanReview') AND NOT EXISTS(SELECT 1 FROM critic_findings f WHERE f.run_id=r.id AND f.blocking)) THEN RAISE EXCEPTION 'Critic blocks acceptance'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER agent_acceptance_guard BEFORE INSERT OR UPDATE ON recommendations FOR EACH ROW EXECUTE FUNCTION agents_acceptance_guard();
-- Rollback requires approved evidence export and a NEW reviewed migration removing guards
-- and agent_critic_runs after preservation; never edit 0027 or erase accepted domain tests.
