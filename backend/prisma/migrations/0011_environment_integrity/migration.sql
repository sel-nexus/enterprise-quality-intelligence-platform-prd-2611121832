-- Reserved is the existing active status. Preserve exclusive [start,end) semantics.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE reservations ADD CONSTRAINT reservations_active_no_overlap
  EXCLUDE USING gist (environment_id WITH =, tstzrange(start_time,end_time,'[)') WITH &&)
  WHERE (status = 'Reserved');
ALTER TABLE executions ADD COLUMN reservation_id uuid;
ALTER TABLE executions ADD CONSTRAINT executions_reservation_id_fkey
  FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE RESTRICT;
ALTER TABLE executions ADD CONSTRAINT execution_reservation_environment
  CHECK (reservation_id IS NULL OR environment_id IS NOT NULL);
CREATE INDEX executions_reservation_id_idx ON executions(reservation_id);
