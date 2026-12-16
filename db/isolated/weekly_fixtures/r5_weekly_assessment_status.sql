CREATE OR REPLACE FUNCTION public.r5_weekly_assessment_status(p_family_id text, p_exam_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_today date := timezone('Asia/Shanghai', clock_timestamp())::date;
  v_date date := COALESCE(p_exam_date, v_today);
  v_subject text;
  v_best int;
  v_total int;
  v_scores jsonb := '[]'::jsonb;
  v_rounds jsonb := '[]'::jsonb;
  v_overall_correct int := 0;
  v_overall_total int := 0;
  v_passed boolean := true;
  v_count int := 0;
  v_state text;
  v_record jsonb;
BEGIN
  -- 数据库层家庭身份校验：SECURITY DEFINER 不得仅凭 p_family_id 跨家庭读取。
  PERFORM public.r5_assert_member(p_family_id, false);
  FOR v_subject IN SELECT unnest(ARRAY['语文','数学','英语','科学']) LOOP
    SELECT COALESCE(max((s ->> 'correct')::int), 0), COALESCE(max((s ->> 'total')::int), 6)
      INTO v_best, v_total
      FROM public.growth_learning_records g
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(g.record_data -> 'scores', '[]'::jsonb)) s
     WHERE g.family_id = p_family_id
       AND g.record_type = 'weekly-assessment'
       AND g.record_data ->> 'exam_date' = v_date::text
       AND s ->> 'subject' = v_subject;
    IF v_total IS NULL OR v_total <= 0 THEN v_total := 6; END IF;
    v_overall_correct := v_overall_correct + v_best;
    v_overall_total := v_overall_total + v_total;
    IF v_best * 100 < 80 * v_total THEN v_passed := false; END IF;
    v_scores := v_scores || jsonb_build_array(jsonb_build_object(
      'subject', v_subject, 'correct', v_best, 'total', v_total,
      'accuracy_pct', round(v_best * 100.0 / v_total, 1),
      'passed', v_best * 100 >= 80 * v_total));
  END LOOP;

  FOR v_record IN
    SELECT g.record_data FROM public.growth_learning_records g
     WHERE g.family_id = p_family_id
       AND g.record_type = 'weekly-assessment'
       AND g.record_data ->> 'exam_date' = v_date::text
     ORDER BY g.created_at, g.record_id
  LOOP
    v_count := v_count + 1;
    v_rounds := v_rounds || jsonb_build_array(jsonb_build_object(
      'attempt_id', v_record ->> 'attempt_id',
      'paper_week', v_record ->> 'paper_week',
      'submitted_at', v_record ->> 'submitted_at',
      'correct', v_record ->> 'correct',
      'total', v_record ->> 'total',
      'passed', v_record ->> 'passed',
      'scores', v_record -> 'scores'));
  END LOOP;

  IF v_count = 0 THEN v_state := 'NOT_STARTED';
  ELSIF v_passed THEN v_state := 'PASSED';
  ELSE v_state := 'BELOW_THRESHOLD'; END IF;

  RETURN jsonb_build_object(
    'exam_date', v_date::text,
    'state', v_state,
    'passed', v_passed,
    'rounds', v_rounds,
    'round_count', v_count,
    'subjects', v_scores,
    'correct', v_overall_correct,
    'total', v_overall_total,
    'overall_accuracy_pct', CASE WHEN v_overall_total > 0 THEN round(v_overall_correct * 100.0 / v_overall_total, 1) ELSE NULL END);
END $function$
