BEGIN;
-- CreateTable
CREATE TABLE "integrations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "system_type" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "owner_id" UUID NOT NULL,
    "connection_status" TEXT NOT NULL DEFAULT 'Ready',
    "last_sync" TIMESTAMPTZ(6),
    "sync_frequency" TEXT NOT NULL DEFAULT 'OnDemand',
    "next_sync" TIMESTAMPTZ(6),
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "authentication_method" TEXT NOT NULL DEFAULT 'Simulated OAuth2',
    "data_objects" TEXT[],
    "retry_limit" INTEGER NOT NULL DEFAULT 2,
    "retry_delay_ms" INTEGER NOT NULL DEFAULT 1000,
    "simulation_scenario" TEXT NOT NULL DEFAULT 'success',
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_jobs" (
    "id" UUID NOT NULL,
    "integration_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "source_version" INTEGER NOT NULL,
    "scenario" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL,
    "retry_delay_ms" INTEGER NOT NULL,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(6),
    "worker_id" TEXT,
    "last_error" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_records" (
    "id" UUID NOT NULL,
    "integration_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "output" JSONB NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_capacity_snapshots" (
    "id" UUID NOT NULL,
    "sync_record_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "skill" TEXT NOT NULL,
    "available_fte" DECIMAL(8,2) NOT NULL,
    "committed_fte" DECIMAL(8,2) NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Staged',
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_capacity_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "channels" TEXT[] DEFAULT ARRAY['InApp']::TEXT[],
    "triggers" TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "notification_events" (
    "id" UUID NOT NULL,
    "source_key" TEXT NOT NULL,
    "audit_id" UUID,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "resource" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "resource" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "delivery_status" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "read_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integrations_name_key" ON "integrations"("name");

-- CreateIndex
CREATE INDEX "integrations_segment_id_application_id_idx" ON "integrations"("segment_id", "application_id");

-- CreateIndex
CREATE INDEX "integrations_owner_id_idx" ON "integrations"("owner_id");

-- CreateIndex
CREATE INDEX "integrations_connection_status_next_sync_idx" ON "integrations"("connection_status", "next_sync");

-- CreateIndex
CREATE INDEX "integration_jobs_integration_id_idx" ON "integration_jobs"("integration_id");

-- CreateIndex
CREATE INDEX "integration_jobs_actor_id_idx" ON "integration_jobs"("actor_id");

-- CreateIndex
CREATE INDEX "integration_jobs_status_available_at_idx" ON "integration_jobs"("status", "available_at");

-- CreateIndex
CREATE INDEX "sync_records_integration_id_created_at_idx" ON "sync_records"("integration_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sync_records_job_id_attempt_key" ON "sync_records"("job_id", "attempt");

-- CreateIndex
CREATE INDEX "integration_capacity_snapshots_segment_id_source_idx" ON "integration_capacity_snapshots"("segment_id", "source");

-- CreateIndex
CREATE UNIQUE INDEX "integration_capacity_snapshots_sync_record_id_skill_key" ON "integration_capacity_snapshots"("sync_record_id", "skill");

-- CreateIndex
CREATE UNIQUE INDEX "notification_events_source_key_key" ON "notification_events"("source_key");

-- CreateIndex
CREATE INDEX "notification_events_audit_id_idx" ON "notification_events"("audit_id");

-- CreateIndex
CREATE INDEX "notification_events_segment_id_application_id_idx" ON "notification_events"("segment_id", "application_id");

-- CreateIndex
CREATE INDEX "notification_events_processed_at_created_at_idx" ON "notification_events"("processed_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_event_id_idx" ON "notifications"("event_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_segment_id_application_id_idx" ON "notifications"("segment_id", "application_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_event_id_channel_key" ON "notifications"("user_id", "event_id", "channel");

-- AddForeignKey
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_jobs" ADD CONSTRAINT "integration_jobs_integration_id_fkey" FOREIGN KEY ("integration_id") REFERENCES "integrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_jobs" ADD CONSTRAINT "integration_jobs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_records" ADD CONSTRAINT "sync_records_integration_id_fkey" FOREIGN KEY ("integration_id") REFERENCES "integrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_records" ADD CONSTRAINT "sync_records_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "integration_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_capacity_snapshots" ADD CONSTRAINT "integration_capacity_snapshots_sync_record_id_fkey" FOREIGN KEY ("sync_record_id") REFERENCES "sync_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_capacity_snapshots" ADD CONSTRAINT "integration_capacity_snapshots_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_events" ADD CONSTRAINT "notification_events_audit_id_fkey" FOREIGN KEY ("audit_id") REFERENCES "audit_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_events" ADD CONSTRAINT "notification_events_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_events" ADD CONSTRAINT "notification_events_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "notification_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE integrations ADD CHECK(simulated), ADD CHECK(version>0 AND error_count>=0 AND retry_limit BETWEEN 0 AND 4 AND retry_delay_ms BETWEEN 1 AND 60000), ADD CHECK(connection_status IN ('Ready','Disabled','Queued','Running','Failed')), ADD CHECK(sync_frequency IN ('OnDemand','Hourly','Daily','Weekly')), ADD CHECK(authentication_method IN ('Simulated OAuth2','Simulated SAML','Simulated API Token','None')), ADD CHECK(simulation_scenario IN ('success','transient','failure'));
ALTER TABLE integration_jobs ADD CHECK(status IN ('Queued','Running','Succeeded','Failed')), ADD CHECK(attempts BETWEEN 0 AND max_attempts AND max_attempts BETWEEN 1 AND 5 AND retry_delay_ms BETWEEN 1 AND 60000);
CREATE UNIQUE INDEX integration_one_active_job ON integration_jobs(integration_id) WHERE status IN ('Queued','Running');
ALTER TABLE sync_records ADD CHECK(simulated AND attempt>0), ADD CHECK(status IN ('Succeeded','RetryQueued','Failed'));
ALTER TABLE integration_capacity_snapshots ADD CHECK(simulated AND status='Staged'), ADD CHECK(source IN ('Workday','Fieldglass')), ADD CHECK(available_fte>=0 AND committed_fte>=0 AND committed_fte<=available_fte AND period_end>period_start);
ALTER TABLE notification_preferences ADD CHECK(version>0), ADD CHECK(channels <@ ARRAY['InApp','Email','Microsoft Teams','Slack']::text[]);
ALTER TABLE notifications ADD CHECK(simulated AND version>0), ADD CHECK(channel IN ('InApp','Email','Microsoft Teams','Slack')), ADD CHECK(delivery_status IN ('Available','SimulatedDelivered'));
-- Manual rollback on an unused installation: drop notifications, notification_events,
-- notification_preferences, integration_capacity_snapshots, sync_records,
-- integration_jobs and integrations in that order; preserve schedule_notifications.

COMMIT;
