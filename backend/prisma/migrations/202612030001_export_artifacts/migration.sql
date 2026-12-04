-- Separate private bytes from public metadata and immutable transition history.
CREATE TABLE report_export_artifacts (
 export_id uuid PRIMARY KEY REFERENCES report_exports(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 bytes bytea NOT NULL,
 CONSTRAINT report_artifact_size CHECK (octet_length(bytes) BETWEEN 1 AND 20971520)
);
REVOKE ALL ON report_export_artifacts FROM PUBLIC;
