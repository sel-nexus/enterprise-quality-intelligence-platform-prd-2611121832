-- CreateTable
CREATE TABLE "releases" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "qe_owner_id" UUID NOT NULL,
    "release_date" TIMESTAMPTZ(6) NOT NULL,
    "release_type" TEXT NOT NULL DEFAULT 'Standard',
    "description" TEXT NOT NULL DEFAULT '',
    "required_approvals" INTEGER NOT NULL DEFAULT 1,
    "overall_readiness_score" DOUBLE PRECISION,
    "business_readiness_score" DOUBLE PRECISION,
    "technical_readiness_score" DOUBLE PRECISION,
    "quality_readiness_score" DOUBLE PRECISION,
    "operational_readiness_score" DOUBLE PRECISION,
    "deployment_confidence" DOUBLE PRECISION,
    "risk_rating" TEXT NOT NULL DEFAULT 'Unavailable',
    "quality_gate_status" TEXT NOT NULL DEFAULT 'Unavailable',
    "recommendation" TEXT NOT NULL DEFAULT 'Blocked',
    "open_defects" INTEGER,
    "critical_defects" INTEGER,
    "test_completion" DOUBLE PRECISION,
    "automation_execution" DOUBLE PRECISION,
    "regression_status" TEXT NOT NULL DEFAULT 'Unavailable',
    "security_status" TEXT NOT NULL DEFAULT 'Unavailable',
    "performance_status" TEXT NOT NULL DEFAULT 'Unavailable',
    "accessibility_status" TEXT NOT NULL DEFAULT 'Unavailable',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_suites" (
    "release_id" UUID NOT NULL,
    "suite_id" UUID NOT NULL,

    CONSTRAINT "release_suites_pkey" PRIMARY KEY ("release_id","suite_id")
);

-- CreateTable
CREATE TABLE "gate_definitions" (
    "id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "component" TEXT NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "pass_threshold" DOUBLE PRECISION NOT NULL DEFAULT 100,
    "warning_threshold" DOUBLE PRECISION NOT NULL DEFAULT 80,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "applicable" BOOLEAN NOT NULL DEFAULT true,
    "waiver_eligible" BOOLEAN NOT NULL DEFAULT false,
    "provenance" TEXT NOT NULL DEFAULT 'Inferred baseline v1',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "gate_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_evaluations" (
    "id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "source_version" INTEGER NOT NULL,
    "recommendation" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "release_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gate_results" (
    "id" UUID NOT NULL,
    "evaluation_id" UUID NOT NULL,
    "gate_id" UUID NOT NULL,
    "gate_version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "availability" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "reason" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gate_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "releases_code_key" ON "releases"("code");

-- CreateIndex
CREATE INDEX "releases_segment_id_release_date_idx" ON "releases"("segment_id", "release_date");

-- CreateIndex
CREATE INDEX "releases_application_id_idx" ON "releases"("application_id");

-- CreateIndex
CREATE INDEX "releases_owner_id_idx" ON "releases"("owner_id");

-- CreateIndex
CREATE INDEX "releases_qe_owner_id_idx" ON "releases"("qe_owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "releases_id_application_id_key" ON "releases"("id", "application_id");

-- CreateIndex
CREATE INDEX "release_suites_suite_id_idx" ON "release_suites"("suite_id");

-- CreateIndex
CREATE INDEX "gate_definitions_release_id_idx" ON "gate_definitions"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "gate_definitions_release_id_name_key" ON "gate_definitions"("release_id", "name");

-- CreateIndex
CREATE INDEX "release_evaluations_actor_id_idx" ON "release_evaluations"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "release_evaluations_release_id_source_version_key" ON "release_evaluations"("release_id", "source_version");

-- CreateIndex
CREATE INDEX "gate_results_gate_id_idx" ON "gate_results"("gate_id");

-- CreateIndex
CREATE UNIQUE INDEX "gate_results_evaluation_id_gate_id_key" ON "gate_results"("evaluation_id", "gate_id");

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_linked_release_id_application_id_fkey" FOREIGN KEY ("linked_release_id", "application_id") REFERENCES "releases"("id", "application_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_release_id_application_id_fkey" FOREIGN KEY ("release_id", "application_id") REFERENCES "releases"("id", "application_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_gate_id_fkey" FOREIGN KEY ("gate_id") REFERENCES "gate_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environments" ADD CONSTRAINT "environments_current_release_id_fkey" FOREIGN KEY ("current_release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_qe_owner_id_fkey" FOREIGN KEY ("qe_owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_suites" ADD CONSTRAINT "release_suites_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_suites" ADD CONSTRAINT "release_suites_suite_id_fkey" FOREIGN KEY ("suite_id") REFERENCES "test_suites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_definitions" ADD CONSTRAINT "gate_definitions_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_evaluations" ADD CONSTRAINT "release_evaluations_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_evaluations" ADD CONSTRAINT "release_evaluations_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_results" ADD CONSTRAINT "gate_results_evaluation_id_fkey" FOREIGN KEY ("evaluation_id") REFERENCES "release_evaluations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_results" ADD CONSTRAINT "gate_results_gate_id_fkey" FOREIGN KEY ("gate_id") REFERENCES "gate_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Replace only pending-release checks; preserve unrelated resource/governance checks.
ALTER TABLE test_cases DROP CONSTRAINT release_traceability_unavailable;
ALTER TABLE test_suites DROP CONSTRAINT release_links_unavailable;
ALTER TABLE executions DROP CONSTRAINT execution_release_pending;
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname,conrelid::regclass AS tab FROM pg_constraint WHERE contype='c' AND conrelid IN ('evidence'::regclass,'environments'::regclass) AND (pg_get_constraintdef(oid) LIKE '%release_id IS NULL%') LOOP
 EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',c.tab,c.conname);
 END LOOP;
END $$;
ALTER TABLE evidence ADD CHECK(governance_id IS NULL);
ALTER TABLE environments ADD CHECK(type IN ('Prod','Pre-Prod','UAT','QA','SIT','Dev') AND availability_status IN ('Available','Unavailable','Maintenance','Retired') AND health_status IN ('Healthy','Degraded','Unhealthy','Unknown') AND data_refresh_status IN ('Current','Pending','Refreshing','Failed','Unknown') AND capacity BETWEEN 1 AND 100000 AND active_users BETWEEN 0 AND capacity AND version>0 AND monitoring_simulated AND jsonb_typeof(maintenance_windows)='array' AND jsonb_typeof(incident_history)='array');
ALTER TABLE releases ADD CHECK(version>0 AND required_approvals BETWEEN 0 AND 100 AND recommendation IN ('Ready','Ready with Risk','Not Ready','Blocked','Waiver Required'));
ALTER TABLE gate_definitions ADD CHECK(version>0 AND weight>0 AND weight<=100 AND warning_threshold>=0 AND warning_threshold<=pass_threshold AND pass_threshold<=100);
ALTER TABLE gate_results ADD CHECK(status IN ('Pass','Warning','Fail','Waived','Not Applicable') AND availability IN ('Measured','Unavailable','Not Applicable') AND (value IS NULL OR value BETWEEN 0 AND 100));
CREATE FUNCTION immutable_release_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Release evaluation history is immutable'; END $$;
CREATE TRIGGER immutable_evaluations BEFORE UPDATE OR DELETE ON release_evaluations FOR EACH ROW EXECUTE FUNCTION immutable_release_history();
CREATE TRIGGER immutable_gate_results BEFORE UPDATE OR DELETE ON gate_results FOR EACH ROW EXECUTE FUNCTION immutable_release_history();
-- Enforce same-application joins and evidence/release/gate alignment for direct DB writes.
CREATE FUNCTION release_relationship_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a uuid; b uuid; BEGIN
 IF TG_TABLE_NAME='release_suites' THEN
 SELECT application_id INTO a FROM releases WHERE id=NEW.release_id;
 SELECT application_id INTO b FROM test_suites WHERE id=NEW.suite_id;
 IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'Foreign release suite scope'; END IF;
 ELSIF TG_TABLE_NAME='evidence' THEN
 SELECT application_id INTO a FROM executions WHERE id=NEW.execution_id;
 IF NEW.release_id IS NOT NULL THEN
 SELECT application_id INTO b FROM releases WHERE id=NEW.release_id;
 IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'Foreign evidence release scope'; END IF;
 END IF;
 IF NEW.gate_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM gate_definitions WHERE id=NEW.gate_id AND release_id=NEW.release_id) THEN RAISE EXCEPTION 'Evidence gate requires matching release'; END IF;
 ELSIF TG_TABLE_NAME='environments' THEN
 IF NEW.current_release_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM releases r JOIN application_environments m ON m.application_id=r.application_id WHERE r.id=NEW.current_release_id AND r.segment_id=NEW.segment_id AND m.environment_id=NEW.id) THEN RAISE EXCEPTION 'Environment release mapping mismatch'; END IF;
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER release_suite_scope BEFORE INSERT OR UPDATE ON release_suites FOR EACH ROW EXECUTE FUNCTION release_relationship_scope();
CREATE TRIGGER release_evidence_scope BEFORE INSERT OR UPDATE ON evidence FOR EACH ROW EXECUTE FUNCTION release_relationship_scope();
CREATE TRIGGER environment_release_scope BEFORE INSERT OR UPDATE ON environments FOR EACH ROW EXECUTE FUNCTION release_relationship_scope();
