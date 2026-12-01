-- Add provider authority metadata; original FTE, periods and ledgers remain immutable.
ALTER TABLE capacity_snapshots ADD COLUMN provider_cohort TEXT,
 ADD COLUMN provider_version INTEGER NOT NULL DEFAULT 1,
 ADD COLUMN provider_observed_at TIMESTAMPTZ NOT NULL DEFAULT now();
DROP TRIGGER capacity_actual_immutable ON capacity_snapshots;
UPDATE capacity_snapshots SET provider_observed_at=created_at;
UPDATE capacity_snapshots c SET provider_cohort=c.source || ':' || c.segment_id || ':' || coalesce(c.application_id::text,'segment') || ':' || s.resource_type,
 provider_observed_at=j.created_at
 FROM integration_capacity_snapshots s JOIN sync_records r ON r.id=s.sync_record_id JOIN integration_jobs j ON j.id=r.job_id
 WHERE c.staging_id=s.id;
CREATE TRIGGER capacity_actual_immutable BEFORE UPDATE OR DELETE ON capacity_snapshots FOR EACH ROW EXECUTE FUNCTION capacity_immutable();
ALTER TABLE capacity_snapshots ADD CONSTRAINT capacity_provider_version CHECK(provider_version>0);
CREATE INDEX capacity_provider_authority ON capacity_snapshots(provider_cohort,provider_observed_at,provider_version,period_start,period_end);
