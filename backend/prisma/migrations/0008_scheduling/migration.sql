CREATE TABLE schedules (
 id uuid PRIMARY KEY, name text NOT NULL, application_id uuid NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
 suite_id uuid NOT NULL REFERENCES test_suites(id) ON DELETE RESTRICT, owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 environment text NOT NULL, frequency text NOT NULL CHECK(frequency IN ('Once','Hourly','Daily','Weekly')),
 timezone text NOT NULL, start_time timestamptz NOT NULL, end_time timestamptz,
 trigger_type text NOT NULL CHECK(trigger_type IN ('Automated','Pipeline')), status text NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Paused','Disabled')),
 last_run timestamptz, next_run timestamptz, notification_rules text[] NOT NULL,
 failure_handling text NOT NULL CHECK(failure_handling IN ('Continue','Pause','Disable')),
 retry_limit integer NOT NULL CHECK(retry_limit BETWEEN 0 AND 4), retry_delay_ms integer NOT NULL CHECK(retry_delay_ms BETWEEN 1 AND 60000),
 scenario text NOT NULL DEFAULT 'passed' CHECK(scenario IN ('passed','failed','blocked','flaky','retryOnce','runnerFailure')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL,
 CHECK(end_time IS NULL OR end_time>start_time), CHECK(next_run IS NULL OR (next_run>=start_time AND (end_time IS NULL OR next_run<=end_time))),
 CHECK(status='Active' OR next_run IS NULL), CHECK(length(name) BETWEEN 1 AND 200), CHECK(length(environment) BETWEEN 1 AND 200),
 CHECK(notification_rules <@ ARRAY['Completed','Failed','InApp','Email','Teams','Slack']::text[])
);
CREATE INDEX schedules_due ON schedules(status,next_run);
CREATE INDEX schedules_application ON schedules(application_id);
CREATE INDEX schedules_suite ON schedules(suite_id);
CREATE INDEX schedules_owner ON schedules(owner_id);
ALTER TABLE executions ADD COLUMN schedule_id uuid REFERENCES schedules(id) ON DELETE RESTRICT, ADD COLUMN scheduled_for timestamptz;
CREATE UNIQUE INDEX executions_schedule_occurrence ON executions(schedule_id,scheduled_for);
ALTER TABLE executions ADD CHECK ((schedule_id IS NULL) = (scheduled_for IS NULL));
-- Same-application schedule/suite invariant remains enforced even for direct SQL writes.
CREATE UNIQUE INDEX suites_schedule_scope ON test_suites(id,application_id);
ALTER TABLE schedules ADD CONSTRAINT schedules_suite_scope FOREIGN KEY(suite_id,application_id) REFERENCES test_suites(id,application_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE TABLE schedule_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), schedule_id uuid NOT NULL REFERENCES schedules(id) ON DELETE RESTRICT,
 execution_id uuid NOT NULL REFERENCES executions(id) ON DELETE RESTRICT, channel text NOT NULL,
 event text NOT NULL, simulated boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(execution_id,channel,event)
);
-- Manual rollback only on an unused installation: drop schedule_notifications, execution schedule columns/index, schedules, suites_schedule_scope.

ALTER TABLE jobs ADD COLUMN retry_delay_ms integer CHECK(retry_delay_ms BETWEEN 1 AND 60000);
