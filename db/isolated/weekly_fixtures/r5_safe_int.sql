CREATE OR REPLACE FUNCTION public.r5_safe_int(p_text text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$ BEGIN IF p_text IS NULL OR p_text !~ '^-?[0-9]{1,9}$' THEN RETURN NULL; END IF; RETURN p_text::integer; EXCEPTION WHEN others THEN RETURN NULL; END; $function$
