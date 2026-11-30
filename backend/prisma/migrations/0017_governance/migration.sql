BEGIN;
-- CreateTable
CREATE TABLE "procedures" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "release_id" UUID,
    "owner_id" UUID NOT NULL,
    "required_applicability" BOOLEAN NOT NULL DEFAULT true,
    "required_evidence" TEXT[],
    "required_approval" BOOLEAN NOT NULL DEFAULT true,
    "applicable_test_types" TEXT[],
    "applicable_release_types" TEXT[],
    "compliance_rule" TEXT NOT NULL,
    "frameworks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'Active',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "procedures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "release_id" UUID,
    "procedure_id" UUID,
    "requester_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "decision_reason" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waivers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "release_id" UUID,
    "procedure_id" UUID,
    "requester_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "decision_reason" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "gate_id" UUID NOT NULL,
    "gate_version" INTEGER NOT NULL,

    CONSTRAINT "waivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_acceptances" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "release_id" UUID,
    "procedure_id" UUID,
    "requester_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "decision_reason" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "risk_rating" TEXT NOT NULL,
    "mitigation" TEXT NOT NULL,

    CONSTRAINT "risk_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_exceptions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "release_id" UUID,
    "procedure_id" UUID,
    "requester_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "decision_reason" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "policy" TEXT NOT NULL,
    "compensating_controls" TEXT NOT NULL,

    CONSTRAINT "policy_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "governance_history" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "governance_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "governance_evidence" (
    "id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "procedure_id" UUID,
    "approval_id" UUID,
    "waiver_id" UUID,
    "risk_acceptance_id" UUID,
    "policy_exception_id" UUID,

    CONSTRAINT "governance_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "procedures_code_key" ON "procedures"("code");

-- CreateIndex
CREATE INDEX "procedures_segment_id_application_id_release_id_idx" ON "procedures"("segment_id", "application_id", "release_id");

-- CreateIndex
CREATE INDEX "procedures_owner_id_idx" ON "procedures"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "approvals_code_key" ON "approvals"("code");

-- CreateIndex
CREATE INDEX "approvals_segment_id_application_id_release_id_idx" ON "approvals"("segment_id", "application_id", "release_id");

-- CreateIndex
CREATE INDEX "approvals_procedure_id_idx" ON "approvals"("procedure_id");

-- CreateIndex
CREATE INDEX "approvals_requester_id_idx" ON "approvals"("requester_id");

-- CreateIndex
CREATE INDEX "approvals_reviewer_id_status_expires_at_idx" ON "approvals"("reviewer_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "waivers_code_key" ON "waivers"("code");

-- CreateIndex
CREATE INDEX "waivers_gate_id_idx" ON "waivers"("gate_id");

-- CreateIndex
CREATE INDEX "waivers_segment_id_application_id_release_id_idx" ON "waivers"("segment_id", "application_id", "release_id");

-- CreateIndex
CREATE INDEX "waivers_procedure_id_idx" ON "waivers"("procedure_id");

-- CreateIndex
CREATE INDEX "waivers_requester_id_idx" ON "waivers"("requester_id");

-- CreateIndex
CREATE INDEX "waivers_reviewer_id_status_expires_at_idx" ON "waivers"("reviewer_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "risk_acceptances_code_key" ON "risk_acceptances"("code");

-- CreateIndex
CREATE INDEX "risk_acceptances_segment_id_application_id_release_id_idx" ON "risk_acceptances"("segment_id", "application_id", "release_id");

-- CreateIndex
CREATE INDEX "risk_acceptances_procedure_id_idx" ON "risk_acceptances"("procedure_id");

-- CreateIndex
CREATE INDEX "risk_acceptances_requester_id_idx" ON "risk_acceptances"("requester_id");

-- CreateIndex
CREATE INDEX "risk_acceptances_reviewer_id_status_expires_at_idx" ON "risk_acceptances"("reviewer_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "policy_exceptions_code_key" ON "policy_exceptions"("code");

-- CreateIndex
CREATE INDEX "policy_exceptions_segment_id_application_id_release_id_idx" ON "policy_exceptions"("segment_id", "application_id", "release_id");

-- CreateIndex
CREATE INDEX "policy_exceptions_procedure_id_idx" ON "policy_exceptions"("procedure_id");

-- CreateIndex
CREATE INDEX "policy_exceptions_requester_id_idx" ON "policy_exceptions"("requester_id");

-- CreateIndex
CREATE INDEX "policy_exceptions_reviewer_id_status_expires_at_idx" ON "policy_exceptions"("reviewer_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "governance_history_actor_id_idx" ON "governance_history"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "governance_history_kind_entity_id_version_key" ON "governance_history"("kind", "entity_id", "version");

-- CreateIndex
CREATE INDEX "governance_evidence_evidence_id_idx" ON "governance_evidence"("evidence_id");

-- CreateIndex
CREATE INDEX "governance_evidence_procedure_id_idx" ON "governance_evidence"("procedure_id");

-- CreateIndex
CREATE INDEX "governance_evidence_approval_id_idx" ON "governance_evidence"("approval_id");

-- CreateIndex
CREATE INDEX "governance_evidence_waiver_id_idx" ON "governance_evidence"("waiver_id");

-- CreateIndex
CREATE INDEX "governance_evidence_risk_acceptance_id_idx" ON "governance_evidence"("risk_acceptance_id");

-- CreateIndex
CREATE INDEX "governance_evidence_policy_exception_id_idx" ON "governance_evidence"("policy_exception_id");

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_gate_id_fkey" FOREIGN KEY ("gate_id") REFERENCES "gate_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_acceptances" ADD CONSTRAINT "risk_acceptances_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_acceptances" ADD CONSTRAINT "risk_acceptances_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_acceptances" ADD CONSTRAINT "risk_acceptances_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_acceptances" ADD CONSTRAINT "risk_acceptances_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_acceptances" ADD CONSTRAINT "risk_acceptances_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_acceptances" ADD CONSTRAINT "risk_acceptances_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_exceptions" ADD CONSTRAINT "policy_exceptions_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_history" ADD CONSTRAINT "governance_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_evidence" ADD CONSTRAINT "governance_evidence_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "evidence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_evidence" ADD CONSTRAINT "governance_evidence_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_evidence" ADD CONSTRAINT "governance_evidence_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "approvals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_evidence" ADD CONSTRAINT "governance_evidence_waiver_id_fkey" FOREIGN KEY ("waiver_id") REFERENCES "waivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_evidence" ADD CONSTRAINT "governance_evidence_risk_acceptance_id_fkey" FOREIGN KEY ("risk_acceptance_id") REFERENCES "risk_acceptances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_evidence" ADD CONSTRAINT "governance_evidence_policy_exception_id_fkey" FOREIGN KEY ("policy_exception_id") REFERENCES "policy_exceptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE procedures ADD CHECK(status IN ('Active','Retired')), ADD CHECK(version>0);
ALTER TABLE governance_evidence ADD CHECK(num_nonnulls(procedure_id,approval_id,waiver_id,risk_acceptance_id,policy_exception_id)=1);
CREATE UNIQUE INDEX governance_evidence_unique ON governance_evidence(evidence_id,COALESCE(procedure_id,approval_id,waiver_id,risk_acceptance_id,policy_exception_id));
CREATE TRIGGER immutable_governance_history BEFORE UPDATE OR DELETE ON governance_history FOR EACH ROW EXECUTE FUNCTION immutable_release_history();
CREATE TRIGGER immutable_governance_evidence BEFORE UPDATE OR DELETE ON governance_evidence FOR EACH ROW EXECUTE FUNCTION immutable_release_history();
CREATE FUNCTION governance_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; p record; a record;
BEGIN
 IF TG_TABLE_NAME='governance_evidence' THEN
  SELECT * INTO r FROM (
   SELECT id,segment_id,application_id,release_id FROM procedures UNION ALL
   SELECT id,segment_id,application_id,release_id FROM approvals UNION ALL
   SELECT id,segment_id,application_id,release_id FROM waivers UNION ALL
   SELECT id,segment_id,application_id,release_id FROM risk_acceptances UNION ALL
   SELECT id,segment_id,application_id,release_id FROM policy_exceptions
  ) x WHERE id=COALESCE(NEW.procedure_id,NEW.approval_id,NEW.waiver_id,NEW.risk_acceptance_id,NEW.policy_exception_id);
  SELECT ex.segment_id,ex.application_id,ex.release_id,e.validated INTO a FROM evidence e JOIN executions ex ON ex.id=e.execution_id WHERE e.id=NEW.evidence_id;
  IF NOT a.validated OR a.segment_id<>r.segment_id OR (r.application_id IS NOT NULL AND a.application_id<>r.application_id) OR (r.release_id IS NOT NULL AND a.release_id IS DISTINCT FROM r.release_id) THEN RAISE EXCEPTION 'Evidence scope or validation mismatch' USING ERRCODE='23503'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.segment_id,NEW.application_id,NEW.release_id) IS DISTINCT FROM (OLD.segment_id,OLD.application_id,OLD.release_id) THEN RAISE EXCEPTION 'Governance scope retained' USING ERRCODE='23503'; END IF;
 IF NEW.application_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM applications WHERE id=NEW.application_id AND segment_id=NEW.segment_id) THEN RAISE EXCEPTION 'Application scope mismatch' USING ERRCODE='23503'; END IF;
 IF NEW.release_id IS NOT NULL AND (NEW.application_id IS NULL OR NOT EXISTS(SELECT 1 FROM releases WHERE id=NEW.release_id AND application_id=NEW.application_id AND segment_id=NEW.segment_id)) THEN RAISE EXCEPTION 'Release scope mismatch' USING ERRCODE='23503'; END IF;
 IF TG_TABLE_NAME<>'procedures' THEN
  IF NEW.procedure_id IS NOT NULL THEN
   SELECT * INTO p FROM procedures WHERE id=NEW.procedure_id;
   IF p.segment_id<>NEW.segment_id OR (p.application_id IS NOT NULL AND p.application_id IS DISTINCT FROM NEW.application_id) OR (p.release_id IS NOT NULL AND p.release_id IS DISTINCT FROM NEW.release_id) THEN RAISE EXCEPTION 'Procedure scope mismatch' USING ERRCODE='23503'; END IF;
  END IF;
  IF TG_TABLE_NAME='waivers' THEN
   IF NOT EXISTS(SELECT 1 FROM gate_definitions WHERE id=NEW.gate_id AND release_id=NEW.release_id AND version=NEW.gate_version AND waiver_eligible) THEN RAISE EXCEPTION 'Waiver gate mismatch' USING ERRCODE='23503'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['procedures','approvals','waivers','risk_acceptances','policy_exceptions'] LOOP
 EXECUTE format('CREATE TRIGGER governance_lock BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION lock_testdata_graph()',tab);
 EXECUTE format('CREATE TRIGGER governance_scope BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION governance_integrity()',tab);
 IF tab<>'procedures' THEN
 EXECUTE format('ALTER TABLE %I ADD CHECK(status IN (''Pending'',''Approved'',''Rejected'',''Withdrawn'')), ADD CHECK(requester_id<>reviewer_id), ADD CHECK(version>0), ADD CHECK(length(trim(justification))>0), ADD CHECK((status IN (''Approved'',''Rejected'')) = (decided_at IS NOT NULL AND decision_reason IS NOT NULL))',tab);
 END IF;
 END LOOP;
END $$;
CREATE TRIGGER governance_evidence_scope BEFORE INSERT ON governance_evidence FOR EACH ROW EXECUTE FUNCTION governance_integrity();
ALTER TABLE gate_results DROP CONSTRAINT governance_waiver_pending;
CREATE FUNCTION check_approved_waiver() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status='Waived' AND NOT EXISTS(SELECT 1 FROM waivers w JOIN gate_definitions g ON g.id=w.gate_id WHERE w.id=(NEW.evidence->'waiver'->>'id')::uuid AND w.gate_id=NEW.gate_id AND w.release_id=NEW.release_id AND w.gate_version=NEW.gate_version AND w.status='Approved' AND w.expires_at>now() AND length(trim(w.justification))>0 AND length(trim(w.decision_reason))>0 AND g.waiver_eligible) THEN
 RAISE EXCEPTION 'Approved unexpired scoped waiver required' USING ERRCODE='23503'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gate_approved_waiver BEFORE INSERT ON gate_results FOR EACH ROW EXECUTE FUNCTION check_approved_waiver();
COMMIT;
