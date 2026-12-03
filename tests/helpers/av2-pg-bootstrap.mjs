export function buildBootstrapSql() {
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
