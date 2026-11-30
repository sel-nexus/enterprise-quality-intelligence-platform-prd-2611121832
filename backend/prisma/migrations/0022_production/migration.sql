BEGIN;
-- CreateTable
CREATE TABLE "deployments" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "deployed_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL,
    "production_health" TEXT NOT NULL DEFAULT 'Unknown',
    "change_failure" BOOLEAN NOT NULL DEFAULT false,
    "rollback" BOOLEAN NOT NULL DEFAULT false,
    "rollback_at" TIMESTAMPTZ(6),
    "customer_impact" TEXT NOT NULL DEFAULT '',
    "error_rate" DOUBLE PRECISION,
    "availability" DOUBLE PRECISION,
    "performance_degradation" DOUBLE PRECISION,
    "synthetic_monitoring_results" JSONB NOT NULL DEFAULT '[]',
    "observability_alerts" JSONB NOT NULL DEFAULT '[]',
    "validation_status" TEXT NOT NULL DEFAULT 'Pending',
    "monitoring_simulated" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "deployments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_deployment_events" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "deployment_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "severity" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "detected_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),
    "customer_impact" TEXT NOT NULL DEFAULT '',
    "validation_status" TEXT NOT NULL DEFAULT 'Pending',
    "test_id" UUID,
    "execution_id" UUID,
    "incident_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "post_deployment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lessons" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "deployment_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "event_id" UUID,
    "summary" TEXT NOT NULL,
    "root_cause" TEXT NOT NULL,
    "corrective_action" TEXT NOT NULL,
    "learned_at" TIMESTAMPTZ(6) NOT NULL,
    "feedback_test_id" UUID,
    "feedback_key" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "deployments_code_key" ON "deployments"("code");

-- CreateIndex
CREATE INDEX "deployments_application_id_deployed_at_idx" ON "deployments"("application_id", "deployed_at");

-- CreateIndex
CREATE INDEX "deployments_release_id_idx" ON "deployments"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "deployments_id_application_id_release_id_key" ON "deployments"("id", "application_id", "release_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_deployment_events_code_key" ON "post_deployment_events"("code");

-- CreateIndex
CREATE INDEX "post_deployment_events_deployment_id_occurred_at_idx" ON "post_deployment_events"("deployment_id", "occurred_at");

-- CreateIndex
CREATE INDEX "post_deployment_events_test_id_idx" ON "post_deployment_events"("test_id");

-- CreateIndex
CREATE INDEX "post_deployment_events_execution_id_idx" ON "post_deployment_events"("execution_id");

-- CreateIndex
CREATE INDEX "post_deployment_events_incident_id_idx" ON "post_deployment_events"("incident_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_deployment_events_id_deployment_id_key" ON "post_deployment_events"("id", "deployment_id");

-- CreateIndex
CREATE UNIQUE INDEX "lessons_code_key" ON "lessons"("code");

-- CreateIndex
CREATE UNIQUE INDEX "lessons_feedback_test_id_key" ON "lessons"("feedback_test_id");

-- CreateIndex
CREATE UNIQUE INDEX "lessons_feedback_key_key" ON "lessons"("feedback_key");

-- CreateIndex
CREATE INDEX "lessons_deployment_id_idx" ON "lessons"("deployment_id");

-- CreateIndex
CREATE INDEX "lessons_event_id_idx" ON "lessons"("event_id");

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_release_id_application_id_fkey" FOREIGN KEY ("release_id", "application_id") REFERENCES "releases"("id", "application_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_deployment_events" ADD CONSTRAINT "post_deployment_events_deployment_id_application_id_releas_fkey" FOREIGN KEY ("deployment_id", "application_id", "release_id") REFERENCES "deployments"("id", "application_id", "release_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_deployment_events" ADD CONSTRAINT "post_deployment_events_test_id_application_id_fkey" FOREIGN KEY ("test_id", "application_id") REFERENCES "test_cases"("id", "application_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_deployment_events" ADD CONSTRAINT "post_deployment_events_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_deployment_events" ADD CONSTRAINT "post_deployment_events_incident_id_deployment_id_fkey" FOREIGN KEY ("incident_id", "deployment_id") REFERENCES "post_deployment_events"("id", "deployment_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_deployment_id_application_id_release_id_fkey" FOREIGN KEY ("deployment_id", "application_id", "release_id") REFERENCES "deployments"("id", "application_id", "release_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_event_id_deployment_id_fkey" FOREIGN KEY ("event_id", "deployment_id") REFERENCES "post_deployment_events"("id", "deployment_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_feedback_test_id_application_id_fkey" FOREIGN KEY ("feedback_test_id", "application_id") REFERENCES "test_cases"("id", "application_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE deployments ADD CONSTRAINT deployment_status CHECK(status IN ('Succeeded','Failed','RolledBack')),
 ADD CONSTRAINT production_health CHECK(production_health IN ('Unknown','Healthy','Degraded','Unhealthy')),
 ADD CONSTRAINT production_metrics CHECK((error_rate IS NULL OR error_rate BETWEEN 0 AND 100) AND (availability IS NULL OR availability BETWEEN 0 AND 100) AND (performance_degradation IS NULL OR performance_degradation BETWEEN 0 AND 100)),
 ADD CONSTRAINT production_rollback CHECK(rollback=(rollback_at IS NOT NULL) AND rollback=(status='RolledBack') AND (NOT rollback OR change_failure) AND (status<>'Failed' OR change_failure) AND (rollback_at IS NULL OR rollback_at>=deployed_at)),
 ADD CONSTRAINT production_simulated CHECK(monitoring_simulated),
 ADD CONSTRAINT production_validation CHECK(validation_status IN ('Pending','Passed','Failed','NotApplicable'));
ALTER TABLE post_deployment_events ADD CONSTRAINT event_status CHECK(status IN ('Open','Investigating','Resolved')),
 ADD CONSTRAINT event_kind CHECK(kind IN ('Incident','EscapedDefect','Validation','Signal')),
 ADD CONSTRAINT event_severity CHECK(severity IN ('Critical','High','Medium','Low')),
 ADD CONSTRAINT event_chronology CHECK(detected_at>=occurred_at AND (resolved_at IS NULL OR resolved_at>=detected_at) AND (status='Resolved')=(resolved_at IS NOT NULL)),
 ADD CONSTRAINT event_validation CHECK(validation_status IN ('Pending','Passed','Failed','NotApplicable') AND (kind='Validation' OR validation_status='Pending'));
CREATE FUNCTION capture_production_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE trigger_name text; key text; seg uuid; app uuid;
BEGIN
 app:=NEW.application_id;
 SELECT segment_id INTO seg FROM applications WHERE id=app;
 IF TG_TABLE_NAME='post_deployment_events' THEN
  IF NEW.kind='Incident' AND TG_OP='INSERT' THEN trigger_name:='Production Incident Detected'; END IF;
  IF NEW.kind='Validation' AND NEW.validation_status='Failed' AND (TG_OP='INSERT' OR OLD.validation_status IS DISTINCT FROM NEW.validation_status) THEN trigger_name:='Post Deployment Validation Failed'; END IF;
 ELSE
  IF NEW.validation_status='Failed' AND (TG_OP='INSERT' OR OLD.validation_status IS DISTINCT FROM NEW.validation_status) THEN trigger_name:='Post Deployment Validation Failed'; END IF;
 END IF;
 IF trigger_name IS NOT NULL THEN
 key:='production:'||TG_TABLE_NAME||':'||NEW.id||':'||NEW.version||':'||trigger_name;
 INSERT INTO integration_notification_outbox(source_key,payload) VALUES(key,jsonb_build_object('sourceKey',key,'segmentId',seg,'applicationId',app,'resource','production','trigger',trigger_name,'entityId',NEW.id)) ON CONFLICT(source_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_notification_capture AFTER INSERT OR UPDATE ON deployments FOR EACH ROW EXECUTE FUNCTION capture_production_notification();
CREATE TRIGGER production_notification_capture AFTER INSERT OR UPDATE ON post_deployment_events FOR EACH ROW EXECUTE FUNCTION capture_production_notification();

CREATE FUNCTION validate_production_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE deployed timestamptz; event_time timestamptz; run_app uuid; run_release uuid; incident_kind text;
BEGIN
 SELECT deployed_at INTO deployed FROM deployments WHERE id=NEW.deployment_id;
 IF TG_TABLE_NAME='post_deployment_events' THEN
 IF NEW.occurred_at<deployed THEN RAISE EXCEPTION 'Event predates deployment' USING ERRCODE='23514'; END IF;
 IF NEW.execution_id IS NOT NULL THEN
 SELECT application_id,release_id INTO run_app,run_release FROM executions WHERE id=NEW.execution_id;
 IF run_app IS DISTINCT FROM NEW.application_id OR run_release IS DISTINCT FROM NEW.release_id THEN RAISE EXCEPTION 'Execution scope mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.test_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM execution_results WHERE execution_id=NEW.execution_id AND test_id=NEW.test_id) THEN RAISE EXCEPTION 'Execution test mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.incident_id IS NOT NULL THEN SELECT kind INTO incident_kind FROM post_deployment_events WHERE id=NEW.incident_id;IF incident_kind IS DISTINCT FROM 'Incident' OR NEW.incident_id=NEW.id THEN RAISE EXCEPTION 'Invalid incident link' USING ERRCODE='23514'; END IF; END IF;
 ELSE
 IF NEW.learned_at<deployed THEN RAISE EXCEPTION 'Lesson predates deployment' USING ERRCODE='23514'; END IF;
 IF NEW.event_id IS NOT NULL THEN SELECT occurred_at INTO event_time FROM post_deployment_events WHERE id=NEW.event_id;IF NEW.learned_at<event_time THEN RAISE EXCEPTION 'Lesson predates event' USING ERRCODE='23514'; END IF;END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_links BEFORE INSERT OR UPDATE ON post_deployment_events FOR EACH ROW EXECUTE FUNCTION validate_production_links();
CREATE TRIGGER production_links BEFORE INSERT OR UPDATE ON lessons FOR EACH ROW EXECUTE FUNCTION validate_production_links();
COMMIT;
-- Manual rollback after exporting production history: drop lessons, post_deployment_events,
-- deployments (in that order), then capture_production_notification(). Retain audits/outbox.
