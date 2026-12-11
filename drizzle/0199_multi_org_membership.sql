-- Stage 3 (product separation) — one login, several companies.
--
-- A person keeps ONE Supabase login (auth.users) and gets one app_users row
-- PER organisation they belong to. Role grants (user_roles, app_user_roles)
-- already hang off app_users.id, so each membership carries its own roles and
-- a grant in one company can never apply in another. The active company is
-- chosen with the in-app switcher (cookie), resolved server-side against the
-- caller's own memberships.
--
-- Uniqueness moves from global to per-organisation:
--   auth_user_id  UNIQUE  → UNIQUE (auth_user_id, organization_id)
--   email         UNIQUE  → UNIQUE (email, organization_id)
-- Production at authoring time: 25 rows, all emails / auth ids distinct, so
-- the new constraints hold trivially.

ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS app_users_auth_user_id_key;
ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS app_users_email_key;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_users_auth_user_org_key') THEN
    ALTER TABLE public.app_users
      ADD CONSTRAINT app_users_auth_user_org_key UNIQUE (auth_user_id, organization_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_users_email_org_key') THEN
    ALTER TABLE public.app_users
      ADD CONSTRAINT app_users_email_org_key UNIQUE (email, organization_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS app_users_auth_user_idx ON public.app_users (auth_user_id);

-- provision_app_user is now per-organisation: it finds or creates the
-- membership row for (auth user, organisation) and grants roles on THAT row.
-- Previously it looked the user up by auth id alone, so inviting an existing
-- account granted roles to its row in whatever organisation it lived in.
CREATE OR REPLACE FUNCTION public.provision_app_user(
  p_auth_user_id uuid,
  p_email text,
  p_full_name text,
  p_organization_id uuid,
  p_role_key_internal text DEFAULT 'super_admin',
  p_role_key_cabinet  text DEFAULT 'admin'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app_user_id uuid;
BEGIN
  IF p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'provision_app_user: p_auth_user_id is required';
  END IF;
  IF p_email IS NULL OR length(trim(p_email)) = 0 THEN
    RAISE EXCEPTION 'provision_app_user: p_email is required';
  END IF;
  IF p_organization_id IS NULL THEN
    RAISE EXCEPTION 'provision_app_user: p_organization_id is required';
  END IF;

  SELECT id INTO v_app_user_id
    FROM public.app_users
   WHERE auth_user_id = p_auth_user_id
     AND organization_id = p_organization_id;

  IF v_app_user_id IS NULL THEN
    -- A pre-provisioned (auth-less) row for this email IN THIS ORGANISATION
    -- is linked instead of inserting a duplicate.
    SELECT id INTO v_app_user_id
      FROM public.app_users
     WHERE lower(email) = lower(p_email)
       AND organization_id = p_organization_id
       AND auth_user_id IS NULL
     LIMIT 1;
    IF v_app_user_id IS NOT NULL THEN
      UPDATE public.app_users
         SET auth_user_id = p_auth_user_id,
             full_name    = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
             status       = CASE WHEN status = 'invited' THEN 'active' ELSE status END,
             updated_at   = now()
       WHERE id = v_app_user_id;
    ELSE
      INSERT INTO public.app_users (
        auth_user_id, email, full_name, organization_id, status, timezone
      ) VALUES (
        p_auth_user_id,
        lower(trim(p_email)),
        COALESCE(NULLIF(trim(p_full_name), ''), p_email),
        p_organization_id,
        'active',
        'Asia/Makassar'
      ) RETURNING id INTO v_app_user_id;
    END IF;
  END IF;

  IF p_role_key_internal IS NOT NULL THEN
    PERFORM public.assign_user_role(v_app_user_id, p_role_key_internal, NULL, NULL);
  END IF;

  IF p_role_key_cabinet IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.app_user_roles
     WHERE user_id = v_app_user_id
       AND role_key = p_role_key_cabinet
       AND scope = 'company_wide'
       AND is_active = true
  ) THEN
    INSERT INTO public.app_user_roles (user_id, role_key, scope, is_primary, is_active)
    VALUES (v_app_user_id, p_role_key_cabinet, 'company_wide', true, true);
  END IF;

  RETURN v_app_user_id;
END;
$$;
COMMENT ON FUNCTION public.provision_app_user IS 'Stage 3 (0199) — per-organisation membership: finds/creates the app_users row for (auth user, organisation) and grants roles on it. Idempotent.';
