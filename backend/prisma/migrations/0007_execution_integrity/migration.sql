-- Backfill scope from retained executions; inconsistent history fails validation, never silently repairs links.
BEGIN;
ALTER TABLE execution_results ADD COLUMN application_id UUID;
UPDATE execution_results r SET application_id=e.application_id FROM executions e WHERE e.id=r.execution_id;
ALTER TABLE execution_results ALTER COLUMN application_id SET NOT NULL;
CREATE UNIQUE INDEX executions_result_scope ON executions(id,application_id);
CREATE UNIQUE INDEX defects_execution_scope ON defects(id,application_id);
ALTER TABLE execution_results DROP CONSTRAINT execution_results_execution_id_fkey;
ALTER TABLE execution_results DROP CONSTRAINT execution_results_test_id_fkey;
ALTER TABLE execution_results ADD CONSTRAINT execution_results_execution_id_application_id_fkey FOREIGN KEY(execution_id,application_id) REFERENCES executions(id,application_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE execution_results ADD CONSTRAINT execution_results_test_id_application_id_fkey FOREIGN KEY(test_id,application_id) REFERENCES test_cases(id,application_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE execution_results ADD CONSTRAINT execution_results_defect_id_application_id_fkey FOREIGN KEY(defect_id,application_id) REFERENCES defects(id,application_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
COMMIT;
