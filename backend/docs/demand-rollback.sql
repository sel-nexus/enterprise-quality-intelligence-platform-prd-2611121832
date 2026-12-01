-- Manual destructive rollback: export retained demand/history first; do not run on shared data.
BEGIN;
ALTER TABLE approvals DROP CONSTRAINT demand_review_version;
ALTER TABLE approvals DROP COLUMN demand_id, DROP COLUMN demand_version;
DROP TABLE demand_history;
DROP TABLE demands;
DROP TABLE demand_approval_routes;
DROP TABLE demand_teams;
DROP TABLE demand_portfolios;
DROP FUNCTION demand_mapping_guard();
DROP FUNCTION demand_history_immutable();
COMMIT;
