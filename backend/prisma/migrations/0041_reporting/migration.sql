CREATE TABLE report_exports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 category text NOT NULL CHECK(category IN ('executive','segment','application','release','test-repository','execution','automation','defect','governance','post-deployment','adoption','ai-impact','demand-capacity')),
 format text NOT NULL CHECK(format IN ('xlsx','csv','pdf','pptx','powerbi')),
 filters jsonb NOT NULL, cohort jsonb NOT NULL, status text NOT NULL DEFAULT 'Queued' CHECK(status IN ('Queued','Running','Completed','Failed')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 5),
 available_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, worker_id text, last_error text,
 checksum text, byte_length integer, generated_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(attempts BETWEEN 0 AND max_attempts), CHECK(status <> 'Completed' OR (checksum ~ '^[a-f0-9]{64}$' AND byte_length>0 AND generated_at IS NOT NULL))
);
CREATE INDEX report_exports_queue ON report_exports(status,available_at,created_at);
CREATE INDEX report_exports_owner ON report_exports(owner_id,created_at);
CREATE TABLE report_export_history (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),export_id uuid NOT NULL REFERENCES report_exports(id) ON DELETE RESTRICT,version integer NOT NULL,action text NOT NULL,checksum text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(export_id,version));
CREATE FUNCTION reporting_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='report_export_history' THEN RAISE EXCEPTION 'Export history is immutable'; END IF;
 IF TG_OP='DELETE' OR OLD.status='Completed' OR (NEW.owner_id,NEW.category,NEW.format,NEW.filters,NEW.cohort,NEW.created_at) IS DISTINCT FROM (OLD.owner_id,OLD.category,OLD.format,OLD.filters,OLD.cohort,OLD.created_at) THEN RAISE EXCEPTION 'Export metadata is immutable'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER report_exports_immutable BEFORE UPDATE OR DELETE ON report_exports FOR EACH ROW EXECUTE FUNCTION reporting_immutable();
CREATE TRIGGER report_history_immutable BEFORE UPDATE OR DELETE ON report_export_history FOR EACH ROW EXECUTE FUNCTION reporting_immutable();
