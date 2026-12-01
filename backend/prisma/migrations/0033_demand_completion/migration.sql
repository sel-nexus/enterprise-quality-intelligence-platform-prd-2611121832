-- Prevent reference-side edits from invalidating retained demand mappings.
CREATE FUNCTION demand_reverse_mapping_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME = 'applications' AND EXISTS (
   SELECT 1 FROM demands WHERE application_id=OLD.id AND segment_id<>NEW.segment_id
 ) THEN RAISE EXCEPTION 'Application move would invalidate demand' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME = 'demand_portfolios' AND EXISTS (
   SELECT 1 FROM demands WHERE portfolio_id=OLD.id AND segment_id<>NEW.segment_id
 ) THEN RAISE EXCEPTION 'Portfolio move would invalidate demand' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME = 'demand_teams' AND EXISTS (
   SELECT 1 FROM demands WHERE team_id=OLD.id AND portfolio_id<>NEW.portfolio_id
 ) THEN RAISE EXCEPTION 'Squad move would invalidate demand' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER demand_reverse_application BEFORE UPDATE OF segment_id ON applications FOR EACH ROW EXECUTE FUNCTION demand_reverse_mapping_guard();
CREATE TRIGGER demand_reverse_portfolio BEFORE UPDATE OF segment_id ON demand_portfolios FOR EACH ROW EXECUTE FUNCTION demand_reverse_mapping_guard();
CREATE TRIGGER demand_reverse_team BEFORE UPDATE OF portfolio_id ON demand_teams FOR EACH ROW EXECUTE FUNCTION demand_reverse_mapping_guard();
