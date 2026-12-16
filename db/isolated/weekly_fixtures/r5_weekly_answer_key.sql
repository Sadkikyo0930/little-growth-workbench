CREATE OR REPLACE FUNCTION public.r5_weekly_answer_key(p_paper_week text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT public.r5_weekly_answer_key_all() -> p_paper_week;
$function$;
