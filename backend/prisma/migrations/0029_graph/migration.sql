-- CreateTable
CREATE TABLE "graph_contexts" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "graph_contexts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "graph_nodes" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "source_resource" TEXT NOT NULL,
    "source_version" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "context_id" UUID,
    "application_ref_id" UUID,
    "api_service_id" UUID,
    "requirement_id" UUID,
    "story_id" UUID,
    "test_case_id" UUID,
    "suite_id" UUID,
    "execution_id" UUID,
    "defect_id" UUID,
    "environment_id" UUID,
    "data_set_id" UUID,
    "release_id" UUID,
    "deployment_id" UUID,
    "incident_id" UUID,
    "person_id" UUID,
    "policy_id" UUID,

    CONSTRAINT "graph_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "graph_edges" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "provenance" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "retired" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "graph_edges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "graph_contexts_application_id_kind_key_key" ON "graph_contexts"("application_id", "kind", "key");

-- CreateIndex
CREATE INDEX "graph_nodes_application_id_kind_idx" ON "graph_nodes"("application_id", "kind");

-- CreateIndex
CREATE INDEX "graph_nodes_context_id_idx" ON "graph_nodes"("context_id");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_application_ref_id_application_id_kind_key" ON "graph_nodes"("application_ref_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_api_service_id_application_id_kind_key" ON "graph_nodes"("api_service_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_requirement_id_application_id_kind_key" ON "graph_nodes"("requirement_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_story_id_application_id_kind_key" ON "graph_nodes"("story_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_test_case_id_application_id_kind_key" ON "graph_nodes"("test_case_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_suite_id_application_id_kind_key" ON "graph_nodes"("suite_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_execution_id_application_id_kind_key" ON "graph_nodes"("execution_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_defect_id_application_id_kind_key" ON "graph_nodes"("defect_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_environment_id_application_id_kind_key" ON "graph_nodes"("environment_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_data_set_id_application_id_kind_key" ON "graph_nodes"("data_set_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_release_id_application_id_kind_key" ON "graph_nodes"("release_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_deployment_id_application_id_kind_key" ON "graph_nodes"("deployment_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_incident_id_application_id_kind_key" ON "graph_nodes"("incident_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_person_id_application_id_kind_key" ON "graph_nodes"("person_id", "application_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_nodes_policy_id_application_id_kind_key" ON "graph_nodes"("policy_id", "application_id", "kind");

-- CreateIndex
CREATE INDEX "graph_edges_target_id_kind_idx" ON "graph_edges"("target_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "graph_edges_source_id_target_id_kind_key" ON "graph_edges"("source_id", "target_id", "kind");

-- AddForeignKey
ALTER TABLE "graph_contexts" ADD CONSTRAINT "graph_contexts_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "graph_contexts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_application_ref_id_fkey" FOREIGN KEY ("application_ref_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_api_service_id_fkey" FOREIGN KEY ("api_service_id") REFERENCES "api_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_story_id_fkey" FOREIGN KEY ("story_id") REFERENCES "stories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_test_case_id_fkey" FOREIGN KEY ("test_case_id") REFERENCES "test_cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_suite_id_fkey" FOREIGN KEY ("suite_id") REFERENCES "test_suites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "executions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_defect_id_fkey" FOREIGN KEY ("defect_id") REFERENCES "defects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_data_set_id_fkey" FOREIGN KEY ("data_set_id") REFERENCES "datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_deployment_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "post_deployment_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_nodes" ADD CONSTRAINT "graph_nodes_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "procedures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_edges" ADD CONSTRAINT "graph_edges_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "graph_nodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "graph_edges" ADD CONSTRAINT "graph_edges_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "graph_nodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE graph_nodes ADD CONSTRAINT graph_one_source CHECK (num_nonnulls(application_ref_id,api_service_id,requirement_id,story_id,test_case_id,suite_id,execution_id,defect_id,environment_id,data_set_id,release_id,deployment_id,incident_id,person_id,policy_id,context_id)=1);
ALTER TABLE graph_edges ADD CONSTRAINT graph_distinct CHECK (source_id<>target_id);
ALTER TABLE graph_edges ADD CONSTRAINT graph_relationship CHECK (kind IN ('Ownership','Dependency','Coverage','Traceability','Causation','Impact'));
ALTER TABLE graph_contexts ADD CONSTRAINT graph_context_kind CHECK (kind IN ('Team','Vendor','Pipeline'));
ALTER TABLE graph_nodes ADD CONSTRAINT graph_scope_fk FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE RESTRICT;
ALTER TABLE graph_nodes ADD CONSTRAINT graph_positive_version CHECK(version>0 AND source_version>0);
