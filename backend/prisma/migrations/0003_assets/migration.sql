-- AlterTable
ALTER TABLE "application_dependencies" ADD COLUMN     "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "criticality" "Criticality" NOT NULL DEFAULT 'Medium',
ADD COLUMN     "description" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "id" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'Runtime',
ADD COLUMN     "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "api_services" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'Active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "api_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "technologies" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "release_version" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "framework" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "technologies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_technologies" (
    "application_id" UUID NOT NULL,
    "technology_id" UUID NOT NULL,

    CONSTRAINT "application_technologies_pkey" PRIMARY KEY ("application_id","technology_id")
);

-- CreateTable
CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_contacts" (
    "application_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,

    CONSTRAINT "application_contacts_pkey" PRIMARY KEY ("application_id","contact_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_services_code_key" ON "api_services"("code");

-- CreateIndex
CREATE INDEX "api_services_application_id_idx" ON "api_services"("application_id");

-- CreateIndex
CREATE INDEX "api_services_owner_id_idx" ON "api_services"("owner_id");

-- CreateIndex
CREATE INDEX "api_services_status_idx" ON "api_services"("status");

-- CreateIndex
CREATE INDEX "api_services_name_idx" ON "api_services"("name");

-- CreateIndex
CREATE INDEX "api_services_updated_at_idx" ON "api_services"("updated_at");

-- CreateIndex
CREATE INDEX "technologies_category_idx" ON "technologies"("category");

-- CreateIndex
CREATE INDEX "technologies_updated_at_idx" ON "technologies"("updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "technologies_name_release_version_key" ON "technologies"("name", "release_version");

-- CreateIndex
CREATE INDEX "application_technologies_technology_id_idx" ON "application_technologies"("technology_id");

-- CreateIndex
CREATE UNIQUE INDEX "contacts_email_key" ON "contacts"("email");

-- CreateIndex
CREATE INDEX "contacts_user_id_idx" ON "contacts"("user_id");

-- CreateIndex
CREATE INDEX "contacts_name_idx" ON "contacts"("name");

-- CreateIndex
CREATE INDEX "contacts_updated_at_idx" ON "contacts"("updated_at");

-- CreateIndex
CREATE INDEX "application_contacts_contact_id_idx" ON "application_contacts"("contact_id");

-- CreateIndex
CREATE UNIQUE INDEX "application_dependencies_id_key" ON "application_dependencies"("id");

-- AddForeignKey
ALTER TABLE "api_services" ADD CONSTRAINT "api_services_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_services" ADD CONSTRAINT "api_services_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_technologies" ADD CONSTRAINT "application_technologies_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_technologies" ADD CONSTRAINT "application_technologies_technology_id_fkey" FOREIGN KEY ("technology_id") REFERENCES "technologies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_contacts" ADD CONSTRAINT "application_contacts_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_contacts" ADD CONSTRAINT "application_contacts_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE application_dependencies ADD CONSTRAINT dependency_type CHECK (type IN ('Runtime','Data','Build','Infrastructure')), ADD CONSTRAINT dependency_version CHECK (version > 0);
ALTER TABLE api_services ADD CONSTRAINT api_type CHECK (type IN ('API','Service')), ADD CONSTRAINT api_protocol CHECK (protocol IN ('REST','SOAP','GraphQL','gRPC','Messaging')), ADD CONSTRAINT api_endpoint CHECK (endpoint ~ '^https?://'), ADD CONSTRAINT api_version CHECK (version > 0), ADD CONSTRAINT api_name CHECK (length(trim(name)) BETWEEN 2 AND 200);
ALTER TABLE technologies ADD CONSTRAINT technology_category CHECK (category IN ('Language','Framework','Database','Platform','Tool')), ADD CONSTRAINT technology_version CHECK (version > 0);
ALTER TABLE contacts ADD CONSTRAINT contact_version CHECK (version > 0), ADD CONSTRAINT contact_email CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$');
-- Rollback (manual, only after removing new asset records): drop application_contacts,
-- application_technologies, contacts, technologies, api_services; drop the new dependency
-- constraints/index and columns. Existing dependency edges must be preserved.
