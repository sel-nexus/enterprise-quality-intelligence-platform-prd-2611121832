BEGIN;


-- CreateTable
CREATE TABLE "metric_definitions" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "input_unit" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "formula_id" TEXT NOT NULL,
    "source_precedence" TEXT[],
    "weights" JSONB NOT NULL,
    "threshold" DECIMAL(18,6),
    "freshness_hours" INTEGER NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "metric_definitions_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "metric_config_history" (
    "id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "actor_id" UUID,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_config_history_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "metric_observations" (
    "id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "config_version" INTEGER NOT NULL,
    "application_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "source" TEXT NOT NULL,
    "source_reference" TEXT NOT NULL,
    "provenance" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "input_unit" TEXT NOT NULL,
    "numerator" DECIMAL(18,6) NOT NULL,
    "denominator" DECIMAL(18,6),
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_observations_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "usage_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "resource" TEXT NOT NULL,
    "resource_id" UUID,
    "action" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id")
);


-- CreateIndex
CREATE UNIQUE INDEX "metric_definitions_key_key" ON "metric_definitions"("key");


-- CreateIndex
CREATE INDEX "metric_config_history_actor_id_idx" ON "metric_config_history"("actor_id");


-- CreateIndex
CREATE UNIQUE INDEX "metric_config_history_definition_id_version_key" ON "metric_config_history"("definition_id", "version");


-- CreateIndex
CREATE INDEX "metric_observations_application_id_observed_at_idx" ON "metric_observations"("application_id", "observed_at");


-- CreateIndex
CREATE INDEX "metric_observations_actor_id_idx" ON "metric_observations"("actor_id");


-- CreateIndex
CREATE UNIQUE INDEX "metric_observations_definition_id_application_id_source_sou_key" ON "metric_observations"("definition_id", "application_id", "source", "source_reference", "observed_at");


-- CreateIndex
CREATE UNIQUE INDEX "usage_events_request_id_key" ON "usage_events"("request_id");


-- CreateIndex
CREATE INDEX "usage_events_application_id_occurred_at_idx" ON "usage_events"("application_id", "occurred_at");


-- CreateIndex
CREATE INDEX "usage_events_user_id_occurred_at_idx" ON "usage_events"("user_id", "occurred_at");


-- AddForeignKey
ALTER TABLE "metric_config_history" ADD CONSTRAINT "metric_config_history_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "metric_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "metric_config_history" ADD CONSTRAINT "metric_config_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "metric_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_definition_id_config_version_fkey" FOREIGN KEY ("definition_id", "config_version") REFERENCES "metric_config_history"("definition_id", "version") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "metric_observations" ADD CONSTRAINT "metric_observations_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE metric_definitions ADD CHECK (version > 0 AND freshness_hours > 0);
ALTER TABLE metric_observations ADD CHECK (numerator >= 0 AND (denominator IS NULL OR denominator > 0));
COMMIT;
