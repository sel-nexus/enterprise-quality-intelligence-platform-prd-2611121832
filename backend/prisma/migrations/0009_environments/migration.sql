-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "environment_id" UUID;

-- CreateTable
CREATE TABLE "environments" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "availability_status" TEXT NOT NULL,
    "health_status" TEXT NOT NULL,
    "current_release_id" UUID,
    "active_users" INTEGER NOT NULL DEFAULT 0,
    "maintenance_windows" JSONB NOT NULL DEFAULT '[]',
    "last_refresh_date" TIMESTAMPTZ(6),
    "data_refresh_status" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "monitoring_link" TEXT,
    "monitoring_simulated" BOOLEAN NOT NULL DEFAULT true,
    "incident_history" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "environments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_environments" (
    "application_id" UUID NOT NULL,
    "environment_id" UUID NOT NULL,

    CONSTRAINT "application_environments_pkey" PRIMARY KEY ("application_id","environment_id")
);

-- CreateTable
CREATE TABLE "environment_dependencies" (
    "environment_id" UUID NOT NULL,
    "dependency_id" UUID NOT NULL,

    CONSTRAINT "environment_dependencies_pkey" PRIMARY KEY ("environment_id","dependency_id")
);

-- CreateTable
CREATE TABLE "reservations" (
    "id" UUID NOT NULL,
    "environment_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "users" INTEGER NOT NULL,
    "start_time" TIMESTAMPTZ(6) NOT NULL,
    "end_time" TIMESTAMPTZ(6) NOT NULL,
    "purpose" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Reserved',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "environment_readiness" (
    "id" UUID NOT NULL,
    "environment_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "environment_version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "findings" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "environment_readiness_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "environments_code_key" ON "environments"("code");

-- CreateIndex
CREATE INDEX "environments_segment_id_health_status_idx" ON "environments"("segment_id", "health_status");

-- CreateIndex
CREATE INDEX "environments_owner_id_idx" ON "environments"("owner_id");

-- CreateIndex
CREATE INDEX "environments_updated_at_idx" ON "environments"("updated_at");

-- CreateIndex
CREATE INDEX "application_environments_environment_id_idx" ON "application_environments"("environment_id");

-- CreateIndex
CREATE INDEX "environment_dependencies_dependency_id_idx" ON "environment_dependencies"("dependency_id");

-- CreateIndex
CREATE INDEX "reservations_environment_id_status_start_time_end_time_idx" ON "reservations"("environment_id", "status", "start_time", "end_time");

-- CreateIndex
CREATE INDEX "reservations_application_id_idx" ON "reservations"("application_id");

-- CreateIndex
CREATE INDEX "reservations_owner_id_idx" ON "reservations"("owner_id");

-- CreateIndex
CREATE INDEX "environment_readiness_environment_id_created_at_idx" ON "environment_readiness"("environment_id", "created_at");

-- CreateIndex
CREATE INDEX "environment_readiness_actor_id_idx" ON "environment_readiness"("actor_id");

-- CreateIndex
CREATE INDEX "executions_environment_id_idx" ON "executions"("environment_id");

-- CreateIndex
CREATE INDEX "schedules_environment_id_idx" ON "schedules"("environment_id");

-- Preserve legacy UUID metadata separately; no unverified legacy UUID becomes a resource FK.
ALTER TABLE executions ADD COLUMN legacy_environment_id uuid;
UPDATE executions SET legacy_environment_id=environment_id,environment_id=NULL WHERE environment_id IS NOT NULL;
-- AddForeignKey
ALTER TABLE "executions" ADD CONSTRAINT "executions_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environments" ADD CONSTRAINT "environments_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environments" ADD CONSTRAINT "environments_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_environments" ADD CONSTRAINT "application_environments_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_environments" ADD CONSTRAINT "application_environments_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environment_dependencies" ADD CONSTRAINT "environment_dependencies_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environment_dependencies" ADD CONSTRAINT "environment_dependencies_dependency_id_fkey" FOREIGN KEY ("dependency_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environment_readiness" ADD CONSTRAINT "environment_readiness_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environment_readiness" ADD CONSTRAINT "environment_readiness_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE environments ADD CONSTRAINT environment_values CHECK (
 type IN ('Prod','Pre-Prod','UAT','QA','SIT','Dev') AND
 availability_status IN ('Available','Unavailable','Maintenance','Retired') AND
 health_status IN ('Healthy','Degraded','Unhealthy','Unknown') AND
 data_refresh_status IN ('Current','Pending','Refreshing','Failed','Unknown') AND
 capacity BETWEEN 1 AND 100000 AND active_users BETWEEN 0 AND capacity AND version>0 AND
 current_release_id IS NULL AND monitoring_simulated AND jsonb_typeof(maintenance_windows)='array' AND jsonb_typeof(incident_history)='array');
ALTER TABLE reservations ADD CONSTRAINT reservation_values CHECK(start_time<end_time AND users BETWEEN 1 AND 100000 AND version>0 AND status IN ('Reserved','Cancelled'));
ALTER TABLE environment_dependencies ADD CONSTRAINT environment_no_self CHECK(environment_id<>dependency_id);
ALTER TABLE environment_readiness ADD CONSTRAINT readiness_values CHECK(status IN ('Ready','NotReady') AND environment_version>0);
ALTER TABLE reservations ADD CONSTRAINT reservation_mapping FOREIGN KEY(application_id,environment_id) REFERENCES application_environments(application_id,environment_id) ON DELETE RESTRICT;
ALTER TABLE executions ADD CONSTRAINT execution_environment_mapping FOREIGN KEY(application_id,environment_id) REFERENCES application_environments(application_id,environment_id) ON DELETE RESTRICT;
ALTER TABLE schedules ADD CONSTRAINT schedule_environment_mapping FOREIGN KEY(application_id,environment_id) REFERENCES application_environments(application_id,environment_id) ON DELETE RESTRICT;
-- Existing descriptive schedule.environment remains untouched. No guessing from names.
