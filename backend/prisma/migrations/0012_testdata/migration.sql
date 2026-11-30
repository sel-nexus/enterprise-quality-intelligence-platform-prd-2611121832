-- AlterTable
ALTER TABLE "executions" ADD COLUMN     "dataset_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "dataset_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- CreateTable
CREATE TABLE "datasets" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "environment_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "data_type" TEXT NOT NULL,
    "source_system" TEXT NOT NULL,
    "sensitivity" TEXT NOT NULL,
    "masking_status" TEXT NOT NULL DEFAULT 'Unmasked',
    "synthetic" BOOLEAN NOT NULL,
    "refresh_date" TIMESTAMPTZ(6),
    "expiration_date" TIMESTAMPTZ(6) NOT NULL,
    "provisioning_status" TEXT NOT NULL DEFAULT 'Draft',
    "outcome_digest" TEXT,
    "record_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "datasets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dataset_suites" (
    "dataset_id" UUID NOT NULL,
    "suite_id" UUID NOT NULL,

    CONSTRAINT "dataset_suites_pkey" PRIMARY KEY ("dataset_id","suite_id")
);

-- CreateTable
CREATE TABLE "data_requests" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "environment_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "dataset_id" UUID,
    "data_type" TEXT NOT NULL,
    "source_system" TEXT NOT NULL,
    "sensitivity" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL,
    "expiration_date" TIMESTAMPTZ(6) NOT NULL,
    "suite_ids" UUID[],
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "data_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_operations" (
    "id" UUID NOT NULL,
    "dataset_id" UUID,
    "request_id" UUID,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "source_version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_usage_history" (
    "id" UUID NOT NULL,
    "dataset_id" UUID NOT NULL,
    "execution_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "dataset_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_usage_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "datasets_code_key" ON "datasets"("code");

-- CreateIndex
CREATE INDEX "datasets_application_id_environment_id_idx" ON "datasets"("application_id", "environment_id");

-- CreateIndex
CREATE INDEX "datasets_segment_id_idx" ON "datasets"("segment_id");

-- CreateIndex
CREATE INDEX "datasets_owner_id_idx" ON "datasets"("owner_id");

-- CreateIndex
CREATE INDEX "datasets_expiration_date_idx" ON "datasets"("expiration_date");

-- CreateIndex
CREATE INDEX "dataset_suites_suite_id_idx" ON "dataset_suites"("suite_id");

-- CreateIndex
CREATE UNIQUE INDEX "data_requests_code_key" ON "data_requests"("code");

-- CreateIndex
CREATE INDEX "data_requests_application_id_idx" ON "data_requests"("application_id");

-- CreateIndex
CREATE INDEX "data_requests_segment_id_idx" ON "data_requests"("segment_id");

-- CreateIndex
CREATE INDEX "data_requests_environment_id_idx" ON "data_requests"("environment_id");

-- CreateIndex
CREATE INDEX "data_requests_requester_id_idx" ON "data_requests"("requester_id");

-- CreateIndex
CREATE INDEX "data_requests_dataset_id_idx" ON "data_requests"("dataset_id");

-- CreateIndex
CREATE INDEX "data_operations_dataset_id_created_at_idx" ON "data_operations"("dataset_id", "created_at");

-- CreateIndex
CREATE INDEX "data_operations_request_id_idx" ON "data_operations"("request_id");

-- CreateIndex
CREATE INDEX "data_operations_actor_id_idx" ON "data_operations"("actor_id");

-- CreateIndex
CREATE INDEX "data_usage_history_execution_id_idx" ON "data_usage_history"("execution_id");

-- CreateIndex
CREATE INDEX "data_usage_history_actor_id_idx" ON "data_usage_history"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "data_usage_history_dataset_id_execution_id_key" ON "data_usage_history"("dataset_id", "execution_id");

-- AddForeignKey
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dataset_suites" ADD CONSTRAINT "dataset_suites_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dataset_suites" ADD CONSTRAINT "dataset_suites_suite_id_fkey" FOREIGN KEY ("suite_id") REFERENCES "test_suites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_operations" ADD CONSTRAINT "data_operations_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_operations" ADD CONSTRAINT "data_operations_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "data_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_operations" ADD CONSTRAINT "data_operations_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_usage_history" ADD CONSTRAINT "data_usage_history_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_usage_history" ADD CONSTRAINT "data_usage_history_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_usage_history" ADD CONSTRAINT "data_usage_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reject impossible metadata even through direct database writes.
ALTER TABLE datasets ADD CONSTRAINT dataset_values CHECK (version>0 AND record_count>=0 AND sensitivity IN ('Public','Internal','PII','PHI','Restricted') AND masking_status IN ('Unmasked','Masked') AND provisioning_status IN ('Draft','Available','Retired') AND (refresh_date IS NULL OR refresh_date < expiration_date) AND (provisioning_status <> 'Available' OR (synthetic AND refresh_date IS NOT NULL AND outcome_digest IS NOT NULL)));
ALTER TABLE datasets ADD CONSTRAINT dataset_environment_mapping FOREIGN KEY (application_id,environment_id) REFERENCES application_environments(application_id,environment_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE data_requests ADD CONSTRAINT request_environment_mapping FOREIGN KEY (application_id,environment_id) REFERENCES application_environments(application_id,environment_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE data_requests ADD CONSTRAINT request_values CHECK (version>0 AND sensitivity IN ('Public','Internal','PII','PHI','Restricted') AND status IN ('Pending','Fulfilled','Rejected','Cancelled') AND (status <> 'Fulfilled' OR dataset_id IS NOT NULL));
ALTER TABLE data_operations ADD CONSTRAINT operation_values CHECK (source_version>0 AND (dataset_id IS NOT NULL OR request_id IS NOT NULL));
CREATE FUNCTION validate_dataset_mapping() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='datasets' OR TG_TABLE_NAME='data_requests' THEN
  IF NOT EXISTS(SELECT 1 FROM applications WHERE id=NEW.application_id AND segment_id=NEW.segment_id) OR NOT EXISTS(SELECT 1 FROM environments WHERE id=NEW.environment_id AND segment_id=NEW.segment_id) THEN RAISE EXCEPTION 'Data scope mismatch' USING ERRCODE='23514'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM datasets d JOIN test_suites s ON s.id=NEW.suite_id WHERE d.id=NEW.dataset_id AND d.application_id=s.application_id) THEN RAISE EXCEPTION 'Dataset suite scope mismatch' USING ERRCODE='23514'; END IF;
 END IF; RETURN NEW; END $$;
CREATE TRIGGER dataset_mapping BEFORE INSERT OR UPDATE ON datasets FOR EACH ROW EXECUTE FUNCTION validate_dataset_mapping();
CREATE TRIGGER request_mapping BEFORE INSERT OR UPDATE ON data_requests FOR EACH ROW EXECUTE FUNCTION validate_dataset_mapping();
CREATE TRIGGER dataset_suite_mapping BEFORE INSERT OR UPDATE ON dataset_suites FOR EACH ROW EXECUTE FUNCTION validate_dataset_mapping();
CREATE FUNCTION immutable_data_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Data history is append only' USING ERRCODE='23514'; END $$;
CREATE TRIGGER immutable_operations BEFORE UPDATE OR DELETE ON data_operations FOR EACH ROW EXECUTE FUNCTION immutable_data_history();
CREATE TRIGGER immutable_usage BEFORE UPDATE OR DELETE ON data_usage_history FOR EACH ROW EXECUTE FUNCTION immutable_data_history();
