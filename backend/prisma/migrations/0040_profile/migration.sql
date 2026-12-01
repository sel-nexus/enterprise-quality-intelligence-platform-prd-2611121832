BEGIN;
ALTER TABLE users ADD COLUMN contact_email text NOT NULL DEFAULT '', ADD COLUMN contact_phone text NOT NULL DEFAULT '';
CREATE TABLE user_preferences (user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT, settings jsonb NOT NULL DEFAULT '{}', version integer NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), CHECK(jsonb_typeof(settings)='object'));
CREATE TABLE bookmarks (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, name text NOT NULL CHECK(length(name) BETWEEN 1 AND 100), path text NOT NULL CHECK(length(path) BETWEEN 1 AND 1500 AND path ~ '^/[a-z-]+(\?.*)?$'), segment_id uuid REFERENCES segments(id) ON DELETE RESTRICT, application_id uuid REFERENCES applications(id) ON DELETE RESTRICT, version integer NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,path));
CREATE INDEX bookmarks_segment_id_idx ON bookmarks(segment_id);
CREATE INDEX bookmarks_application_id_idx ON bookmarks(application_id);
COMMIT;
