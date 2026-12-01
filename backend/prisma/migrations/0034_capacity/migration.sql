-- CreateTable
CREATE TABLE "capacity_snapshots" (
    "id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "portfolio_id" UUID NOT NULL,
    "squad_id" UUID NOT NULL,
    "skill" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'Manual',
    "source_key" TEXT NOT NULL,
    "staging_id" UUID,
    "available_fte" DECIMAL(10,2) NOT NULL,
    "committed_fte" DECIMAL(10,2) NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "provenance" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capacity_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_assignments" (
    "id" UUID NOT NULL,
    "snapshot_id" UUID NOT NULL,
    "demand_id" UUID NOT NULL,
    "fte" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "portfolio_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "capacity_scenarios" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,
    "application_id" UUID,
    "baseline" JSONB NOT NULL,
    "transfers" JSONB NOT NULL,
    "evaluation" JSONB,
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "capacity_scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "capacity_snapshots_source_key_key" ON "capacity_snapshots"("source_key");

-- CreateIndex
CREATE INDEX "capacity_snapshots_segment_id_portfolio_id_period_start_per_idx" ON "capacity_snapshots"("segment_id", "portfolio_id", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "capacity_snapshots_application_id_idx" ON "capacity_snapshots"("application_id");

-- CreateIndex
CREATE INDEX "capacity_snapshots_squad_id_skill_idx" ON "capacity_snapshots"("squad_id", "skill");

-- CreateIndex
CREATE INDEX "capacity_snapshots_staging_id_idx" ON "capacity_snapshots"("staging_id");

-- CreateIndex
CREATE INDEX "portfolio_assignments_demand_id_idx" ON "portfolio_assignments"("demand_id");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_assignments_snapshot_id_demand_id_key" ON "portfolio_assignments"("snapshot_id", "demand_id");

-- CreateIndex
CREATE INDEX "capacity_scenarios_segment_id_application_id_idx" ON "capacity_scenarios"("segment_id", "application_id");

-- AddForeignKey
ALTER TABLE "capacity_snapshots" ADD CONSTRAINT "capacity_snapshots_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capacity_snapshots" ADD CONSTRAINT "capacity_snapshots_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capacity_snapshots" ADD CONSTRAINT "capacity_snapshots_portfolio_id_fkey" FOREIGN KEY ("portfolio_id") REFERENCES "demand_portfolios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capacity_snapshots" ADD CONSTRAINT "capacity_snapshots_squad_id_fkey" FOREIGN KEY ("squad_id") REFERENCES "demand_teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capacity_snapshots" ADD CONSTRAINT "capacity_snapshots_staging_id_fkey" FOREIGN KEY ("staging_id") REFERENCES "integration_capacity_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_assignments" ADD CONSTRAINT "portfolio_assignments_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "capacity_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_assignments" ADD CONSTRAINT "portfolio_assignments_demand_id_fkey" FOREIGN KEY ("demand_id") REFERENCES "demands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capacity_scenarios" ADD CONSTRAINT "capacity_scenarios_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capacity_scenarios" ADD CONSTRAINT "capacity_scenarios_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE capacity_snapshots ADD CONSTRAINT capacity_values CHECK (available_fte>=0 AND committed_fte>=0 AND period_start<period_end AND version=1);
ALTER TABLE portfolio_assignments ADD CONSTRAINT assignment_positive CHECK (fte>0);
ALTER TABLE capacity_scenarios ADD CONSTRAINT scenario_simulated CHECK (simulated AND version>0);
CREATE FUNCTION capacity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Capacity actuals are immutable'; END $$;
CREATE TRIGGER capacity_actual_immutable BEFORE UPDATE OR DELETE ON capacity_snapshots FOR EACH ROW EXECUTE FUNCTION capacity_immutable();
CREATE TRIGGER capacity_assignment_immutable BEFORE UPDATE OR DELETE ON portfolio_assignments FOR EACH ROW EXECUTE FUNCTION capacity_immutable();
CREATE FUNCTION capacity_mapping_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM demand_portfolios p JOIN demand_teams t ON t.portfolio_id=p.id WHERE p.id=NEW.portfolio_id AND p.segment_id=NEW.segment_id AND t.id=NEW.squad_id AND t.active) OR (NEW.application_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM applications a WHERE a.id=NEW.application_id AND a.segment_id=NEW.segment_id)) THEN RAISE EXCEPTION 'Capacity mapping invalid'; END IF;
 IF NEW.source='Manual' AND EXISTS(SELECT 1 FROM capacity_snapshots c WHERE c.portfolio_id=NEW.portfolio_id AND c.squad_id=NEW.squad_id AND c.application_id IS NOT DISTINCT FROM NEW.application_id AND c.skill=NEW.skill AND c.source=NEW.source AND c.period_start<NEW.period_end AND c.period_end>NEW.period_start) THEN RAISE EXCEPTION 'Capacity period overlap'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER capacity_mapping BEFORE INSERT ON capacity_snapshots FOR EACH ROW EXECUTE FUNCTION capacity_mapping_guard();

ALTER TABLE integration_capacity_snapshots DROP CONSTRAINT integration_capacity_snapshots_check;
ALTER TABLE integration_capacity_snapshots ADD CONSTRAINT capacity_processing_status CHECK (simulated AND status IN ('Staged','Processed','Failed'));
