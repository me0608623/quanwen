-- Install as postgres after the preview app has installed the monitoring views.
-- Reuse the existing, single-use wake ticket. No keep-alive traffic.
BEGIN;
DO $guard$
BEGIN
 IF current_user <> 'postgres' OR current_database() <> 'postgres'
   OR (SELECT project_ref FROM qw_preview.preview_identity) IS DISTINCT FROM 'ocjpoevqxedjglxarteh'
   OR to_regprocedure('qw_clock.dispatch()') IS NULL
   OR NOT has_table_privilege('qw_preview.preview_issues','SELECT')
   OR NOT has_table_privilege('qw_preview.preview_incidents','SELECT')
 THEN RAISE EXCEPTION 'Unexpected preview monitor database'; END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION qw_clock.monitor_due() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $sql$
 SELECT EXISTS (
   SELECT FROM qw_preview.preview_issues i FULL JOIN qw_preview.preview_incidents a USING(code)
   WHERE a.code IS NULL OR i.code IS NULL
 ) AND NOT EXISTS (SELECT FROM qw_clock.wakes WHERE requested_at>now()-interval '10 minutes')
$sql$;
CREATE OR REPLACE FUNCTION qw_clock.request_monitor() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
 IF pg_try_advisory_xact_lock(hashtext('quanwen-reminder-clock')) AND qw_clock.monitor_due() THEN
   PERFORM qw_clock.dispatch();
 END IF;
END;
$fn$;
REVOKE ALL ON FUNCTION qw_clock.monitor_due(), qw_clock.request_monitor()
 FROM PUBLIC, anon, authenticated, service_role, qw_preview_app;
SELECT cron.schedule('quanwen-preview-monitor','*/5 * * * *','SELECT qw_clock.request_monitor()');
COMMIT;
