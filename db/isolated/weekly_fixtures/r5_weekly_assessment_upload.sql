CREATE OR REPLACE FUNCTION public.r5_weekly_assessment_upload(p_family_id text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid text;
  v_payload_device text;
  v_attempt text;
  v_exam_date date;
  v_paper_week text;
  v_role text;
  v_today date := timezone('Asia/Shanghai', clock_timestamp())::date;
  v_rounds jsonb;
  v_round jsonb;
  v_answers jsonb;
  v_answer jsonb;
  v_key jsonb;
  v_row jsonb;
  v_subject text;
  v_code text;
  v_selected int;
  v_is_correct boolean;
  v_question text;
  v_chosen text;
  v_right text;
  v_declared text;
  v_subject_scores jsonb := '[]'::jsonb;
  v_answer_rows jsonb := '[]'::jsonb;
  v_correct int;
  v_total int := 0;
  v_all_correct int := 0;
  v_all_total int := 0;
  v_subject_passed boolean;
  v_all_passed boolean := true;
  v_at timestamptz;
  v_rid text;
  v_prev jsonb;
  v_i int;
  v_seen_subjects int := 0;
  v_seen_codes text[] := '{}';
  v_result jsonb;
BEGIN
  v_uid := public.r5_assert_member(p_family_id, false);
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'R5_INVALID_PAYLOAD' USING ERRCODE='22023';
  END IF;
  v_role := NULLIF(btrim(COALESCE(p_payload ->> 'candidate_role','')), '');
  IF v_role IS DISTINCT FROM 'child' THEN
    RAISE EXCEPTION 'R5_WEEKLY_PARENT_TRIAL_REJECTED' USING ERRCODE='42501';
  END IF;
  v_payload_device := NULLIF(btrim(COALESCE(p_payload ->> 'device_id','')), '');
  IF v_payload_device IS NULL OR v_payload_device <> v_uid THEN
    RAISE EXCEPTION 'R5_DEVICE_MISMATCH' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.r5_device d WHERE d.device_uid = v_uid AND d.family_id = p_family_id AND d.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'R5_MEMBER_DENIED' USING ERRCODE='42501';
  END IF;
  v_attempt := NULLIF(btrim(COALESCE(p_payload ->> 'attempt_id','')), '');
  IF v_attempt IS NULL OR v_attempt !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$' THEN
    RAISE EXCEPTION 'R5_INVALID_ATTEMPT_ID' USING ERRCODE='22023';
  END IF;
  v_exam_date := NULLIF(p_payload ->> 'exam_date','')::date;
  IF v_exam_date IS NULL OR EXTRACT(DOW FROM v_exam_date) <> 0
     OR v_exam_date > v_today OR v_exam_date < v_today - 7 THEN
    RAISE EXCEPTION 'R5_WEEKLY_INVALID_EXAM_DATE' USING ERRCODE='22023';
  END IF;
  v_paper_week := NULLIF(btrim(COALESCE(p_payload ->> 'paper_week','')), '');
  IF v_paper_week IS NULL OR v_paper_week !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'R5_WEEKLY_INVALID_PAPER_WEEK' USING ERRCODE='22023';
  END IF;
  -- 服务端严格绑定考试日与题库版本：客户端不得任意切换题库。
  IF v_paper_week IS DISTINCT FROM public.r5_weekly_paper_for_exam(v_exam_date) THEN
    RAISE EXCEPTION 'R5_WEEKLY_PAPER_DATE_MISMATCH' USING ERRCODE='22023';
  END IF;
  v_key := public.r5_weekly_answer_key(v_paper_week);
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'R5_WEEKLY_UNKNOWN_PAPER' USING ERRCODE='22023';
  END IF;
  v_at := public.r5_safe_ts(p_payload ->> 'at');
  IF v_at IS NULL THEN v_at := clock_timestamp(); END IF;
  v_rounds := p_payload -> 'rounds';
  IF v_rounds IS NULL OR jsonb_typeof(v_rounds) <> 'array' OR jsonb_array_length(v_rounds) <> 4 THEN
    RAISE EXCEPTION 'R5_WEEKLY_FOUR_SUBJECTS_REQUIRED' USING ERRCODE='22023';
  END IF;

  FOR v_round IN SELECT * FROM jsonb_array_elements(v_rounds) LOOP
    v_subject := NULLIF(btrim(COALESCE(v_round ->> 'subject','')), '');
    v_code := CASE v_subject WHEN '语文' THEN 'cn' WHEN '数学' THEN 'ma' WHEN '英语' THEN 'en' WHEN '科学' THEN 'sc' END;
    IF v_code IS NULL THEN RAISE EXCEPTION 'R5_INVALID_SUBJECT' USING ERRCODE='22023'; END IF;
    IF v_code = ANY(v_seen_codes) THEN RAISE EXCEPTION 'R5_WEEKLY_DUPLICATE_SUBJECT' USING ERRCODE='22023'; END IF;
    v_seen_codes := v_seen_codes || v_code;
    v_seen_subjects := v_seen_subjects + 1;
    v_answers := v_round -> 'answers';
    IF v_answers IS NULL OR jsonb_typeof(v_answers) <> 'array' OR jsonb_array_length(v_answers) <> 6 THEN
      RAISE EXCEPTION 'R5_WEEKLY_SIX_PER_SUBJECT' USING ERRCODE='22023';
    END IF;
    v_correct := 0;
    FOR v_i IN 0 .. 5 LOOP
      v_answer := v_answers -> v_i;
      IF jsonb_typeof(v_answer) <> 'object' OR public.r5_safe_int(v_answer ->> 'index') IS DISTINCT FROM v_i THEN
        RAISE EXCEPTION 'R5_WEEKLY_ANSWER_INDEX_GAP' USING ERRCODE='22023';
      END IF;
      v_selected := public.r5_safe_int(v_answer ->> 'selected');
      IF v_selected IS NULL OR v_selected NOT BETWEEN 0 AND 2 THEN
        RAISE EXCEPTION 'R5_WEEKLY_SELECTION_REQUIRED' USING ERRCODE='22023';
      END IF;
      v_row := v_key -> v_code -> v_i;
      IF v_row IS NULL THEN RAISE EXCEPTION 'R5_WEEKLY_KEY_MISSING' USING ERRCODE='22023'; END IF;
      v_question := NULLIF(btrim(COALESCE(v_answer ->> 'question','')), '');
      IF v_question IS NULL OR v_question <> (v_row ->> 'question') THEN
        RAISE EXCEPTION 'R5_WEEKLY_QUESTION_MISMATCH' USING ERRCODE='22023';
      END IF;
      -- 客户端的 correct / answer / chosen 一律不采信，只保留 declared_correct 供审计。
      v_declared := COALESCE(v_answer ->> 'correct','');
      v_is_correct := (v_selected = (v_row ->> 'answer')::int);
      v_chosen := v_row -> 'options' -> v_selected;
      v_right := v_row -> 'options' -> (v_row ->> 'answer')::int;
      IF v_is_correct THEN v_correct := v_correct + 1; END IF;
      v_answer_rows := v_answer_rows || jsonb_build_array(jsonb_build_object(
        'attempt_id', v_attempt, 'exam_date', v_exam_date::text, 'paper_week', v_paper_week,
        'subject', v_subject, 'subject_code', v_code, 'index', v_i,
        'selected', v_selected,
        'correct', v_is_correct,
        'declared_correct', v_declared,
        'chosen', v_chosen, 'answer', v_right,
        'question', v_row ->> 'question', 'at', v_at::text));
    END LOOP;
    v_total := 6;
    v_subject_passed := v_correct * 100 >= 80 * v_total;
    IF NOT v_subject_passed THEN v_all_passed := false; END IF;
    v_all_correct := v_all_correct + v_correct;
    v_all_total := v_all_total + v_total;
    v_subject_scores := v_subject_scores || jsonb_build_array(jsonb_build_object(
      'subject', v_subject, 'subject_code', v_code, 'correct', v_correct, 'total', v_total,
      'accuracy_pct', round(v_correct * 100.0 / v_total, 1), 'passed', v_subject_passed));
  END LOOP;
  IF v_seen_subjects <> 4 THEN RAISE EXCEPTION 'R5_WEEKLY_FOUR_SUBJECTS_REQUIRED' USING ERRCODE='22023'; END IF;

  SELECT g.record_data INTO v_prev
    FROM public.growth_learning_records g
   WHERE g.family_id = p_family_id AND g.record_type = 'weekly-assessment'
     AND g.record_data ->> 'attempt_id' = v_attempt LIMIT 1;
  IF FOUND THEN
    IF COALESCE(v_prev ->> 'exam_date','') <> v_exam_date::text
       OR COALESCE(v_prev ->> 'paper_week','') <> v_paper_week
       OR COALESCE(v_prev ->> 'correct','') <> v_all_correct::text
       OR COALESCE(v_prev ->> 'total','') <> v_all_total::text THEN
      RAISE EXCEPTION 'R5_WEEKLY_ATTEMPT_CONFLICT' USING ERRCODE='42501';
    END IF;
    -- 内容级冲突：同一 attempt_id 即使总分相同，只要任一题的科目/题号/选择不同就拒绝。
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_answer_rows) AS incoming(a)
       WHERE NOT EXISTS (
         SELECT 1 FROM public.growth_learning_records ga
          WHERE ga.family_id = p_family_id
            AND ga.record_type = 'weekly-assessment-answer'
            AND ga.record_data ->> 'attempt_id' = v_attempt
            AND ga.record_data ->> 'subject_code' = a ->> 'subject_code'
            AND (ga.record_data ->> 'index')::int = (a ->> 'index')::int
            AND (ga.record_data ->> 'selected')::int = (a ->> 'selected')::int)) THEN
      RAISE EXCEPTION 'R5_WEEKLY_ATTEMPT_CONTENT_CONFLICT' USING ERRCODE='42501';
    END IF;
    RETURN jsonb_build_object('ok', true, 'api', 'r5_weekly_assessment_upload', 'duplicate', true,
      'attempt_id', v_attempt, 'graded_by', 'server', 'status', public.r5_weekly_assessment_status(p_family_id, v_exam_date));
  END IF;

  v_rid := 'weekly-assessment:' || p_family_id || ':' || v_attempt;
  INSERT INTO public.growth_learning_records
    (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
  VALUES (v_rid, p_family_id, 'weekly-assessment', NULL, NULL,
    jsonb_build_object(
      'attempt_id', v_attempt, 'device_id', v_uid, 'exam_date', v_exam_date::text,
      'paper_week', v_paper_week, 'at', v_at::text, 'submitted_at', clock_timestamp()::text,
      'candidate_role', 'child', 'correct', v_all_correct, 'total', v_all_total,
      'accuracy_pct', round(v_all_correct * 100.0 / v_all_total, 1),
      'passed', v_all_passed, 'scores', v_subject_scores,
      'source', 'v6-weekly-exam', 'graded_by', 'server', 'version', 2),
    v_uid)
  ON CONFLICT (record_id) DO NOTHING;

  FOR v_answer IN SELECT * FROM jsonb_array_elements(v_answer_rows) LOOP
    v_rid := 'weekly-answer:' || p_family_id || ':' || v_attempt || ':' ||
             (v_answer ->> 'subject_code') || ':' || (v_answer ->> 'index');
    INSERT INTO public.growth_learning_records
      (record_id, family_id, record_type, subject, learning_day, record_data, created_by)
    VALUES (v_rid, p_family_id, 'weekly-assessment-answer', NULL, NULL, v_answer, v_uid)
    ON CONFLICT (record_id) DO NOTHING;
  END LOOP;

  v_result := public.r5_weekly_assessment_status(p_family_id, v_exam_date);
  RETURN jsonb_build_object('ok', true, 'api', 'r5_weekly_assessment_upload', 'duplicate', false,
    'attempt_id', v_attempt, 'graded_by', 'server', 'status', v_result);
END $function$
