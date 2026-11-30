BEGIN;
-- CreateEnum
CREATE TYPE "TestAssetType" AS ENUM ('ManualTestCase', 'AutomatedTestCase', 'RegressionSuite', 'SmokeSuite', 'SanitySuite', 'ApiTest', 'PerformanceTest', 'SecurityTest', 'AccessibilityTest', 'EndToEndTest', 'ComponentTest', 'SyntheticMonitoringTest', 'AiGeneratedTest');

-- CreateEnum
CREATE TYPE "AutomationStatus" AS ENUM ('Automated', 'Manual', 'NotRequired', 'NotFeasible');

-- CreateEnum
CREATE TYPE "TestStatus" AS ENUM ('Draft', 'Active', 'Retired');

-- CreateEnum
CREATE TYPE "TestApproval" AS ENUM ('Pending', 'Approved');

-- CreateTable
CREATE TABLE "test_cases" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "TestAssetType" NOT NULL,
    "testing_type" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "approval_reason" TEXT,
    "priority" "Criticality" NOT NULL,
    "status" "TestStatus" NOT NULL DEFAULT 'Draft',
    "automation_status" "AutomationStatus" NOT NULL,
    "framework" TEXT NOT NULL,
    "coverage_area" TEXT NOT NULL,
    "portfolio" TEXT NOT NULL,
    "project" TEXT NOT NULL,
    "tags" TEXT[],
    "evidence_requirements" TEXT[],
    "linked_requirement_id" UUID,
    "linked_story_id" UUID,
    "linked_release_id" UUID,
    "approval_status" "TestApproval" NOT NULL DEFAULT 'Pending',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "test_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_versions" (
    "id" UUID NOT NULL,
    "test_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "action" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_suites" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "TestAssetType" NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "execution_frequency" TEXT NOT NULL,
    "environment_requirements" TEXT[],
    "test_data_requirements" TEXT[],
    "linked_release_ids" UUID[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "test_suites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suite_memberships" (
    "suite_id" UUID NOT NULL,
    "test_id" UUID NOT NULL,

    CONSTRAINT "suite_memberships_pkey" PRIMARY KEY ("suite_id","test_id")
);

-- CreateTable
CREATE TABLE "application_suites" (
    "application_id" UUID NOT NULL,
    "suite_id" UUID NOT NULL,

    CONSTRAINT "application_suites_pkey" PRIMARY KEY ("application_id","suite_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "test_cases_code_key" ON "test_cases"("code");

-- CreateIndex
CREATE INDEX "test_cases_application_id_idx" ON "test_cases"("application_id");

-- CreateIndex
CREATE INDEX "test_cases_owner_id_idx" ON "test_cases"("owner_id");

-- CreateIndex
CREATE INDEX "test_cases_created_by_id_idx" ON "test_cases"("created_by_id");

-- CreateIndex
CREATE INDEX "test_cases_approved_by_id_idx" ON "test_cases"("approved_by_id");

-- CreateIndex
CREATE INDEX "test_cases_status_updated_at_idx" ON "test_cases"("status", "updated_at");

-- CreateIndex
CREATE INDEX "test_versions_actor_id_idx" ON "test_versions"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "test_versions_test_id_version_key" ON "test_versions"("test_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "test_suites_code_key" ON "test_suites"("code");

-- CreateIndex
CREATE INDEX "test_suites_application_id_idx" ON "test_suites"("application_id");

-- CreateIndex
CREATE INDEX "test_suites_owner_id_idx" ON "test_suites"("owner_id");

-- CreateIndex
CREATE INDEX "suite_memberships_test_id_idx" ON "suite_memberships"("test_id");

-- CreateIndex
CREATE INDEX "application_suites_suite_id_idx" ON "application_suites"("suite_id");

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_versions" ADD CONSTRAINT "test_versions_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "test_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_suites" ADD CONSTRAINT "test_suites_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_suites" ADD CONSTRAINT "test_suites_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suite_memberships" ADD CONSTRAINT "suite_memberships_suite_id_fkey" FOREIGN KEY ("suite_id") REFERENCES "test_suites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suite_memberships" ADD CONSTRAINT "suite_memberships_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "test_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_suites" ADD CONSTRAINT "application_suites_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_suites" ADD CONSTRAINT "application_suites_suite_id_fkey" FOREIGN KEY ("suite_id") REFERENCES "test_suites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE test_cases ADD CONSTRAINT traceability_unavailable CHECK (linked_requirement_id IS NULL AND linked_story_id IS NULL AND linked_release_id IS NULL);

ALTER TABLE test_suites ADD CONSTRAINT release_links_unavailable CHECK (cardinality(linked_release_ids) = 0);
ALTER TABLE test_cases ADD CONSTRAINT repository_test_version_positive CHECK (version > 0);
ALTER TABLE test_suites ADD CONSTRAINT repository_suite_version_positive CHECK (version > 0);
ALTER TABLE test_versions ADD CONSTRAINT repository_history_version_positive CHECK (version > 0);
ALTER TABLE test_versions ADD CONSTRAINT repository_history_actor_fkey FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE test_cases ADD CONSTRAINT repository_no_self_approval CHECK (approved_by_id IS NULL OR (approved_by_id <> owner_id AND approved_by_id <> created_by_id));
CREATE FUNCTION reject_test_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Test history is append-only';
END;
$$;
CREATE TRIGGER test_history_immutable BEFORE UPDATE OR DELETE ON test_versions FOR EACH ROW EXECUTE FUNCTION reject_test_history_mutation();
COMMIT;
