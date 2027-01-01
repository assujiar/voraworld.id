-- Web push for administrators: one row per browser or Home Screen app that asked for notifications.
-- The endpoint is a capability address (whoever knows it and the VAPID key can notify that device), so the table is closed like every other.
-- The VAPID key pair is made by the application on first use and kept in app_secrets ('push_vapid').
CREATE TABLE admin_push_devices (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (length(endpoint) BETWEEN 20 AND 1000),
  p256dh text NOT NULL CHECK (length(p256dh) BETWEEN 80 AND 100),
  auth text NOT NULL CHECK (length(auth) BETWEEN 20 AND 40),
  label text NOT NULL DEFAULT '' CHECK (length(label) <= 80),
  muted text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  last_error text NOT NULL DEFAULT ''
);
CREATE INDEX admin_push_devices_user ON admin_push_devices(user_id);
ALTER TABLE admin_push_devices ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON admin_push_devices FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON admin_push_devices FROM authenticated; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN GRANT SELECT,INSERT,UPDATE,DELETE ON admin_push_devices TO service_role; END IF;
END $$;
