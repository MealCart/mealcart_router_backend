-- Pause notification workers and group edits during cutover. Run before deploying the new backend.
BEGIN;
SELECT pg_advisory_xact_lock(740321,2);
CREATE TABLE IF NOT EXISTS mealcart_customer_settings (
 user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
 notifications_enabled boolean NOT NULL DEFAULT false,
 sms_enabled boolean NOT NULL DEFAULT true,
 email_enabled boolean NOT NULL DEFAULT true,
 record_temperature boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 migrated_from_group_id text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mealcart_customer_templates (
 user_id integer NOT NULL REFERENCES mealcart_customer_settings(user_id) ON DELETE CASCADE,
 template_id varchar(40) NOT NULL REFERENCES mealcart_message_templates(id) ON DELETE RESTRICT,
 PRIMARY KEY(user_id,template_id)
);
CREATE INDEX IF NOT EXISTS customer_template_lookup ON mealcart_customer_templates(template_id,user_id);
CREATE TABLE IF NOT EXISTS mealcart_direct_customer_migration (
 id integer PRIMARY KEY CHECK(id=1),completed_at timestamptz NOT NULL DEFAULT now()
);
-- Copy only newly inserted settings. Only the first cutover inherits old groups.
-- Future customers start disabled/unconfigured and never depend on a group.
CREATE TEMP TABLE new_customer_settings ON COMMIT DROP AS
 SELECT u.id AS user_id,
 CASE WHEN NOT EXISTS(SELECT 1 FROM mealcart_direct_customer_migration WHERE id=1) THEN COALESCE(g.status='Active',false) ELSE false END AS notifications_enabled,
 CASE WHEN NOT EXISTS(SELECT 1 FROM mealcart_direct_customer_migration WHERE id=1) THEN COALESCE(g.status='Active' AND g.record_temperature,false) ELSE false END AS record_temperature,
 CASE WHEN NOT EXISTS(SELECT 1 FROM mealcart_direct_customer_migration WHERE id=1) THEN g.id ELSE NULL END AS migrated_from_group_id
 FROM users u LEFT JOIN mealcart_group_members m ON m.user_id=u.id
 LEFT JOIN mealcart_customer_groups g ON g.id=COALESCE(m.group_id,u.group_id)
 WHERE u.role='customer' AND NOT EXISTS(SELECT 1 FROM mealcart_customer_settings s WHERE s.user_id=u.id);
INSERT INTO mealcart_customer_settings(user_id,notifications_enabled,record_temperature,migrated_from_group_id)
 SELECT user_id,notifications_enabled,record_temperature,migrated_from_group_id FROM new_customer_settings
 ON CONFLICT(user_id) DO NOTHING;
INSERT INTO mealcart_customer_templates(user_id,template_id)
 SELECT n.user_id,t.template_id FROM new_customer_settings n
 JOIN mealcart_group_templates t ON t.group_id=n.migrated_from_group_id
 ON CONFLICT DO NOTHING;
-- New outbox rows identify the customer directly. Keep every old group value as audit history.
ALTER TABLE mealcart_delivery_messages ALTER COLUMN group_id DROP NOT NULL;
INSERT INTO mealcart_direct_customer_migration(id) VALUES(1) ON CONFLICT DO NOTHING;
COMMIT;
