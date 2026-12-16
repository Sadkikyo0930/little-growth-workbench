CREATE OR REPLACE FUNCTION public.r5_weekly_gate_status(p_family_id text, p_entry boolean DEFAULT false, p_ignore_override boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_today date := timezone('Asia/Shanghai', clock_timestamp())::date;
  v_base jsonb;
  v_weekly jsonb;
  v_modules jsonb := '[]'::jsonb;
  v_item jsonb;
  v_cfg record;
  v_remaining int;
  v_override boolean;
  v_study_ok boolean;
  v_reason text;
  v_allowed boolean;
BEGIN
  -- 与 status 同口径的家庭身份校验，避免依赖上游函数的隐式鉴权。
  PERFORM public.r5_assert_member(p_family_id, false);
  v_base := public.r5_gate_status_core(p_family_id, p_entry, p_ignore_override);
  IF EXTRACT(DOW FROM v_today) <> 0 THEN RETURN v_base; END IF;

  v_weekly := public.r5_weekly_assessment_status(p_family_id, v_today);
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(v_weekly -> 'subjects','[]'::jsonb)) LOOP
    v_modules := v_modules || jsonb_build_array(jsonb_build_object(
      'subject', v_item ->> 'subject',
      'completed', COALESCE((v_item ->> 'passed')::boolean, false),
      'correct', v_item -> 'correct',
      'total', v_item -> 'total',
      'accuracy_pct', v_item -> 'accuracy_pct',
      'passed', COALESCE((v_item ->> 'passed')::boolean, false),
      'evidence', 'WEEKLY_ASSESSMENT',
      'score_source', 'weekly-assessment'));
  END LOOP;

  SELECT enabled, daily_seconds, bonus_seconds INTO v_cfg FROM public.r5_parent_settings WHERE family_id = p_family_id;
  v_remaining := greatest(0, COALESCE((v_base ->> 'remaining_seconds')::int, 0));
  v_override := COALESCE((v_base ->> 'parent_override')::boolean, false);
  v_study_ok := COALESCE((v_weekly ->> 'passed')::boolean, false) OR v_override;

  IF v_remaining = 0 THEN v_reason := 'TIME_LIMIT_REACHED';
  ELSIF NOT COALESCE(v_cfg.enabled, true) THEN v_reason := 'PARENT_CONTROL_DISABLED';
  ELSIF v_study_ok THEN v_reason := CASE WHEN v_override AND NOT COALESCE((v_weekly ->> 'passed')::boolean, false)
                                        THEN 'STUDY_PASSED_WITH_WAIVER' ELSE 'WEEKLY_ASSESSMENT_PASSED' END;
  ELSE
    v_reason := CASE v_weekly ->> 'state'
      WHEN 'NOT_STARTED' THEN 'WEEKLY_ASSESSMENT_NOT_STARTED'
      WHEN 'BELOW_THRESHOLD' THEN 'WEEKLY_ASSESSMENT_BELOW_THRESHOLD'
      ELSE 'WEEKLY_ASSESSMENT_INCOMPLETE' END;
  END IF;
  v_allowed := (NOT COALESCE(v_cfg.enabled, true) OR v_study_ok) AND v_remaining > 0;

  RETURN v_base || jsonb_build_object(
    'api', 'r5_status',
    'date', v_today::text,
    'reason', v_reason,
    'allowed', v_allowed,
    'study_passed', COALESCE((v_weekly ->> 'passed')::boolean, false),
    'all_pass', COALESCE((v_weekly ->> 'passed')::boolean, false),
    'gate_path', 'WEEKLY_ASSESSMENT',
    'weekly', v_weekly,
    'modules', v_modules,
    'graded_day', NULL,
    'plan_source', 'weekly-assessment');
END $function$
