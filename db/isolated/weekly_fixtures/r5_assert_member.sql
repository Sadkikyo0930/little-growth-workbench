CREATE OR REPLACE FUNCTION public.r5_assert_member(p_family_id text, p_parent boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE claims jsonb; uid text; role_name text;
BEGIN
 claims:=COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 uid:=claims->>'sub'; role_name:=claims->>'role';
 IF role_name IS DISTINCT FROM 'authenticated' OR uid IS NULL OR length(uid)<1 THEN
  RAISE EXCEPTION 'R5_AUTH_REQUIRED' USING ERRCODE='28000';
 END IF;

 -- (a) a real family member, exactly as before
 IF EXISTS (SELECT 1 FROM public.growth_family_members m
    WHERE m.family_id=p_family_id AND m.user_id=uid
      AND m.member_role IN ('owner','parent','grandparent')
      AND (NOT p_parent OR m.member_role IN ('owner','parent'))) THEN
  RETURN uid;
 END IF;

 -- (b) a device bound to this family by a parent. Child play only, never parent ops.
 IF NOT p_parent AND EXISTS (SELECT 1 FROM public.r5_device d
    WHERE d.device_uid=uid AND d.family_id=p_family_id AND d.revoked_at IS NULL) THEN
  UPDATE public.r5_device SET last_seen=clock_timestamp()
   WHERE device_uid=uid AND family_id=p_family_id;
  RETURN uid;
 END IF;

 RAISE EXCEPTION 'R5_MEMBER_DENIED' USING ERRCODE='42501';
END $function$
