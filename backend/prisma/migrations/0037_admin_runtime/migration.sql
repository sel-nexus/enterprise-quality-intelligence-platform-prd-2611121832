-- Preserve applied administration migration and historical delivery evidence.
CREATE TABLE admin_notification_templates (
 id uuid PRIMARY KEY, trigger text NOT NULL UNIQUE,
 enabled boolean NOT NULL DEFAULT true,
 channels text[] NOT NULL CHECK (cardinality(channels) BETWEEN 1 AND 4 AND channels <@ ARRAY['InApp','Email','Microsoft Teams','Slack']::text[]),
 message text NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
 version integer NOT NULL DEFAULT 1 CHECK (version > 0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE notifications ADD COLUMN message text NOT NULL DEFAULT '', ADD COLUMN template_version integer;
