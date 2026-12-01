-- Typed polymorphic checks are triggers, not fictitious composite foreign keys.
-- Rollback: drop triggers/functions and the added unique context index.
CREATE FUNCTION graph_reference_valid(n graph_nodes) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT (n.application_ref_id IS NOT NULL AND n.source_resource='applications' AND n.kind='Application' AND EXISTS(SELECT 1 FROM applications s WHERE s.id=n.application_ref_id AND s.id=n.application_id AND s.version=n.source_version)) OR
(n.api_service_id IS NOT NULL AND n.source_resource='applications' AND n.kind IN ('API','Service') AND EXISTS(SELECT 1 FROM api_services s WHERE n.kind=s.type AND s.id=n.api_service_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.requirement_id IS NOT NULL AND n.source_resource='repository' AND n.kind='Requirement' AND EXISTS(SELECT 1 FROM requirements s WHERE s.id=n.requirement_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.story_id IS NOT NULL AND n.source_resource='repository' AND n.kind='Story' AND EXISTS(SELECT 1 FROM stories s WHERE s.id=n.story_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.test_case_id IS NOT NULL AND n.source_resource='repository' AND n.kind='TestCase' AND EXISTS(SELECT 1 FROM test_cases s WHERE s.id=n.test_case_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.suite_id IS NOT NULL AND n.source_resource='repository' AND n.kind='Suite' AND EXISTS(SELECT 1 FROM test_suites s WHERE s.id=n.suite_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.execution_id IS NOT NULL AND n.source_resource='execution' AND n.kind='Execution' AND EXISTS(SELECT 1 FROM executions s WHERE s.id=n.execution_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.defect_id IS NOT NULL AND n.source_resource='repository' AND n.kind='Defect' AND EXISTS(SELECT 1 FROM defects s WHERE s.id=n.defect_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.data_set_id IS NOT NULL AND n.source_resource='testdata' AND n.kind='DataSet' AND EXISTS(SELECT 1 FROM datasets s WHERE s.id=n.data_set_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.release_id IS NOT NULL AND n.source_resource='releases' AND n.kind='Release' AND EXISTS(SELECT 1 FROM releases s WHERE s.id=n.release_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.deployment_id IS NOT NULL AND n.source_resource='production' AND n.kind='Deployment' AND EXISTS(SELECT 1 FROM deployments s WHERE s.id=n.deployment_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.incident_id IS NOT NULL AND n.source_resource='production' AND n.kind='Incident' AND EXISTS(SELECT 1 FROM post_deployment_events s WHERE s.id=n.incident_id AND s.application_id=n.application_id AND s.version=n.source_version AND s.kind='Incident')) OR
(n.policy_id IS NOT NULL AND n.source_resource='governance' AND n.kind='Policy' AND EXISTS(SELECT 1 FROM procedures s WHERE s.id=n.policy_id AND s.application_id=n.application_id AND s.version=n.source_version)) OR
(n.environment_id IS NOT NULL AND n.kind='Environment' AND n.source_resource='environments' AND EXISTS(SELECT 1 FROM environments s JOIN application_environments m ON m.environment_id=s.id WHERE s.id=n.environment_id AND m.application_id=n.application_id AND s.version=n.source_version)) OR
(n.context_id IS NOT NULL AND n.source_resource='applications' AND EXISTS(SELECT 1 FROM graph_contexts s WHERE s.id=n.context_id AND s.application_id=n.application_id AND s.kind=n.kind AND s.version=n.source_version)) OR
(n.person_id IS NOT NULL AND n.kind='People' AND n.source_resource='applications' AND EXISTS(SELECT 1 FROM users s JOIN user_scopes u ON u.user_id=s.id JOIN applications a ON a.id=n.application_id WHERE s.id=n.person_id AND s.status='Active' AND s.version=n.source_version AND u.segment_id=a.segment_id AND (u.application_id IS NULL OR u.application_id=a.id)));
$$;
CREATE FUNCTION graph_reference_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT graph_reference_valid(NEW) THEN RAISE EXCEPTION 'Invalid, stale or misowned graph reference' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER graph_reference_guard BEFORE INSERT OR UPDATE ON graph_nodes FOR EACH ROW EXECUTE FUNCTION graph_reference_guard();
CREATE UNIQUE INDEX graph_nodes_context_application_kind_key ON graph_nodes(context_id,application_id,kind);
