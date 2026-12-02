BEGIN;
CREATE TABLE IF NOT EXISTS mealcart_vehicle_checks(
 id uuid PRIMARY KEY,driver_id text NOT NULL,driver_name text NOT NULL,
 check_date date NOT NULL,phase text NOT NULL CHECK(phase IN ('start','end')),
 vehicle_registration text NOT NULL,signer_name text NOT NULL,signature_url text NOT NULL,
 answers jsonb NOT NULL CHECK(jsonb_typeof(answers)='array'),
 recorded_at timestamptz NOT NULL,received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(driver_id,check_date,phase)
);
CREATE TABLE IF NOT EXISTS mealcart_vehicle_check_routes(
 check_id uuid NOT NULL REFERENCES mealcart_vehicle_checks(id) ON DELETE RESTRICT,
 plan_id text NOT NULL,plan_created_at timestamptz NOT NULL,route_snapshot jsonb NOT NULL,
 PRIMARY KEY(check_id,plan_id,plan_created_at)
);
CREATE INDEX IF NOT EXISTS vehicle_check_route_lookup ON mealcart_vehicle_check_routes(plan_id,plan_created_at);
CREATE INDEX IF NOT EXISTS vehicle_check_day_lookup ON mealcart_vehicle_checks(check_date,driver_id);
CREATE TABLE IF NOT EXISTS mealcart_vehicle_check_media(
 id uuid PRIMARY KEY,check_id uuid NOT NULL REFERENCES mealcart_vehicle_checks(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('photo','signature')),filename text NOT NULL,mime_type text NOT NULL
);
CREATE OR REPLACE FUNCTION mealcart_immutable_vehicle_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Vehicle check reports, route links and media references are permanent records'; END;$$;
DROP TRIGGER IF EXISTS immutable_vehicle_check ON mealcart_vehicle_checks;
CREATE TRIGGER immutable_vehicle_check BEFORE UPDATE OR DELETE ON mealcart_vehicle_checks FOR EACH ROW EXECUTE FUNCTION mealcart_immutable_vehicle_report();
DROP TRIGGER IF EXISTS immutable_vehicle_check_route ON mealcart_vehicle_check_routes;
CREATE TRIGGER immutable_vehicle_check_route BEFORE UPDATE OR DELETE ON mealcart_vehicle_check_routes FOR EACH ROW EXECUTE FUNCTION mealcart_immutable_vehicle_report();
DROP TRIGGER IF EXISTS immutable_vehicle_check_media ON mealcart_vehicle_check_media;
CREATE TRIGGER immutable_vehicle_check_media BEFORE UPDATE OR DELETE ON mealcart_vehicle_check_media FOR EACH ROW EXECUTE FUNCTION mealcart_immutable_vehicle_report();
CREATE OR REPLACE FUNCTION mealcart_keep_recorded_route() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(OLD.stop_arrivals,'[]'::jsonb)) s WHERE s->>'stopId'<>'__DEPOT__' AND s->>'status' IN ('Completed','Failed','Skipped'))
 OR EXISTS(SELECT 1 FROM mealcart_vehicle_check_routes WHERE plan_id=OLD.public_id AND plan_created_at=OLD.created_at::timestamptz)
 OR EXISTS(SELECT 1 FROM mealcart_route_execution WHERE plan_id=OLD.public_id AND plan_created_at=OLD.created_at::timestamptz AND started_at IS NOT NULL)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Recorded routes and vehicle-check history cannot be deleted'; END IF;
 RETURN OLD;
END;$$;
DROP TRIGGER IF EXISTS keep_recorded_route ON route_plans;
CREATE TRIGGER keep_recorded_route BEFORE DELETE ON route_plans FOR EACH ROW EXECUTE FUNCTION mealcart_keep_recorded_route();
COMMIT;
