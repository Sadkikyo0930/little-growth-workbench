CREATE OR REPLACE FUNCTION public.r5_safe_ts(p_text text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$ BEGIN IF p_text IS NULL OR p_text !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])[T ]' THEN RETURN NULL; END IF; RETURN p_text::timestamptz; EXCEPTION WHEN others THEN RETURN NULL; END; $function$
