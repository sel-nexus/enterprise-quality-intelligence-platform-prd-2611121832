-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "demand_id" UUID,
ADD COLUMN     "demand_version" INTEGER;

-- CreateTable
CREATE TABLE "demand_portfolios" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "segment_id" UUID NOT NULL,

    CONSTRAINT "demand_portfolios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demand_teams" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "portfolio_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "demand_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demand_approval_routes" (
    "id" UUID NOT NULL,
    "portfolio_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "role_name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "demand_approval_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demands" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "initiative_name" TEXT NOT NULL,
    "request_type" TEXT NOT NULL,
    "resource_source" TEXT NOT NULL DEFAULT 'Employee',
    "requestor_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "portfolio_id" UUID NOT NULL,
    "application_id" UUID,
    "business_priority" TEXT NOT NULL,
    "risk_level" TEXT NOT NULL,
    "risk_reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requested_date" TIMESTAMPTZ(6) NOT NULL,
    "target_go_live_date" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'New',
    "owner_id" UUID,
    "team_id" UUID,
    "estimated_fte" DECIMAL(10,2) NOT NULL,
    "committed_fte" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "funded" BOOLEAN NOT NULL DEFAULT false,
    "expected_value" TEXT NOT NULL,
    "approval_status" TEXT NOT NULL DEFAULT 'Not Requested',
    "dependencies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "skill_requirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "environment_requirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "test_data_requirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "demands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demand_history" (
    "id" UUID NOT NULL,
    "demand_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demand_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "demand_portfolios_segment_id_name_key" ON "demand_portfolios"("segment_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "demand_teams_portfolio_id_name_key" ON "demand_teams"("portfolio_id", "name");

-- CreateIndex
CREATE INDEX "demand_approval_routes_reviewer_id_idx" ON "demand_approval_routes"("reviewer_id");

-- CreateIndex
CREATE UNIQUE INDEX "demand_approval_routes_portfolio_id_reviewer_id_key" ON "demand_approval_routes"("portfolio_id", "reviewer_id");

-- CreateIndex
CREATE UNIQUE INDEX "demands_code_key" ON "demands"("code");

-- CreateIndex
CREATE INDEX "demands_segment_id_portfolio_id_status_target_go_live_date_idx" ON "demands"("segment_id", "portfolio_id", "status", "target_go_live_date");

-- CreateIndex
CREATE INDEX "demands_application_id_idx" ON "demands"("application_id");

-- CreateIndex
CREATE INDEX "demands_requestor_id_idx" ON "demands"("requestor_id");

-- CreateIndex
CREATE INDEX "demands_owner_id_idx" ON "demands"("owner_id");

-- CreateIndex
CREATE INDEX "demands_team_id_idx" ON "demands"("team_id");

-- CreateIndex
CREATE INDEX "demand_history_actor_id_idx" ON "demand_history"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "demand_history_demand_id_version_key" ON "demand_history"("demand_id", "version");

-- CreateIndex
CREATE INDEX "approvals_demand_id_idx" ON "approvals"("demand_id");

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_demand_id_fkey" FOREIGN KEY ("demand_id") REFERENCES "demands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demand_portfolios" ADD CONSTRAINT "demand_portfolios_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demand_teams" ADD CONSTRAINT "demand_teams_portfolio_id_fkey" FOREIGN KEY ("portfolio_id") REFERENCES "demand_portfolios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demand_approval_routes" ADD CONSTRAINT "demand_approval_routes_portfolio_id_fkey" FOREIGN KEY ("portfolio_id") REFERENCES "demand_portfolios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demand_approval_routes" ADD CONSTRAINT "demand_approval_routes_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demands" ADD CONSTRAINT "demands_requestor_id_fkey" FOREIGN KEY ("requestor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demands" ADD CONSTRAINT "demands_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demands" ADD CONSTRAINT "demands_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demands" ADD CONSTRAINT "demands_portfolio_id_fkey" FOREIGN KEY ("portfolio_id") REFERENCES "demand_portfolios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demands" ADD CONSTRAINT "demands_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demands" ADD CONSTRAINT "demands_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "demand_teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demand_history" ADD CONSTRAINT "demand_history_demand_id_fkey" FOREIGN KEY ("demand_id") REFERENCES "demands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demand_history" ADD CONSTRAINT "demand_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Preserve integrity even when records are changed outside HTTP.
ALTER TABLE demands ADD CONSTRAINT demand_effort CHECK (estimated_fte > 0 AND committed_fte >= 0 AND committed_fte <= estimated_fte), ADD CONSTRAINT demand_dates CHECK (target_go_live_date >= requested_date), ADD CONSTRAINT demand_status CHECK (status IN ('New','In Review','Queued','Approved','In Progress','On Hold','Delivered','Closed')), ADD CONSTRAINT demand_risk CHECK (risk_level IN ('High','Medium','Low') AND business_priority IN ('High','Medium','Low')), ADD CONSTRAINT demand_approval CHECK (approval_status IN ('Not Requested','Pending','Approved','Rejected')), ADD CONSTRAINT demand_version CHECK (version > 0), ADD CONSTRAINT demand_assignment CHECK (status <> 'In Progress' OR (funded AND committed_fte > 0 AND owner_id IS NOT NULL AND team_id IS NOT NULL AND approval_status = 'Approved')), ADD CONSTRAINT demand_attachments CHECK (jsonb_typeof(attachments) = 'array');
ALTER TABLE approvals ADD CONSTRAINT demand_review_version CHECK ((demand_id IS NULL AND demand_version IS NULL) OR (demand_id IS NOT NULL AND demand_version > 0));
CREATE FUNCTION demand_mapping_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM demand_portfolios WHERE id=NEW.portfolio_id AND segment_id=NEW.segment_id) OR (NEW.application_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM applications WHERE id=NEW.application_id AND segment_id=NEW.segment_id)) OR (NEW.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM demand_teams WHERE id=NEW.team_id AND portfolio_id=NEW.portfolio_id)) THEN RAISE EXCEPTION 'Demand mapping mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER demand_mapping BEFORE INSERT OR UPDATE ON demands FOR EACH ROW EXECUTE FUNCTION demand_mapping_guard();
CREATE FUNCTION demand_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Demand history is append-only'; END $$;
CREATE TRIGGER demand_history_immutable BEFORE UPDATE OR DELETE ON demand_history FOR EACH ROW EXECUTE FUNCTION demand_history_immutable();
