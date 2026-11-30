-- CreateTable
CREATE TABLE "agents" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Idle',
    "application_id" UUID NOT NULL,
    "confidence_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
    "policy_version" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prompt_versions" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "session_id" UUID,
    "prompt_version_id" UUID NOT NULL,
    "agent_version" INTEGER NOT NULL,
    "application_version" INTEGER NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "confidence_threshold" DOUBLE PRECISION NOT NULL,
    "capability" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "confidence" DOUBLE PRECISION,
    "policy_compliant" BOOLEAN,
    "output" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "worker_id" TEXT,
    "lease_until" TIMESTAMPTZ(6),
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendations" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "proposal" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Review',
    "escalated" BOOLEAN NOT NULL DEFAULT false,
    "reviewer_id" UUID,
    "review_reason" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "applied_entity_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "critic_findings" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "blocking" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "critic_findings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agents_code_key" ON "agents"("code");

-- CreateIndex
CREATE INDEX "agents_application_id_status_idx" ON "agents"("application_id", "status");

-- CreateIndex
CREATE INDEX "prompt_versions_actor_id_idx" ON "prompt_versions"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "prompt_versions_agent_id_version_key" ON "prompt_versions"("agent_id", "version");

-- CreateIndex
CREATE INDEX "agent_runs_application_id_created_at_idx" ON "agent_runs"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_runs_agent_id_created_at_idx" ON "agent_runs"("agent_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_runs_actor_id_idx" ON "agent_runs"("actor_id");

-- CreateIndex
CREATE INDEX "agent_runs_session_id_idx" ON "agent_runs"("session_id");

-- CreateIndex
CREATE INDEX "agent_runs_prompt_version_id_idx" ON "agent_runs"("prompt_version_id");

-- CreateIndex
CREATE INDEX "agent_runs_status_available_at_created_at_idx" ON "agent_runs"("status", "available_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "recommendations_run_id_key" ON "recommendations"("run_id");

-- CreateIndex
CREATE INDEX "recommendations_reviewer_id_idx" ON "recommendations"("reviewer_id");

-- CreateIndex
CREATE INDEX "recommendations_status_created_at_idx" ON "recommendations"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "critic_findings_run_id_kind_key" ON "critic_findings"("run_id", "kind");

-- AddForeignKey
ALTER TABLE "agents" ADD CONSTRAINT "agents_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prompt_versions" ADD CONSTRAINT "prompt_versions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prompt_versions" ADD CONSTRAINT "prompt_versions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_prompt_version_id_fkey" FOREIGN KEY ("prompt_version_id") REFERENCES "prompt_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "critic_findings" ADD CONSTRAINT "critic_findings_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Guard scope, policy ranges and immutable historical evidence.
ALTER TABLE agents ADD CONSTRAINT agents_policy_check CHECK (version>0 AND policy_version>0 AND confidence_threshold BETWEEN 0 AND 1 AND status IN ('Active','Idle','Learning','Disabled'));
ALTER TABLE prompt_versions ADD CONSTRAINT prompts_bounds CHECK (version>0 AND length(content) BETWEEN 3 AND 2000);
ALTER TABLE agent_runs ADD CONSTRAINT runs_policy_check CHECK (version>0 AND agent_version>0 AND application_version>0 AND policy_version>0 AND confidence_threshold BETWEEN 0 AND 1 AND (confidence IS NULL OR confidence BETWEEN 0 AND 1) AND attempts>=0 AND max_attempts BETWEEN 1 AND 5 AND simulated AND status IN ('Queued','Running','Completed','Failed'));
ALTER TABLE recommendations ADD CONSTRAINT recommendation_status_check CHECK (version>0 AND status IN ('Review','Accepted','Rejected','Escalated'));
ALTER TABLE critic_findings ADD CONSTRAINT critic_severity_check CHECK (severity IN ('Info','High'));
CREATE FUNCTION agents_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Agent evidence is immutable'; END $$;
CREATE TRIGGER prompt_immutable BEFORE UPDATE OR DELETE ON prompt_versions FOR EACH ROW EXECUTE FUNCTION agents_immutable();
CREATE TRIGGER critic_immutable BEFORE UPDATE OR DELETE ON critic_findings FOR EACH ROW EXECUTE FUNCTION agents_immutable();
CREATE FUNCTION agents_run_scope() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM agents a JOIN prompt_versions p ON p.agent_id=a.id WHERE a.id=NEW.agent_id AND a.application_id=NEW.application_id AND p.id=NEW.prompt_version_id) THEN RAISE EXCEPTION 'Agent prompt application scope mismatch'; END IF;
 IF TG_OP='UPDATE' AND (NEW.agent_id,NEW.application_id,NEW.actor_id,NEW.prompt_version_id,NEW.agent_version,NEW.application_version,NEW.policy_version,NEW.input,NEW.capability,NEW.confidence_threshold) IS DISTINCT FROM (OLD.agent_id,OLD.application_id,OLD.actor_id,OLD.prompt_version_id,OLD.agent_version,OLD.application_version,OLD.policy_version,OLD.input,OLD.capability,OLD.confidence_threshold) THEN RAISE EXCEPTION 'Run snapshot is immutable'; END IF;
 IF TG_OP='UPDATE' AND OLD.status='Completed' AND (to_jsonb(NEW)-'session_id') IS DISTINCT FROM (to_jsonb(OLD)-'session_id') THEN RAISE EXCEPTION 'Completed inference is immutable'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER run_scope BEFORE INSERT OR UPDATE ON agent_runs FOR EACH ROW EXECUTE FUNCTION agents_run_scope();
CREATE FUNCTION agents_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND (NEW.run_id,NEW.summary,NEW.proposal) IS DISTINCT FROM (OLD.run_id,OLD.summary,OLD.proposal) THEN RAISE EXCEPTION 'Proposal immutable'; END IF;
 IF TG_OP='UPDATE' AND OLD.status IN ('Accepted','Rejected') THEN RAISE EXCEPTION 'Review immutable'; END IF;
 IF NEW.reviewer_id IS NOT NULL AND EXISTS(SELECT 1 FROM agent_runs WHERE id=NEW.run_id AND actor_id=NEW.reviewer_id) THEN RAISE EXCEPTION 'Distinct human required'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER review_guard BEFORE INSERT OR UPDATE ON recommendations FOR EACH ROW EXECUTE FUNCTION agents_review_guard();
