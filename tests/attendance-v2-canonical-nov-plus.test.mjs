import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';

import {
  buildDailyCanonicalDaySet,
  projectedPayrollKilometers,
  projectedPayrollPublicTransportCost,
} from '../frontend/src/attendance-travel-payroll-exclusivity.js';
import { buildAdminAttendanceTotals } from '../frontend/src/admin-attendance-totals.js';
import { buildCorrectedAttendanceWorkbook } from '../frontend/src/screens/attendance-control.js';
import { buildMaofDailyExcelRows, summarizeFinanceAttendance } from '../frontend/src/screens/finance-attendance-summary.js';
import { snapshotAttendanceRow } from '../frontend/src/screens/payroll-control-finish.js';
import { exportMonthToExcel } from '../attendance/src/services/excel.service.js';

const PG_BIN = '/usr/lib/postgresql/16/bin';
const INSTRUCTOR_UID = '11111111-1111-4111-8111-111111111111';
const MANAGER_UID = '22222222-2222-4222-8222-222222222222';
const ADMIN_UID = '33333333-3333-4333-8333-333333333333';

const readRepoFile = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

let tmpRoot = '';
let pgDataDir = '';
let pgPort = 0;
let pgAvailable = false;

function psql(sqlText, actorUid = ADMIN_UID) {
  const fullSql = `SET request.jwt.claim.sub = '${actorUid}';\n${sqlText}`;
  return execFileSync(
    `${PG_BIN}/psql`,
    ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', 'av2_canonical_test', '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'],
    { input: fullSql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  ).trim();
}

function psqlExpectError(sqlText, actorUid = ADMIN_UID) {
  const fullSql = `SET request.jwt.claim.sub = '${actorUid}';\n${sqlText}`;
  const res = spawnSync(
    `${PG_BIN}/psql`,
    ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', 'av2_canonical_test', '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'],
    { input: fullSql, encoding: 'utf8' },
  );
  assert.notEqual(res.status, 0, 'Expected SQL statement to raise an error');
  return `${res.stderr || ''}\n${res.stdout || ''}`;
}

function buildBootstrapSql() {
  return `
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE SCHEMA IF NOT EXISTS private;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END $$;

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;

    CREATE TABLE public.users (
      emp_id bigint,
      auth_user_id uuid PRIMARY KEY,
      is_active boolean DEFAULT true,
      role text,
      full_name text,
      name text,
      username text
    );

    CREATE TABLE public.contacts_instructors (
      emp_id bigint PRIMARY KEY,
      full_name text,
      employment_type text,
      direct_manager text,
      address text
    );

    CREATE TABLE public.schools (
      id bigint PRIMARY KEY,
      institution_address text,
      mailing_address text,
      route_verified_address text
    );

    CREATE TABLE public.attendance_records (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      emp_id bigint NOT NULL,
      report_date date NOT NULL,
      start_time time,
      end_time time,
      total_hours numeric,
      activity_type text,
      activity_name_snapshot text,
      program_name text,
      program_name_snapshot text,
      authority_id bigint,
      authority_name_snapshot text,
      school_id bigint,
      school_name_snapshot text,
      semel_mosad bigint,
      roundtrip_km numeric DEFAULT 0,
      public_transport boolean DEFAULT false,
      public_transport_cost numeric DEFAULT 0,
      expenses numeric DEFAULT 0,
      expense_details text,
      notes text,
      activity_row_id text,
      activity_id bigint,
      activity_no text,
      activity_season text,
      meeting_no integer,
      course_dashboard_sources jsonb DEFAULT '[]'::jsonb,
      generation_kind text,
      source_attendance_record_id uuid REFERENCES public.attendance_records(id) ON DELETE CASCADE,
      destination_address_snapshot text,
      training_mode text,
      training_schedule_id uuid,
      operation_meeting_mode text,
      cancellation_before_minutes integer,
      cancellation_after_minutes integer,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now()
    );
    CREATE UNIQUE INDEX one_generated ON public.attendance_records(source_attendance_record_id)
      WHERE generation_kind = 'travel_time_cancellation';
    CREATE UNIQUE INDEX one_daily ON public.attendance_records(source_attendance_record_id)
      WHERE generation_kind = 'daily_travel_cancellation';

    CREATE TABLE public.attendance_record_attachments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      record_id uuid REFERENCES public.attendance_records(id) ON DELETE CASCADE,
      file_name text,
      storage_path text,
      file_type text,
      file_size bigint
    );

    CREATE TABLE public.attendance_record_correction_audit (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      record_id uuid,
      emp_id bigint,
      month_key text,
      actor_user_id uuid,
      actor_name text,
      reason text,
      before_json jsonb,
      after_json jsonb,
      created_at timestamptz DEFAULT now()
    );

    CREATE TABLE public.attendance_travel_compensations (
      source_attendance_record_id uuid PRIMARY KEY REFERENCES public.attendance_records(id) ON DELETE CASCADE,
      emp_id bigint,
      calculation_status text DEFAULT 'pending',
      route_context_fingerprint text,
      origin_entity_key text,
      destination_entity_key text,
      outbound_travel_minutes integer,
      return_travel_minutes integer,
      calculated_cancellation_minutes integer,
      final_cancellation_minutes integer,
      manually_overridden boolean DEFAULT false,
      override_by uuid,
      override_at timestamptz,
      generated_attendance_record_id uuid,
      failure_code text,
      calculated_at timestamptz,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now(),
      reported_outbound_minutes integer,
      reported_return_minutes integer,
      reported_at timestamptz,
      reported_by uuid,
      system_distance_km numeric,
      review_status text DEFAULT 'none',
      approved_cancellation_minutes integer,
      review_by uuid,
      review_at timestamptz,
      review_note text
    );

    CREATE TABLE public.attendance_travel_compensation_events (
      source_attendance_record_id uuid,
      emp_id bigint,
      event_type text,
      actor_user_id uuid,
      actor_role text,
      before_json jsonb,
      after_json jsonb,
      note text
    );

    CREATE TABLE public.attendance_daily_travel_reports (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      emp_id bigint NOT NULL,
      travel_date date NOT NULL,
      legs jsonb DEFAULT '[]'::jsonb,
      no_travel boolean DEFAULT false,
      total_km numeric,
      cancellation_minutes integer,
      review_status text DEFAULT 'pending_review',
      approved_km numeric,
      approved_cancellation_minutes integer,
      review_by uuid,
      review_at timestamptz,
      review_note text,
      reported_at timestamptz DEFAULT now(),
      reported_by uuid,
      updated_at timestamptz DEFAULT now(),
      public_transport_cost numeric DEFAULT 0,
      approved_public_transport_cost numeric,
      context_fingerprint text,
      UNIQUE (emp_id, travel_date)
    );

    CREATE TABLE public.attendance_daily_travel_audit (
      id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      emp_id bigint,
      travel_date date,
      previous_status text,
      previous_approved_km numeric,
      previous_approved_cancellation_minutes integer,
      reason text,
      actor uuid,
      changed_at timestamptz DEFAULT now(),
      previous_approved_public_transport_cost numeric
    );

    CREATE TABLE public.attendance_travel_payroll_resolutions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      emp_id bigint,
      travel_date date,
      component text,
      resolution text,
      approved_amount numeric,
      resolved_by uuid,
      resolved_at timestamptz DEFAULT now()
    );

    CREATE TABLE public.attendance_expense_reports (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      emp_id bigint NOT NULL,
      expense_date date NOT NULL,
      amount numeric DEFAULT 0,
      details text,
      review_status text DEFAULT 'pending_review',
      approved_amount numeric,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now()
    );

    CREATE TABLE public.attendance_expense_attachments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      expense_id uuid REFERENCES public.attendance_expense_reports(id) ON DELETE CASCADE,
      file_name text,
      storage_path text,
      file_type text,
      file_size bigint
    );

    CREATE TABLE public.attendance_month_approvals (
      emp_id bigint NOT NULL,
      month_key text NOT NULL,
      status text DEFAULT 'open',
      submitted_at timestamptz,
      submitted_by_name text,
      submitted_on_behalf boolean DEFAULT false,
      submitted_on_behalf_by_user_id uuid,
      submitted_on_behalf_by_name text,
      submitted_on_behalf_reason text,
      submitted_on_behalf_at timestamptz,
      manager_approved_at timestamptz,
      manager_approved_by_user_id uuid,
      manager_approved_by_name text,
      manager_pdf_sharepoint_url text,
      manager_pdf_sharepoint_item_id text,
      manager_pdf_file_name text,
      manager_pdf_version integer DEFAULT 0,
      manager_approved_snapshot jsonb,
      payroll_hold boolean DEFAULT false,
      payroll_hold_reason text,
      payroll_hold_at timestamptz,
      payroll_hold_by_user_id uuid,
      updated_at timestamptz DEFAULT now(),
      PRIMARY KEY (emp_id, month_key)
    );

    CREATE TABLE public.attendance_manager_record_reviews (
      record_id uuid PRIMARY KEY REFERENCES public.attendance_records(id) ON DELETE CASCADE,
      emp_id bigint,
      status text,
      approved_record_updated_at timestamptz,
      approved_at timestamptz DEFAULT now()
    );

    CREATE TABLE public.payroll_control_approvals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id text NOT NULL,
      month_key text NOT NULL,
      approved_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now(),
      UNIQUE (employee_id, month_key)
    );

    CREATE TABLE private.attendance_manager_record_deletions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      record_id uuid,
      employee_id bigint,
      report_date date,
      deleted_by uuid,
      snapshot jsonb,
      deleted_at timestamptz DEFAULT now()
    );

    CREATE OR REPLACE FUNCTION public.app_current_role()
    RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT lower(btrim(coalesce(role, '')))
      FROM public.users
      WHERE auth_user_id = auth.uid() AND is_active = true
      LIMIT 1;
    $$;

    CREATE OR REPLACE FUNCTION public.attendance_manager_can_review_employee(p_emp_id bigint)
    RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
    DECLARE
      v_role text;
      v_name text;
      v_manager text;
    BEGIN
      SELECT lower(btrim(coalesce(role, ''))),
             coalesce(nullif(btrim(full_name), ''), nullif(btrim(name), ''), nullif(btrim(username), ''), '')
      INTO v_role, v_name
      FROM public.users
      WHERE auth_user_id = auth.uid() AND is_active = true
      LIMIT 1;

      IF v_role IN ('admin', 'operation_manager', 'finance') THEN RETURN true; END IF;
      IF v_role NOT IN ('activities_manager', 'manager', 'instructor_manager') THEN RETURN false; END IF;
      SELECT direct_manager INTO v_manager FROM public.contacts_instructors WHERE emp_id = p_emp_id LIMIT 1;
      RETURN nullif(btrim(v_name), '') IS NOT NULL
        AND nullif(btrim(v_manager), '') IS NOT NULL
        AND lower(btrim(v_name)) = lower(btrim(v_manager));
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.av2_attendance_month_is_closed(p_emp_id bigint, p_date date)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.attendance_month_approvals
        WHERE emp_id = p_emp_id AND month_key = to_char(p_date, 'YYYY-MM')
          AND (status = 'locked' OR manager_approved_at IS NOT NULL)
      ) OR EXISTS (
        SELECT 1 FROM public.payroll_control_approvals
        WHERE employee_id = p_emp_id::text AND month_key = to_char(p_date, 'YYYY-MM')
      );
    $$;

    CREATE OR REPLACE FUNCTION public.av2_can_write_month(p_date date)
    RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

    CREATE OR REPLACE FUNCTION public.attendance_manager_month_allows_mutation(p_emp_id bigint, p_date date)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT NOT public.av2_attendance_month_is_closed(p_emp_id, p_date);
    $$;

    CREATE OR REPLACE FUNCTION public.av2_attendance_travel_context(p_source_id uuid, p_actor_uid uuid)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT jsonb_build_object('eligible', false, 'fingerprint', '');
    $$;

    CREATE OR REPLACE FUNCTION private.av2_daily_travel_context_fingerprint(p_emp_id bigint, p_date date)
    RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT md5(coalesce(jsonb_agg(jsonb_build_array(
        a.id, a.emp_id, a.report_date, a.start_time, a.end_time, a.activity_type,
        a.activity_name_snapshot, a.school_id, a.school_name_snapshot,
        a.authority_id, a.authority_name_snapshot, a.destination_address_snapshot,
        a.training_mode, a.operation_meeting_mode,
        CASE WHEN nullif(btrim(a.destination_address_snapshot), '') IS NULL
             THEN s.route_verified_address ELSE NULL END
      ) ORDER BY a.start_time, a.id)::text, '[]'))
      FROM public.attendance_records a
      LEFT JOIN public.schools s ON s.id = a.school_id
      WHERE a.emp_id = p_emp_id AND a.report_date = p_date AND a.generation_kind IS NULL
        AND a.activity_type NOT IN ('זום', 'ביטול זמן')
        AND coalesce(a.training_mode, 'physical') <> 'online'
        AND coalesce(a.operation_meeting_mode, 'physical') <> 'online';
    $$;

    CREATE OR REPLACE FUNCTION public.av2_daily_travel_route_matches(p_emp_id bigint, p_date date, p_legs jsonb)
    RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
    DECLARE v_ids text[]; v_n integer; v_i integer; v_leg jsonb;
    BEGIN
      IF p_legs IS NULL OR jsonb_typeof(p_legs) <> 'array' THEN RETURN false; END IF;
      SELECT array_agg(a.id::text ORDER BY a.start_time, a.id) INTO v_ids
      FROM public.attendance_records a
      WHERE a.emp_id = p_emp_id AND a.report_date = p_date AND a.generation_kind IS NULL
        AND a.activity_type NOT IN ('זום', 'ביטול זמן')
        AND coalesce(a.training_mode::text, 'physical') <> 'online'
        AND coalesce(a.operation_meeting_mode, 'physical') <> 'online';
      v_n := coalesce(cardinality(v_ids), 0);
      IF v_n = 0 OR jsonb_array_length(p_legs) <> v_n + 1 THEN RETURN false; END IF;
      FOR v_i IN 0..v_n LOOP
        v_leg := p_legs->v_i;
        IF v_i = 0 THEN
          IF v_leg->>'kind' <> 'outbound' OR v_leg->>'toRecordId' IS DISTINCT FROM v_ids[1]
            OR v_leg->>'fromRecordId' IS NOT NULL THEN RETURN false; END IF;
        ELSIF v_i = v_n THEN
          IF v_leg->>'kind' <> 'return' OR v_leg->>'fromRecordId' IS DISTINCT FROM v_ids[v_n]
            OR v_leg->>'toRecordId' IS NOT NULL THEN RETURN false; END IF;
        ELSE
          IF v_leg->>'kind' <> 'between'
            OR v_leg->>'fromRecordId' IS DISTINCT FROM v_ids[v_i]
            OR v_leg->>'toRecordId' IS DISTINCT FROM v_ids[v_i+1] THEN RETURN false; END IF;
        END IF;
      END LOOP;
      RETURN true;
    END;
    $$;

    CREATE OR REPLACE FUNCTION private.attendance_daily_travel_can_signoff(r public.attendance_daily_travel_reports)
    RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
      SELECT CASE
        WHEN r.review_status IN ('approved', 'corrected', 'rejected')
             AND (r.review_at IS NULL OR r.reported_at IS NULL OR r.reported_at > r.review_at)
          THEN false
        WHEN r.review_status = 'rejected' THEN
          r.context_fingerprint IS NULL
          OR r.context_fingerprint IS NOT DISTINCT FROM private.av2_daily_travel_context_fingerprint(r.emp_id, r.travel_date)
        WHEN r.review_status = 'approved' THEN
          (r.no_travel IS TRUE OR public.av2_daily_travel_route_matches(r.emp_id, r.travel_date, r.legs))
          AND (r.context_fingerprint IS NULL
               OR r.context_fingerprint IS NOT DISTINCT FROM private.av2_daily_travel_context_fingerprint(r.emp_id, r.travel_date))
        WHEN r.review_status = 'corrected' THEN
          (r.no_travel IS TRUE OR public.av2_daily_travel_route_matches(r.emp_id, r.travel_date, r.legs))
          OR (r.context_fingerprint IS NOT NULL
              AND r.context_fingerprint IS NOT DISTINCT FROM private.av2_daily_travel_context_fingerprint(r.emp_id, r.travel_date))
        ELSE false
      END;
    $$;

    CREATE OR REPLACE FUNCTION public.av2_travel_cancellation_minutes(p_outbound integer, p_return integer)
    RETURNS integer LANGUAGE sql IMMUTABLE AS $$
      SELECT greatest(0, coalesce(p_outbound, 0) - 45) + greatest(0, coalesce(p_return, 0) - 45);
    $$;

    CREATE OR REPLACE FUNCTION public.av2_travel_compensation_snapshot(p_row public.attendance_travel_compensations)
    RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object(
        'calculation_status', p_row.calculation_status,
        'review_status', p_row.review_status,
        'approved_cancellation_minutes', p_row.approved_cancellation_minutes,
        'final_cancellation_minutes', p_row.final_cancellation_minutes
      );
    $$;

    CREATE OR REPLACE FUNCTION public.av2_append_travel_compensation_event(
      p_source_id uuid, p_emp_id bigint, p_event_type text, p_before jsonb, p_after jsonb, p_note text DEFAULT NULL
    ) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      INSERT INTO public.attendance_travel_compensation_events(
        source_attendance_record_id, emp_id, event_type, actor_user_id, actor_role, before_json, after_json, note
      ) VALUES (p_source_id, p_emp_id, p_event_type, auth.uid(), public.app_current_role(), coalesce(p_before, '{}'::jsonb), coalesce(p_after, '{}'::jsonb), p_note);
    $$;
  `;
}

before(async () => {
  try {
    execFileSync(`${PG_BIN}/psql`, ['--version'], { stdio: 'ignore' });
  } catch {
    return;
  }
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'av2-pg16-'));
  pgDataDir = path.join(tmpRoot, 'data');
  pgPort = await findFreePort();

  execFileSync(`${PG_BIN}/initdb`, ['-D', pgDataDir, '-U', 'postgres', '-A', 'trust'], { stdio: 'pipe' });
  execFileSync(
    `${PG_BIN}/pg_ctl`,
    ['-D', pgDataDir, '-l', path.join(tmpRoot, 'pg.log'), '-o', `-p ${pgPort} -h 127.0.0.1 -k ${tmpRoot}`, 'start'],
    { stdio: 'pipe' },
  );
  execFileSync(`${PG_BIN}/createdb`, ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', 'av2_canonical_test'], { stdio: 'pipe' });

  const systemicBToE = readRepoFile('supabase/migrations/20261105013000_attendance_systemic_b_through_e.sql');
  const doubleCancelMatch = systemicBToE.match(/create or replace function public\.av2_month_has_double_cancellation[\s\S]*?\$\$;/i);
  assert.ok(doubleCancelMatch, 'Expected av2_month_has_double_cancellation definition');

  const deleteMig = readRepoFile('supabase/migrations/20261203141746_attendance_delete_no_return_and_duplicate_guard.sql');
  const deleteFnMatch = deleteMig.match(/CREATE OR REPLACE FUNCTION public\.delete_manager_attendance_record[\s\S]*?\$function\$;/);
  const afterDeleteFnMatch = deleteMig.match(/CREATE OR REPLACE FUNCTION public\.av2_mark_daily_travel_after_attendance_delete[\s\S]*?\$function\$;/);
  assert.ok(deleteFnMatch && afterDeleteFnMatch, 'Expected manager delete functions');

  psql(buildBootstrapSql());
  psql(doubleCancelMatch[0]);
  psql(deleteFnMatch[0]);
  psql(afterDeleteFnMatch[0]);
  psql(`
    DROP TRIGGER IF EXISTS av2_mark_daily_travel_after_attendance_delete ON public.attendance_records;
    CREATE TRIGGER av2_mark_daily_travel_after_attendance_delete
      AFTER DELETE ON public.attendance_records
      FOR EACH ROW EXECUTE FUNCTION public.av2_mark_daily_travel_after_attendance_delete();
  `);
  psql(readRepoFile('supabase/migrations/20261204010000_attendance_v2_canonical_nov_plus.sql'));
  pgAvailable = true;
});

after(() => {
  if (pgDataDir) {
    try {
      execFileSync(`${PG_BIN}/pg_ctl`, ['-D', pgDataDir, 'stop', '-m', 'immediate'], { stdio: 'ignore' });
    } catch {
      // ignore
    }
  }
  if (tmpRoot) {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

beforeEach(() => {
  if (!pgAvailable) return;
  psql(`
    TRUNCATE public.attendance_records,
      public.attendance_travel_compensations,
      public.attendance_travel_compensation_events,
      public.attendance_daily_travel_reports,
      public.attendance_daily_travel_audit,
      public.attendance_travel_payroll_resolutions,
      public.attendance_expense_reports,
      public.attendance_month_approvals,
      public.attendance_manager_record_reviews,
      public.attendance_record_correction_audit,
      public.payroll_control_approvals,
      private.attendance_manager_record_deletions,
      public.users,
      public.contacts_instructors,
      public.schools
    CASCADE;

    INSERT INTO public.users (emp_id, auth_user_id, is_active, role, full_name) VALUES
      (101, '${INSTRUCTOR_UID}', true, 'instructor', 'מדריך בדיקה'),
      (201, '${MANAGER_UID}', true, 'activities_manager', 'מנהל פעילות'),
      (301, '${ADMIN_UID}', true, 'admin', 'אדמין שכר');

    INSERT INTO public.contacts_instructors (emp_id, full_name, employment_type, direct_manager, address) VALUES
      (101, 'מדריך בדיקה', 'שעתי', 'מנהל פעילות', 'תל אביב');

    INSERT INTO public.schools (id, institution_address, route_verified_address) VALUES
      (10, 'חיפה', 'חיפה');
  `);
});

function requirePg(t) {
  if (!pgAvailable) {
    t.skip('PostgreSQL 16 binaries not available');
    return false;
  }
  return true;
}

function makeLegs(recordIds, { km = 40, pt = 0, minutes = 90 } = {}) {
  const legs = [];
  const halfKm = Number((km / 2).toFixed(1));
  const halfMin = Math.round(minutes / 2);
  legs.push({
    kind: 'outbound',
    from: 'בית',
    to: 'בית ספר',
    toRecordId: recordIds[0],
    minutes: halfMin,
    kilometers: halfKm,
    mode: pt > 0 && km === 0 ? 'public_transport' : 'car',
    publicTransportCost: pt > 0 ? Number((pt / 2).toFixed(2)) : 0,
  });
  for (let i = 0; i < recordIds.length - 1; i += 1) {
    legs.push({
      kind: 'between',
      from: 'בית ספר',
      to: 'בית ספר',
      fromRecordId: recordIds[i],
      toRecordId: recordIds[i + 1],
      minutes: 0,
      kilometers: 0,
      mode: 'car',
      publicTransportCost: 0,
    });
  }
  legs.push({
    kind: 'return',
    from: 'בית ספר',
    to: 'בית',
    fromRecordId: recordIds[recordIds.length - 1],
    minutes: halfMin,
    kilometers: halfKm,
    mode: pt > 0 && km === 0 ? 'public_transport' : 'car',
    publicTransportCost: pt > 0 ? Number((pt / 2).toFixed(2)) : 0,
  });
  return legs;
}

test('1. October 2026 retains legacy travel, PT, and travel_time_cancellation', (t) => {
  if (!requirePg(t)) return;
  const octSrcId = 'aaaaaaaa-0000-4000-8000-000000000001';
  const octGenId = 'aaaaaaaa-0000-4000-8000-000000000002';
  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, roundtrip_km, public_transport, public_transport_cost)
    VALUES ('${octSrcId}', 101, '2026-10-15', '09:00', '11:00', 2, 'קורס', 10, 32, true, 16.5);
    INSERT INTO public.attendance_records (id, emp_id, report_date, total_hours, activity_type, source_attendance_record_id, generation_kind)
    VALUES ('${octGenId}', 101, '2026-10-15', 0.75, 'ביטול זמן', '${octSrcId}', 'travel_time_cancellation');
    INSERT INTO public.attendance_travel_compensations (source_attendance_record_id, emp_id, calculation_status, review_status, approved_cancellation_minutes, generated_attendance_record_id)
    VALUES ('${octSrcId}', 101, 'resolved', 'approved', 45, '${octGenId}');
  `);

  const rows = JSON.parse(psql(`
    SELECT jsonb_agg(r ORDER BY r.attendance_date, r.start_time NULLS LAST)
    FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '2026-10-01', '2026-10-31') r;
  `));
  assert.equal(rows.length, 2);
  assert.equal(Number(rows[0].kilometers), 32);
  assert.equal(rows[0].public_transport, true);
  assert.equal(Number(rows[0].public_transport_cost), 16.5);
  assert.equal(rows[1].generation_kind, 'travel_time_cancellation');
  assert.equal(Number(rows[1].work_hours), 0.75);

  const comps = JSON.parse(psql(`
    SELECT coalesce(jsonb_agg(c), '[]'::jsonb)
    FROM public.get_payroll_attendance_travel_compensations(ARRAY[101]::bigint[], '2026-10-01', '2026-10-31') c;
  `));
  assert.equal(new Set(comps.map((c) => c.source_record_id)).size, 1);
  assert.equal(Number(comps[0].approved_cancellation_minutes), 45);
});

test('2. November & December 2026 enforce V2-only travel and exclude legacy fields and travel_time_cancellation', (t) => {
  if (!requirePg(t)) return;
  const novSrc = 'bbbbbbbb-0000-4000-8000-000000000001';
  const novLegacyGen = 'bbbbbbbb-0000-4000-8000-000000000002';
  const decSrc = 'cccccccc-0000-4000-8000-000000000001';
  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, roundtrip_km, public_transport, public_transport_cost, cancellation_before_minutes)
    VALUES
      ('${novSrc}', 101, '2026-11-10', '09:00', '11:00', 2, 'קורס', 10, 77, true, 30, 25),
      ('${decSrc}', 101, '2026-12-02', '10:00', '12:00', 2, 'סדנה', 10, 55, true, 22, 15);
    INSERT INTO public.attendance_records (id, emp_id, report_date, total_hours, activity_type, source_attendance_record_id, generation_kind)
    VALUES ('${novLegacyGen}', 101, '2026-11-10', 1.5, 'ביטול זמן', '${novSrc}', 'travel_time_cancellation');
    INSERT INTO public.attendance_travel_compensations (source_attendance_record_id, emp_id, calculation_status, review_status, approved_cancellation_minutes, generated_attendance_record_id)
    VALUES ('${novSrc}', 101, 'pending', 'awaiting_report', 90, '${novLegacyGen}');
  `);

  const novDecRows = JSON.parse(psql(`
    SELECT jsonb_agg(r ORDER BY r.attendance_date)
    FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '2026-11-01', '2026-12-31') r;
  `));
  assert.equal(novDecRows.length, 2, 'Legacy travel_time_cancellation row must be excluded in Nov/Dec');
  for (const row of novDecRows) {
    assert.equal(Number(row.kilometers), 0);
    assert.equal(row.public_transport, false);
    assert.equal(Number(row.public_transport_cost), 0);
    assert.equal(Number(row.work_hours), 2);
  }

  assert.equal(psql(`SELECT count(*) FROM public.get_payroll_attendance_travel_compensations(ARRAY[101]::bigint[], '2026-11-01', '2026-12-31')`), '0');
  assert.equal(psql(`SELECT jsonb_array_length(public.av2_attendance_month_travel_issues(101, '2026-11'))`), '0');
  assert.equal(psql(`SELECT jsonb_array_length(public.av2_month_open_travel_reviews(101, '2026-11'))`), '0');
});

test('3. Legacy discrepancies & resolutions never block V2 approval or alter V2 payable; overlap RPCs are retired', (t) => {
  if (!requirePg(t)) return;
  const recId = 'dddddddd-0000-4000-8000-000000000001';
  const legs = makeLegs([recId], { km: 44, pt: 18.5, minutes: 30 });
  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, roundtrip_km, public_transport, public_transport_cost, cancellation_before_minutes)
    VALUES ('${recId}', 101, '2026-11-02', '09:00', '11:00', 2, 'קורס', 10, 120, true, 50, 45);
    INSERT INTO public.attendance_travel_compensations (source_attendance_record_id, emp_id, calculation_status, review_status, approved_cancellation_minutes)
    VALUES ('${recId}', 101, 'resolved', 'approved', 99);
    INSERT INTO public.attendance_travel_payroll_resolutions (emp_id, travel_date, component, resolution, approved_amount)
    VALUES (101, '2026-11-02', 'km', 'legacy', 999);
    INSERT INTO public.attendance_daily_travel_reports (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, context_fingerprint)
    VALUES (101, '2026-11-02', '${JSON.stringify(legs)}'::jsonb, false, 44, 18.5, 30, 'pending_review', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-02'));
  `);

  assert.equal(psql(`SELECT count(*) FROM public.av2_travel_day_component_conflicts(101, '2026-11-02', 44, 18.5, 30, false)`), '0');
  assert.equal(psql(`SELECT public.av2_travel_day_has_unresolved_overlap(101, '2026-11-02')`), 'f');
  assert.equal(psql(`SELECT public.av2_november_travel_legacy_conflict(101, '2026-11-02')`), 'f');
  assert.equal(psql(`SELECT jsonb_array_length(public.av2_list_travel_payroll_overlaps(ARRAY[101]::bigint[], '2026-11-01', '2026-11-30'))`, MANAGER_UID), '0');

  const resolveErr = psqlExpectError(`SELECT public.av2_resolve_travel_payroll_component(101, '2026-11-02', 'km', 'legacy', 999, 'test')`, MANAGER_UID);
  assert.match(resolveErr, /attendance_travel_resolution_retired/);

  const reviewRes = JSON.parse(psql(`SELECT public.av2_review_daily_travel(101, '2026-11-02', 'approve')`, MANAGER_UID));
  assert.equal(reviewRes.review_status, 'approved');
  assert.equal(Number(reviewRes.approved_km), 44);
  assert.equal(Number(reviewRes.approved_public_transport_cost), 18.5);
  assert.equal(Number(reviewRes.approved_cancellation_minutes), 30);

  const generated = JSON.parse(psql(`
    SELECT to_jsonb(r) FROM public.attendance_records r
    WHERE emp_id = 101 AND report_date = '2026-11-02' AND generation_kind = 'daily_travel_cancellation';
  `));
  assert.equal(Number(generated.roundtrip_km), 44);
  assert.equal(generated.public_transport, true);
  assert.equal(Number(generated.public_transport_cost), 18.5);
  assert.equal(Number(generated.total_hours), 0.5);
});

test('4, 5, 6 & 7. Missing/pending/rejected V2 pays 0; correct & approve updates payable', (t) => {
  if (!requirePg(t)) return;
  const recMissing = 'eeeeeeee-0000-4000-8000-000000000001';
  const recPending = 'eeeeeeee-0000-4000-8000-000000000002';
  const recReject = 'eeeeeeee-0000-4000-8000-000000000003';
  const recCorrect = 'eeeeeeee-0000-4000-8000-000000000004';

  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, roundtrip_km, public_transport, public_transport_cost)
    VALUES
      ('${recMissing}', 101, '2026-11-05', '09:00', '11:00', 2, 'קורס', 10, 80, true, 30),
      ('${recPending}', 101, '2026-11-06', '09:00', '11:00', 2, 'קורס', 10, 60, false, 0),
      ('${recReject}', 101, '2026-11-07', '09:00', '11:00', 2, 'קורס', 10, 50, false, 0),
      ('${recCorrect}', 101, '2026-11-08', '09:00', '11:00', 2, 'קורס', 10, 10, false, 0);

    INSERT INTO public.attendance_daily_travel_reports (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, context_fingerprint)
    VALUES
      (101, '2026-11-06', '${JSON.stringify(makeLegs([recPending], { km: 35, pt: 0, minutes: 45 }))}'::jsonb, false, 35, 0, 45, 'pending_review', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-06')),
      (101, '2026-11-07', '${JSON.stringify(makeLegs([recReject], { km: 28, pt: 0, minutes: 30 }))}'::jsonb, false, 28, 0, 30, 'pending_review', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-07')),
      (101, '2026-11-08', '${JSON.stringify(makeLegs([recCorrect], { km: 20, pt: 12, minutes: 15 }))}'::jsonb, false, 20, 12, 15, 'pending_review', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-08'));
  `);

  // Reject Nov 07, Correct & Approve Nov 08
  const rejRes = JSON.parse(psql(`SELECT public.av2_review_daily_travel(101, '2026-11-07', 'reject')`, MANAGER_UID));
  assert.equal(rejRes.review_status, 'rejected');
  assert.equal(psql(`SELECT count(*) FROM public.attendance_records WHERE emp_id = 101 AND report_date = '2026-11-07' AND generation_kind = 'daily_travel_cancellation'`), '0');

  const corRes = JSON.parse(psql(`SELECT public.av2_review_daily_travel(101, '2026-11-08', 'correct', 42.5, 90)`, MANAGER_UID));
  assert.equal(corRes.review_status, 'corrected');
  assert.equal(Number(corRes.approved_km), 42.5);
  assert.equal(Number(corRes.approved_public_transport_cost), 12);
  assert.equal(Number(corRes.approved_cancellation_minutes), 90);

  const payrollRows = JSON.parse(psql(`
    SELECT jsonb_agg(r ORDER BY r.attendance_date, r.start_time NULLS LAST)
    FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '2026-11-01', '2026-11-30') r;
  `));
  const totalKm = payrollRows.reduce((s, r) => s + Number(r.kilometers || 0), 0);
  const totalPt = payrollRows.reduce((s, r) => s + Number(r.public_transport_cost || 0), 0);
  const cancelHours = payrollRows.filter((r) => r.generation_kind === 'daily_travel_cancellation').reduce((s, r) => s + Number(r.work_hours || 0), 0);
  assert.equal(totalKm, 42.5, 'Only corrected day (42.5 km) should be payable; missing/pending/rejected pay 0');
  assert.equal(totalPt, 12);
  assert.equal(cancelHours, 1.5);
});

test('8. Legacy non-blocking on Nov+ & double-pay guard checks actual payable hours per period', (t) => {
  if (!requirePg(t)) return;
  const courseNov12 = 'ffffffff-0000-4000-8000-000000000001';
  const legacyTravelGen12 = 'ffffffff-0000-4000-8000-000000000002';
  const manualCancel12 = 'ffffffff-0000-4000-8000-000000000003';
  const courseNov13 = 'ffffffff-0000-4000-8000-000000000004';
  const legacyTravelGen13 = 'ffffffff-0000-4000-8000-000000000005';
  const manualCancel13 = 'ffffffff-0000-4000-8000-000000000006';
  const courseOct15 = 'ffffffff-0000-4000-8000-000000000007';
  const legacyTravelGen15 = 'ffffffff-0000-4000-8000-000000000008';
  const manualCancel15 = 'ffffffff-0000-4000-8000-000000000009';

  const legs12 = makeLegs([courseNov12], { km: 30, pt: 0, minutes: 30 });
  const legs13 = makeLegs([courseNov13], { km: 44, pt: 16, minutes: 0 });
  psql(`
    -- Day 13: Manual ביטול זמן (1.5h) + V2 travel (44km + 16 PT, 0 cancellation mins) + historical Legacy row -> must NOT block V2 review or finalize
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id)
    VALUES
      ('${courseNov13}', 101, '2026-11-13', '09:00', '11:00', 2, 'קורס', 10),
      ('${manualCancel13}', 101, '2026-11-13', '11:30', '13:00', 1.5, 'ביטול זמן', 10);
    INSERT INTO public.attendance_records (id, emp_id, report_date, total_hours, activity_type, source_attendance_record_id, generation_kind, updated_at)
    VALUES ('${legacyTravelGen13}', 101, '2026-11-13', 1, 'ביטול זמן', '${courseNov13}', 'travel_time_cancellation', now() + interval '1 hour');
    INSERT INTO public.attendance_daily_travel_reports (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, context_fingerprint)
    VALUES (101, '2026-11-13', '${JSON.stringify(legs13)}'::jsonb, false, 44, 16, 0, 'pending_review', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-13'));
  `);

  // V2 approval succeeds without attendance_existing_travel_payable_conflict, and Legacy row stays preserved in history
  const review13 = JSON.parse(psql(`SELECT public.av2_review_daily_travel(101, '2026-11-13', 'approve')`, MANAGER_UID));
  assert.equal(review13.review_status, 'approved');
  assert.equal(psql(`SELECT count(*) FROM public.attendance_records WHERE id = '${legacyTravelGen13}'`), '1');

  const payrollNov13 = JSON.parse(psql(`
    SELECT COALESCE(jsonb_agg(row_to_json(r)::jsonb), '[]'::jsonb)
    FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '2026-11-13', '2026-11-13') r;
  `));
  assert.equal(payrollNov13.some((r) => r.generation_kind === 'travel_time_cancellation'), false, 'Legacy row must stay hidden from Nov+ payroll');
  const v2Row13 = payrollNov13.find((r) => r.generation_kind === 'daily_travel_cancellation');
  assert.ok(v2Row13);
  assert.equal(Number(v2Row13.work_hours), 0);
  assert.equal(Number(v2Row13.kilometers), 44);
  assert.equal(Number(v2Row13.public_transport_cost), 16);

  // Manual ביטול זמן + V2 zero-cancellation day + Nov+ Legacy row => NOT double cancellation, finalizes & passes admin readiness!
  psql(`
    INSERT INTO public.attendance_month_approvals (emp_id, month_key, status, submitted_at)
    VALUES (101, '2026-11', 'submitted', now());
    INSERT INTO public.attendance_manager_record_reviews (record_id, emp_id, status, approved_record_updated_at, approved_at)
    SELECT id, emp_id, 'approved', updated_at, now() FROM public.attendance_records WHERE emp_id = 101 AND generation_kind IS NULL;
  `, MANAGER_UID);
  assert.equal(psql(`SELECT public.av2_month_has_double_cancellation(101, '2026-11')`), 'f');
  const fin13 = JSON.parse(psql(`SELECT public.manager_finalize_attendance_month_review('101', '2026-11', 'מנהל פעילות')`, MANAGER_UID));
  assert.equal(fin13.status, 'locked');
  psql(`SELECT public.av2_assert_payroll_travel_review_ready(101, '2026-11', '${fin13.manager_approved_at}'::timestamptz)`, ADMIN_UID);

  // Reset month approval, add Day 12 with real positive overlap: manual ביטול זמן (1h) + V2 daily_travel_cancellation (0.5h > 0) alongside Legacy row
  psql(`
    UPDATE public.attendance_month_approvals SET status = 'submitted', manager_approved_at = NULL WHERE emp_id = 101 AND month_key = '2026-11';
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id)
    VALUES ('${courseNov12}', 101, '2026-11-12', '09:00', '12:00', 3, 'קורס', 10);
    INSERT INTO public.attendance_records (id, emp_id, report_date, total_hours, activity_type, source_attendance_record_id, generation_kind)
    VALUES ('${legacyTravelGen12}', 101, '2026-11-12', 1, 'ביטול זמן', '${courseNov12}', 'travel_time_cancellation');
    INSERT INTO public.attendance_daily_travel_reports (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, context_fingerprint)
    VALUES (101, '2026-11-12', '${JSON.stringify(legs12)}'::jsonb, false, 30, 0, 30, 'pending_review', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-12'));
    SELECT public.av2_review_daily_travel(101, '2026-11-12', 'approve');
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type)
    VALUES ('${manualCancel12}', 101, '2026-11-12', '14:00', '15:00', 1, 'ביטול זמן');
    INSERT INTO public.attendance_manager_record_reviews (record_id, emp_id, status, approved_record_updated_at, approved_at)
    SELECT id, emp_id, 'approved', updated_at, now() FROM public.attendance_records WHERE id IN ('${courseNov12}', '${manualCancel12}')
    ON CONFLICT (record_id) DO NOTHING;
  `, MANAGER_UID);

  assert.equal(psql(`SELECT public.av2_month_has_double_cancellation(101, '2026-11')`), 't');
  const finalizeErr = psqlExpectError(`SELECT public.manager_finalize_attendance_month_review('101', '2026-11', 'מנהל פעילות')`, MANAGER_UID);
  assert.match(finalizeErr, /attendance_double_cancellation_same_day/);

  // Pre-Nov (October): manual ביטול זמן (>0) + Legacy travel_time_cancellation (>0) IS detected by av2_month_has_double_cancellation
  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id)
    VALUES
      ('${courseOct15}', 101, '2026-10-15', '09:00', '11:00', 2, 'קורס', 10),
      ('${manualCancel15}', 101, '2026-10-15', '12:00', '13:00', 1, 'ביטול זמן', 10);
    INSERT INTO public.attendance_records (id, emp_id, report_date, total_hours, activity_type, source_attendance_record_id, generation_kind)
    VALUES ('${legacyTravelGen15}', 101, '2026-10-15', 0.5, 'ביטול זמן', '${courseOct15}', 'travel_time_cancellation');
  `);
  assert.equal(psql(`SELECT public.av2_month_has_double_cancellation(101, '2026-10')`), 't');
});

test('9, 10 & 11. Manager delete keeps month submitted, Eldar reopened resubmission works, and finalize + admin payroll readiness succeed', (t) => {
  if (!requirePg(t)) return;
  const keepId = '99999999-0000-4000-8000-000000000001';
  const delId = '99999999-0000-4000-8000-000000000002';
  const tsIso = new Date().toISOString();

  // Start in reopened month (Eldar scenario): day already has a 'corrected' V2 travel report matching context fingerprint
  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, updated_at)
    VALUES
      ('${keepId}', 101, '2026-11-18', '09:00', '11:00', 2, 'קורס', 10, '${tsIso}'),
      ('${delId}', 101, '2026-11-19', '12:00', '13:00', 1, 'זום', 10, '${tsIso}');
    INSERT INTO public.attendance_daily_travel_reports (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, approved_km, approved_public_transport_cost, approved_cancellation_minutes, review_status, reported_at, review_at, context_fingerprint)
    VALUES (101, '2026-11-18', '${JSON.stringify(makeLegs([keepId], { km: 24, pt: 0, minutes: 0 }))}'::jsonb, false, 24, 0, 0, 20, 0, 0, 'corrected', now() - interval '2 minutes', now() - interval '1 minute', private.av2_daily_travel_context_fingerprint(101, '2026-11-18'));
    INSERT INTO public.attendance_month_approvals (emp_id, month_key, status) VALUES (101, '2026-11', 'reopened');
  `);

  // Instructor resubmits reopened month without missing-travel error (Eldar fix)
  const subStatus = psql(`SELECT (public.av2_submit_attendance_month('2026-11', 'מדריך בדיקה')).status`, INSTRUCTOR_UID);
  assert.equal(subStatus, 'submitted');

  // Manager deletes zoom duplicate record -> month stays 'submitted', NOT reopened
  const delUpdatedAt = psql(`SELECT updated_at::text FROM public.attendance_records WHERE id = '${delId}'`);
  const delRes = JSON.parse(psql(`SELECT public.delete_manager_attendance_record('${delId}', '${delUpdatedAt}'::timestamptz)`, MANAGER_UID));
  assert.equal(delRes.deleted, true);
  assert.equal(delRes.reopened, false);
  assert.equal(psql(`SELECT status FROM public.attendance_month_approvals WHERE emp_id = 101 AND month_key = '2026-11'`), 'submitted');

  // Manager approves remaining record & finalizes month
  psql(`
    INSERT INTO public.attendance_manager_record_reviews (record_id, emp_id, status, approved_record_updated_at, approved_at)
    SELECT id, emp_id, 'approved', updated_at, now() - interval '5 seconds'
    FROM public.attendance_records WHERE id = '${keepId}';
  `);
  const fin = JSON.parse(psql(`SELECT public.manager_finalize_attendance_month_review('101', '2026-11', 'מנהל פעילות')`, MANAGER_UID));
  assert.equal(fin.status, 'locked');

  // Admin asserts payroll travel review readiness -> succeeds cleanly
  psql(`SELECT public.av2_assert_payroll_travel_review_ready(101, '2026-11', '${fin.manager_approved_at}'::timestamptz)`, ADMIN_UID);
});

test('12 & 13. Full JS cross-surface parity (UI, Manager Excel, Finance Excel, Payroll Snapshot, Instructor Excel) & locked historical snapshot preservation', () => {
  // Synthetic Nov 2026 employee rows:
  // - 1 manual physical course row with stale legacy roundtrip_km=99, publicTransport=true, publicTransportCost=45 (MUST be ignored!)
  // - 1 legacy travel_time_cancellation row with 1.5h (MUST be ignored!)
  // - 1 V2 daily_travel_cancellation row with mixed 35 km + 18.5 PT + 1.25h cancellation
  // - 1 Oct 2026 legacy row in a separate October array verifying Oct continues to work
  const novRows = [
    {
      recordId: 'r1',
      employeeId: '101',
      employeeName: 'מדריך בדיקה',
      employmentType: 'שעתי',
      team: 'צוות א',
      date: '2026-11-10',
      startTime: '09:00',
      endTime: '11:00',
      workHours: 2,
      activityType: 'קורס',
      schoolName: 'תיכון הדגמה',
      municipality: 'חיפה',
      programName: 'תעשיידע',
      kilometers: 99,
      publicTransport: true,
      publicTransportCost: 45,
      expenses: 0,
      generationKind: '',
    },
    {
      recordId: 'r2',
      employeeId: '101',
      employeeName: 'מדריך בדיקה',
      employmentType: 'שעתי',
      team: 'צוות א',
      date: '2026-11-10',
      workHours: 1.5,
      activityType: 'ביטול זמן',
      kilometers: 0,
      publicTransport: false,
      publicTransportCost: 0,
      expenses: 0,
      generationKind: 'travel_time_cancellation',
    },
    {
      recordId: 'r3',
      employeeId: '101',
      employeeName: 'מדריך בדיקה',
      employmentType: 'שעתי',
      team: 'צוות א',
      date: '2026-11-10',
      workHours: 1.25,
      activityType: 'ביטול זמן',
      kilometers: 35,
      publicTransport: true,
      publicTransportCost: 18.5,
      expenses: 0,
      generationKind: 'daily_travel_cancellation',
    },
  ];

  // 1) Exclusivity helpers
  assert.equal(projectedPayrollKilometers({ date: '2026-10-31', kilometers: 22 }), 22);
  assert.equal(projectedPayrollKilometers({ date: '2026-11-01', kilometers: 22 }), 0);
  const canonicalDays = buildDailyCanonicalDaySet(novRows);
  assert.equal(projectedPayrollKilometers(novRows[0], { dailyCanonicalDays: canonicalDays }), 0);
  assert.equal(projectedPayrollPublicTransportCost(novRows[0], { dailyCanonicalDays: canonicalDays }), 0);
  assert.equal(projectedPayrollKilometers(novRows[2], { dailyCanonicalDays: canonicalDays }), 35);
  assert.equal(projectedPayrollPublicTransportCost(novRows[2], { dailyCanonicalDays: canonicalDays }), 18.5);

  // 2) Admin/Manager Totals
  const totals = buildAdminAttendanceTotals(novRows, { monthKey: '2026-11', employeeIds: ['101'] });
  assert.equal(totals.totalHours, 3.25);
  assert.equal(totals.hoursByType.get('ביטול זמן'), 1.25);
  assert.equal(totals.totalKilometers, 35);
  assert.equal(totals.totalPublicTransportCost, 18.5);

  // 3) Manager/Admin Corrected Excel (all sheets)
  const wb = buildCorrectedAttendanceWorkbook(
    novRows.map((row) => ({
      recordId: row.recordId,
      employeeId: row.employeeId,
      source: 'attendance_only',
      attendance: { ...row, employmentType: 'תעשיידע' },
      final: { ...row, employmentType: 'תעשיידע' },
    })),
    [{ employeeId: '101', employmentType: 'תעשיידע' }],
  );
  const detailRows = XLSX.utils.sheet_to_json(wb.Sheets['פירוט מלא']);
  const summaryRows = XLSX.utils.sheet_to_json(wb.Sheets['סיכום חודשי']);
  const dailyRows = XLSX.utils.sheet_to_json(wb.Sheets['תצוגה יומית']);
  assert.equal(detailRows.length, 2, 'Legacy travel_time_cancellation excluded from Excel detail sheet');
  assert.equal(Number(summaryRows[0]['סה"כ קילומטרים']), 35);
  assert.equal(Number(summaryRows[0]['תחבורה ציבורית (₪)']), 18.5);
  assert.equal(summaryRows[0]['שעות ביטול זמן'], '1:15');
  assert.equal(Number(dailyRows[1]['קילומטרים']), 35);
  assert.equal(Number(dailyRows[1]['תחבורה ציבורית (₪)']), 18.5);

  // 4) Finance Summary & Maof Daily Excel
  const snapManual = snapshotAttendanceRow({ attendance: novRows[0], final: novRows[0] });
  const snapDaily = snapshotAttendanceRow({ attendance: novRows[2], final: novRows[2] });
  const financeApprovals = [{
    status: 'approved_for_payroll',
    employee_id: '101',
    employee_name: 'מדריך בדיקה',
    approved_snapshot: {
      employeeName: 'מדריך בדיקה',
      employmentType: 'מעוף',
      rows: [snapManual, snapDaily],
    },
  }];
  const finSummary = summarizeFinanceAttendance(financeApprovals);
  assert.equal(finSummary.rows[0].totalHours, 3.25);
  assert.equal(finSummary.rows[0].kilometers, 35);
  assert.equal(finSummary.rows[0].publicTransportCost, 18.5);
  const maofRows = buildMaofDailyExcelRows(financeApprovals);
  assert.equal(Number(maofRows[0]['סה״כ ק״מ ליום']), 35);
  assert.equal(Number(maofRows[0]['תחבורה ציבורית (₪)']), 18.5);
  assert.equal(maofRows.reduce((s, r) => s + Number(r['סה״כ שעות'] || 0), 0), 3.25);

  // 5) Payroll Approval Snapshot Row assertions
  assert.equal(snapManual.kilometers, 0);
  assert.equal(snapManual.publicTransport, false);
  assert.equal(snapManual.publicTransportCost, 0);
  assert.equal(snapDaily.kilometers, 35);
  assert.equal(snapDaily.publicTransport, true);
  assert.equal(snapDaily.publicTransportCost, 18.5);

  // 6) Instructor Excel (Sheet 1 forces 0 km on Nov+, Sheet 2 & 3 V2 daily travel)
  let instWb = null;
  const prevWindow = globalThis.window;
  globalThis.window = {
    XLSX: {
      ...XLSX,
      writeFile: (wb) => {
        instWb = wb;
      },
    },
  };
  try {
    exportMonthToExcel(
      [{
        id: 'r1',
        report_date: '2026-11-10',
        start_time: '09:00',
        end_time: '11:00',
        total_hours: 2,
        activity_type: 'קורס',
        roundtrip_km: 99,
        public_transport: true,
        public_transport_cost: 45,
      }],
      { name: 'מדריך בדיקה', empId: 101 },
      2026,
      11,
      [{
        travel_date: '2026-11-10',
        review_status: 'approved',
        total_km: 35,
        public_transport_cost: 18.5,
        cancellation_minutes: 75,
        approved_km: 35,
        approved_public_transport_cost: 18.5,
        approved_cancellation_minutes: 75,
        no_travel: false,
      }],
    );
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
  assert.ok(instWb, 'Expected instructor Excel workbook to be generated');
  const instSheet1 = XLSX.utils.sheet_to_json(instWb.Sheets['רשומות'], { header: 1 });
  const instTotalsRow = instSheet1[instSheet1.length - 1];
  const sheet1Headers = instSheet1[2];
  const kmCol = sheet1Headers.indexOf('ק"מ');
  assert.equal(instTotalsRow[kmCol], 0, 'Instructor Sheet 1 must not add legacy Nov km');
  const instSheet2 = XLSX.utils.sheet_to_json(instWb.Sheets['סיכום'], { header: 1 });
  const instSummaryTotalsRow = instSheet2[instSheet2.length - 1];
  const sheet2Headers = instSheet2[2];
  assert.equal(instSummaryTotalsRow[sheet2Headers.indexOf('ק"מ')], 35);
  const instTravelRows = XLSX.utils.sheet_to_json(instWb.Sheets['נסיעות וביטולים']);
  assert.equal(Number(instTravelRows[0]['תחבורה ציבורית מאושרת (₪)']), 18.5);

  // 7) Preserved historical signed snapshot (pre-existing locked snapshot row without daily_travel_cancellation)
  const historicalLockedSnapRow = {
    date: '2026-11-02',
    activityType: 'קורס',
    kilometers: 50,
    publicTransport: false,
    publicTransportCost: 0,
    generationKind: '',
  };
  assert.equal(
    projectedPayrollKilometers(historicalLockedSnapRow, { dailyCanonicalDays: new Set(), preserveHistoricalSnapshot: true }),
    50,
    'Historical locked snapshot amounts must remain preserved',
  );
  // October legacy still works normally
  const octRow = {
    date: '2026-10-15',
    activityType: 'קורס',
    kilometers: 32,
    publicTransport: false,
    publicTransportCost: 0,
    generationKind: '',
  };
  assert.equal(projectedPayrollKilometers(octRow, { dailyCanonicalDays: new Set() }), 32);
});

test('14. update_payroll_attendance_record & admin_correct_attendance_record reject mutating legacy Nov+ travel fields', (t) => {
  if (!requirePg(t)) return;
  const recId = '12121212-0000-4000-8000-000000000001';
  psql(`
    INSERT INTO public.attendance_records (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id)
    VALUES ('${recId}', 101, '2026-11-20', '09:00', '11:00', 2, 'קורס', 10);
  `);
  const updatedAt = psql(`SELECT updated_at::text FROM public.attendance_records WHERE id = '${recId}'`);

  const updErr = psqlExpectError(`
    SELECT public.update_payroll_attendance_record('${recId}', jsonb_build_object('expectedUpdatedAt', '${updatedAt}', 'kilometers', 50));
  `, ADMIN_UID);
  assert.match(updErr, /attendance_nov_cutover_legacy_travel_disabled/);

  const admErr = psqlExpectError(`
    SELECT public.admin_correct_attendance_record('${recId}', jsonb_build_object('expectedUpdatedAt', '${updatedAt}', 'public_transport_cost', 20), 'test');
  `, ADMIN_UID);
  assert.match(admErr, /attendance_nov_cutover_legacy_travel_disabled/);
});
