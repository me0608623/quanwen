-- Run explicitly as postgres on the isolated Supabase preview. Never on app startup.
BEGIN;
DO $guard$
BEGIN
  IF current_user <> 'postgres' OR current_database() <> 'postgres'
    OR (SELECT project_ref FROM qw_preview.preview_identity) IS DISTINCT FROM 'ocjpoevqxedjglxarteh'
  THEN RAISE EXCEPTION 'Unexpected reminder clock database'; END IF;
END;
$guard$;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS qw_clock AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA qw_clock FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA qw_clock TO qw_preview_app;

CREATE TABLE IF NOT EXISTS qw_clock.wakes (
  ticket_hash text PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  net_id bigint NOT NULL,
  used_at timestamptz,
  finished_at timestamptz
);
REVOKE ALL ON qw_clock.wakes FROM PUBLIC, anon, authenticated, service_role, qw_preview_app;
GRANT SELECT(ticket_hash,requested_at,used_at), UPDATE(used_at,finished_at) ON qw_clock.wakes TO qw_preview_app;

-- One optional admin-created probe per mailbox. No recipient is stored here.
CREATE TABLE IF NOT EXISTS qw_clock.mail_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_hash text NOT NULL UNIQUE CHECK (target_hash ~ '^[a-f0-9]{64}$'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  attempted_at timestamptz,
  provider_status integer
);
REVOKE ALL ON qw_clock.mail_checks FROM PUBLIC, anon, authenticated, service_role, qw_preview_app;
GRANT SELECT(id,target_hash,requested_at,attempted_at), UPDATE(attempted_at,provider_status)
  ON qw_clock.mail_checks TO qw_preview_app;

-- Only ask Render to recheck near a due reminder. No answers, destinations or
-- user identifiers leave the database. The application still validates scope,
-- submission, consent and receipt ownership before claiming a delivery.
CREATE OR REPLACE FUNCTION qw_clock.has_due() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $sql$
  WITH candidates AS (
    SELECT f.owner_hash, f.survey_id, f.updated_at, f.reminded_at, f.reminded_until,
      least(f.expires_at,s.auto_close_at,s.expires_at) AS deadline,
      coalesce(p.lead_minutes,d.lead_minutes) AS lead,
      coalesce(p.repeat_minutes,d.repeat_minutes) AS freq,
      coalesce(p.in_app,false) AS in_app,
      CASE WHEN p.email AND u.email_verified AND NOT u.email_opt_out
        AND p.email_target=encode(sha256(convert_to(u.email,'UTF8')),'hex') THEN p.email_target END AS email,
      d.endpoint_hash AS push
    FROM qw_preview.fill_drafts f
    JOIN qw_preview.surveys s ON s.id=f.survey_id
    LEFT JOIN qw_preview.draft_reminder_settings p ON p.owner_hash=f.owner_hash
    LEFT JOIN qw_preview.users u ON u.id=p.user_id
    LEFT JOIN qw_preview.draft_push_devices d ON d.owner_hash=f.owner_hash AND d.enabled
    WHERE f.payload IS NOT NULL AND s.status='published' AND s.external_url IS NULL
      AND s.completed_count < least(s.target_count,s.auto_close_after_n)
      AND ((p.enabled AND u.deleted_at IS NULL AND u.status='active' AND NOT EXISTS (
        SELECT 1 FROM qw_preview.survey_responses r WHERE r.survey_id=s.id AND r.respondent_id=u.id))
        OR (p.user_id IS NULL AND d.user_id IS NULL AND d.enabled))
  ), approaching AS (
    SELECT *,floor(extract(epoch FROM deadline)*1000)::bigint AS ms,
      greatest(updated_at,deadline-lead*interval '1 minute') AS first_due
    FROM candidates WHERE deadline>now() AND deadline<=now()+lead*interval '1 minute'+interval '2 minutes'
  ), due AS (
    SELECT CASE WHEN reminded_until IS DISTINCT FROM ms THEN first_due
      WHEN freq>0 THEN greatest(first_due,reminded_at+freq*interval '1 minute') END AS at_time
    FROM approaching WHERE in_app
    UNION ALL
    SELECT CASE WHEN r.event_id IS NULL THEN a.first_due
      WHEN r.state='retry' AND r.target_hash=m.target THEN greatest(a.first_due,r.retry_at)
      WHEN r.state='sending' THEN r.attempted_at+interval '5 minutes'
      WHEN r.state IN ('accepted','failed') AND a.freq>0 THEN greatest(a.first_due,r.attempted_at+a.freq*interval '1 minute')
      END
    FROM approaching a CROSS JOIN LATERAL (VALUES ('email',a.email),('push',a.push)) AS m(channel,target)
    LEFT JOIN qw_preview.draft_delivery_receipts r ON r.owner_hash=a.owner_hash AND r.survey_id=a.survey_id
      AND r.deadline=a.ms AND r.channel=m.channel
    WHERE m.target IS NOT NULL
  )
  SELECT EXISTS(SELECT 1 FROM due WHERE at_time<=now()+interval '2 minutes'
    -- If an obsolete revision was skipped by a successful run after its due
    -- time, do not keep the service awake for that same revision.
    AND NOT EXISTS (SELECT FROM qw_clock.wakes WHERE finished_at IS NOT NULL AND used_at>=at_time))
$sql$;

CREATE OR REPLACE FUNCTION qw_clock.dispatch() RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  ticket text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  request_id bigint;
BEGIN
  SELECT net.http_post(
    url := 'https://quanwen-api-survey-preview.onrender.com/internal/draft-reminders/run',
    headers := jsonb_build_object('Content-Type','application/json','x-qw-wake',ticket),
    body := '{}'::jsonb, timeout_milliseconds := 120000
  ) INTO request_id;
  INSERT INTO qw_clock.wakes(ticket_hash,net_id)
    VALUES(encode(sha256(convert_to(ticket,'UTF8')),'hex'),request_id);
  RETURN request_id;
END;
$fn$;

CREATE OR REPLACE FUNCTION qw_clock.request_due() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('quanwen-reminder-clock')) THEN RETURN; END IF;
  DELETE FROM qw_clock.wakes WHERE requested_at < now()-interval '1 day';
  IF NOT EXISTS (SELECT FROM qw_clock.wakes WHERE requested_at > now()-interval '110 seconds')
    AND qw_clock.has_due() THEN
    PERFORM qw_clock.dispatch();
  END IF;
END;
$fn$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qw_clock FROM PUBLIC, anon, authenticated, service_role, qw_preview_app;
SELECT cron.schedule('quanwen-preview-draft-reminders','* * * * *','SELECT qw_clock.request_due()');
COMMIT;
