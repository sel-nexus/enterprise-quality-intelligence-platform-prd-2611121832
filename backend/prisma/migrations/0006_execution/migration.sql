-- CreateTable
CREATE TABLE "executions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "suite_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "release_id" UUID,
    "environment_id" UUID,
    "trigger_type" TEXT NOT NULL,
    "browser" TEXT NOT NULL,
    "testing_type" TEXT NOT NULL,
    "business_unit" TEXT NOT NULL,
    "vp" TEXT NOT NULL,
    "squad" TEXT NOT NULL,
    "pipeline_reference" TEXT,
    "build_number" TEXT NOT NULL,
    "commit_id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "build_summary_report" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "scenario" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "start_time" TIMESTAMPTZ(6),
    "end_time" TIMESTAMPTZ(6),
    "duration" INTEGER,
    "failure_reason" TEXT,
    "ai_failure_analysis" TEXT,
    "recommended_remediation" TEXT,
    "rerun_of_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_results" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "test_id" UUID NOT NULL,
    "test_version" INTEGER NOT NULL,
    "test_key" TEXT NOT NULL,
    "test_summary" TEXT NOT NULL,
    "automation_status" TEXT NOT NULL,
    "required_artifacts" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'NOT_EXECUTED',
    "analysis" TEXT NOT NULL DEFAULT 'Not Started',
    "error_description" TEXT,
    "report" TEXT,
    "test_link" TEXT,
    "duration" INTEGER,
    "flaky" BOOLEAN NOT NULL DEFAULT false,
    "defect_id" UUID,
    "analysis_notes" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "execution_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "result_id" UUID,
    "actor_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "requirement" TEXT,
    "reference" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "media_type" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "validated" BOOLEAN NOT NULL DEFAULT true,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "release_id" UUID,
    "gate_id" UUID,
    "governance_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(6),
    "worker_id" TEXT,
    "last_error" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worker_heartbeats" (
    "id" TEXT NOT NULL,
    "seen_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL,

    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_favorites" (
    "execution_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "execution_favorites_pkey" PRIMARY KEY ("execution_id","user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "executions_code_key" ON "executions"("code");

-- CreateIndex
CREATE INDEX "executions_application_id_created_at_idx" ON "executions"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "executions_segment_id_idx" ON "executions"("segment_id");

-- CreateIndex
CREATE INDEX "executions_suite_id_created_at_idx" ON "executions"("suite_id", "created_at");

-- CreateIndex
CREATE INDEX "executions_actor_id_idx" ON "executions"("actor_id");

-- CreateIndex
CREATE INDEX "executions_rerun_of_id_idx" ON "executions"("rerun_of_id");

-- CreateIndex
CREATE INDEX "executions_status_created_at_idx" ON "executions"("status", "created_at");

-- CreateIndex
CREATE INDEX "execution_results_test_id_created_at_idx" ON "execution_results"("test_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "execution_results_execution_id_test_id_key" ON "execution_results"("execution_id", "test_id");

-- CreateIndex
CREATE INDEX "evidence_result_id_idx" ON "evidence"("result_id");

-- CreateIndex
CREATE INDEX "evidence_actor_id_idx" ON "evidence"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_execution_id_reference_key" ON "evidence"("execution_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_execution_id_key" ON "jobs"("execution_id");

-- CreateIndex
CREATE INDEX "jobs_status_available_at_idx" ON "jobs"("status", "available_at");

-- CreateIndex
CREATE INDEX "jobs_actor_id_idx" ON "jobs"("actor_id");

-- CreateIndex
CREATE INDEX "execution_favorites_user_id_idx" ON "execution_favorites"("user_id");

-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_suite_id_fkey" FOREIGN KEY ("suite_id") REFERENCES "test_suites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_rerun_of_id_fkey" FOREIGN KEY ("rerun_of_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_results" ADD CONSTRAINT "execution_results_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_results" ADD CONSTRAINT "execution_results_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "test_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "execution_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_favorites" ADD CONSTRAINT "execution_favorites_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_favorites" ADD CONSTRAINT "execution_favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE executions ADD CHECK (status IN ('Queued','In Progress','Passed','Failed','Blocked')), ADD CHECK (release_id IS NULL AND environment_id IS NULL), ADD CHECK (duration IS NULL OR duration >= 0);
ALTER TABLE execution_results ADD CHECK (status IN ('NOT_EXECUTED','PASSED','FAILED','ERROR')), ADD CHECK (analysis IN ('Not Started','In Progress','Root-caused'));
ALTER TABLE jobs ADD CHECK (status IN ('Queued','Running','Completed','Failed')), ADD CHECK (attempts >= 0 AND max_attempts BETWEEN 1 AND 5);
ALTER TABLE evidence ADD CHECK (size_bytes BETWEEN 1 AND 100000000), ADD CHECK (release_id IS NULL AND gate_id IS NULL AND governance_id IS NULL);
CREATE UNIQUE INDEX applications_execution_scope ON applications(id,segment_id);
CREATE UNIQUE INDEX suites_execution_scope ON test_suites(id,application_id);
CREATE UNIQUE INDEX tests_execution_scope ON test_cases(id,application_id);
CREATE UNIQUE INDEX results_evidence_scope ON execution_results(id,execution_id);
ALTER TABLE executions ADD FOREIGN KEY(application_id,segment_id) REFERENCES applications(id,segment_id) ON DELETE RESTRICT;
ALTER TABLE executions ADD FOREIGN KEY(suite_id,application_id) REFERENCES test_suites(id,application_id) ON DELETE RESTRICT;
ALTER TABLE evidence ADD FOREIGN KEY(result_id,execution_id) REFERENCES execution_results(id,execution_id) ON DELETE RESTRICT;
