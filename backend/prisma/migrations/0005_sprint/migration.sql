BEGIN;
-- CreateTable
CREATE TABLE "requirements" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "portfolio" TEXT NOT NULL,
    "project" TEXT NOT NULL,
    "squad" TEXT NOT NULL,
    "sprint" TEXT NOT NULL,
    "pi" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "acceptance_criteria" TEXT NOT NULL,

    CONSTRAINT "requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stories" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "portfolio" TEXT NOT NULL,
    "project" TEXT NOT NULL,
    "squad" TEXT NOT NULL,
    "sprint" TEXT NOT NULL,
    "pi" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "requirement_id" UUID,
    "jira_key" TEXT,
    "acceptance_criteria" TEXT NOT NULL,
    "story_points" INTEGER NOT NULL,
    "automation_backlog" BOOLEAN NOT NULL,

    CONSTRAINT "stories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "defects" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "portfolio" TEXT NOT NULL,
    "project" TEXT NOT NULL,
    "squad" TEXT NOT NULL,
    "sprint" TEXT NOT NULL,
    "pi" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "story_id" UUID,
    "requirement_id" UUID,
    "test_id" UUID,
    "acher_id" TEXT,
    "severity" TEXT NOT NULL,
    "resolution" TEXT NOT NULL,

    CONSTRAINT "defects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sprint_snapshots" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "portfolio" TEXT NOT NULL,
    "project" TEXT NOT NULL,
    "squad" TEXT NOT NULL,
    "sprint" TEXT NOT NULL,
    "pi" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "measured_at" TIMESTAMPTZ(6) NOT NULL,
    "source" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,

    CONSTRAINT "sprint_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "requirements_code_key" ON "requirements"("code");

-- CreateIndex
CREATE INDEX "requirements_application_id_portfolio_project_squad_sprint__idx" ON "requirements"("application_id", "portfolio", "project", "squad", "sprint", "pi");

-- CreateIndex
CREATE INDEX "requirements_owner_id_idx" ON "requirements"("owner_id");

-- CreateIndex
CREATE INDEX "requirements_status_idx" ON "requirements"("status");

-- CreateIndex
CREATE UNIQUE INDEX "stories_code_key" ON "stories"("code");

-- CreateIndex
CREATE UNIQUE INDEX "stories_jira_key_key" ON "stories"("jira_key");

-- CreateIndex
CREATE INDEX "stories_application_id_portfolio_project_squad_sprint_pi_idx" ON "stories"("application_id", "portfolio", "project", "squad", "sprint", "pi");

-- CreateIndex
CREATE INDEX "stories_owner_id_idx" ON "stories"("owner_id");

-- CreateIndex
CREATE INDEX "stories_status_idx" ON "stories"("status");

-- CreateIndex
CREATE INDEX "stories_requirement_id_idx" ON "stories"("requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "defects_code_key" ON "defects"("code");

-- CreateIndex
CREATE UNIQUE INDEX "defects_acher_id_key" ON "defects"("acher_id");

-- CreateIndex
CREATE INDEX "defects_application_id_portfolio_project_squad_sprint_pi_idx" ON "defects"("application_id", "portfolio", "project", "squad", "sprint", "pi");

-- CreateIndex
CREATE INDEX "defects_owner_id_idx" ON "defects"("owner_id");

-- CreateIndex
CREATE INDEX "defects_status_idx" ON "defects"("status");

-- CreateIndex
CREATE INDEX "defects_story_id_idx" ON "defects"("story_id");

-- CreateIndex
CREATE INDEX "defects_requirement_id_idx" ON "defects"("requirement_id");

-- CreateIndex
CREATE INDEX "defects_test_id_idx" ON "defects"("test_id");

-- CreateIndex
CREATE UNIQUE INDEX "sprint_snapshots_code_key" ON "sprint_snapshots"("code");

-- CreateIndex
CREATE INDEX "sprint_snapshots_application_id_portfolio_project_squad_spr_idx" ON "sprint_snapshots"("application_id", "portfolio", "project", "squad", "sprint", "pi");

-- CreateIndex
CREATE INDEX "sprint_snapshots_owner_id_idx" ON "sprint_snapshots"("owner_id");

-- CreateIndex
CREATE INDEX "sprint_snapshots_status_idx" ON "sprint_snapshots"("status");

-- CreateIndex
CREATE INDEX "test_cases_linked_requirement_id_idx" ON "test_cases"("linked_requirement_id");

-- CreateIndex
CREATE INDEX "test_cases_linked_story_id_idx" ON "test_cases"("linked_story_id");

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_linked_requirement_id_fkey" FOREIGN KEY ("linked_requirement_id") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_linked_story_id_fkey" FOREIGN KEY ("linked_story_id") REFERENCES "stories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stories" ADD CONSTRAINT "stories_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stories" ADD CONSTRAINT "stories_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stories" ADD CONSTRAINT "stories_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "defects" ADD CONSTRAINT "defects_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "defects" ADD CONSTRAINT "defects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "defects" ADD CONSTRAINT "defects_story_id_fkey" FOREIGN KEY ("story_id") REFERENCES "stories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "defects" ADD CONSTRAINT "defects_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "defects" ADD CONSTRAINT "defects_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "test_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sprint_snapshots" ADD CONSTRAINT "sprint_snapshots_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sprint_snapshots" ADD CONSTRAINT "sprint_snapshots_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE test_cases DROP CONSTRAINT traceability_unavailable;
ALTER TABLE test_cases ADD CONSTRAINT release_traceability_unavailable CHECK(linked_release_id IS NULL);
ALTER TABLE requirements ADD CONSTRAINT requirements_valid CHECK(version > 0 AND pi > 0 AND length(trim(code)) > 0 AND length(trim(name)) > 0 AND length(trim(portfolio)) > 0 AND length(trim(project)) > 0 AND length(trim(squad)) > 0 AND length(trim(sprint)) > 0);
ALTER TABLE stories ADD CONSTRAINT stories_valid CHECK(version > 0 AND pi > 0 AND length(trim(code)) > 0 AND length(trim(name)) > 0 AND length(trim(portfolio)) > 0 AND length(trim(project)) > 0 AND length(trim(squad)) > 0 AND length(trim(sprint)) > 0);
ALTER TABLE defects ADD CONSTRAINT defects_valid CHECK(version > 0 AND pi > 0 AND length(trim(code)) > 0 AND length(trim(name)) > 0 AND length(trim(portfolio)) > 0 AND length(trim(project)) > 0 AND length(trim(squad)) > 0 AND length(trim(sprint)) > 0);
ALTER TABLE sprint_snapshots ADD CONSTRAINT sprint_snapshots_valid CHECK(version > 0 AND pi > 0 AND length(trim(code)) > 0 AND length(trim(name)) > 0 AND length(trim(portfolio)) > 0 AND length(trim(project)) > 0 AND length(trim(squad)) > 0 AND length(trim(sprint)) > 0);
ALTER TABLE stories ADD CONSTRAINT story_values CHECK(status IN ('New','InProgress','Completed','Closed') AND story_points BETWEEN 0 AND 100);
ALTER TABLE requirements ADD CONSTRAINT requirement_status CHECK(status IN ('New','InProgress','Completed','Closed'));
ALTER TABLE defects ADD CONSTRAINT defect_values CHECK(status IN ('Open','InProgress','Closed') AND severity IN ('Critical','High','Medium','Low') AND (acher_id IS NULL OR length(trim(acher_id))>0));
ALTER TABLE sprint_snapshots ADD CONSTRAINT snapshot_inputs CHECK(jsonb_typeof(inputs)='object' AND length(trim(source))>0);
ALTER TABLE requirements ADD CONSTRAINT requirements_scope_key UNIQUE(id,application_id,portfolio,project);
ALTER TABLE stories ADD CONSTRAINT stories_scope_key UNIQUE(id,application_id,portfolio,project);
ALTER TABLE test_cases ADD CONSTRAINT test_cases_scope_key UNIQUE(id,application_id,portfolio,project);
ALTER TABLE stories ADD CONSTRAINT stories_requirement_id_scope FOREIGN KEY (requirement_id,application_id,portfolio,project) REFERENCES requirements(id,application_id,portfolio,project) ON DELETE RESTRICT;
ALTER TABLE test_cases ADD CONSTRAINT test_cases_linked_requirement_id_scope FOREIGN KEY (linked_requirement_id,application_id,portfolio,project) REFERENCES requirements(id,application_id,portfolio,project) ON DELETE RESTRICT;
ALTER TABLE test_cases ADD CONSTRAINT test_cases_linked_story_id_scope FOREIGN KEY (linked_story_id,application_id,portfolio,project) REFERENCES stories(id,application_id,portfolio,project) ON DELETE RESTRICT;
ALTER TABLE defects ADD CONSTRAINT defects_requirement_id_scope FOREIGN KEY (requirement_id,application_id,portfolio,project) REFERENCES requirements(id,application_id,portfolio,project) ON DELETE RESTRICT;
ALTER TABLE defects ADD CONSTRAINT defects_story_id_scope FOREIGN KEY (story_id,application_id,portfolio,project) REFERENCES stories(id,application_id,portfolio,project) ON DELETE RESTRICT;
ALTER TABLE defects ADD CONSTRAINT defects_test_id_scope FOREIGN KEY (test_id,application_id,portfolio,project) REFERENCES test_cases(id,application_id,portfolio,project) ON DELETE RESTRICT;
COMMIT;
