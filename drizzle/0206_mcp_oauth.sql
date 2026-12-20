-- OAuth 2.1 for the Arconique OS MCP connector (/api/mcp), so claude.ai
-- custom connectors can sign in (authorization code + PKCE S256, dynamic
-- client registration, rotating refresh tokens).
--
-- Only SHA-256 hashes of codes and tokens are stored. A grant = one user's
-- consent for one org + client; revoking a grant revokes all its tokens.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.oauth_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL UNIQUE,
  client_name text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oauth_clients_created_idx ON public.oauth_clients (created_at DESC);

CREATE TABLE IF NOT EXISTS public.oauth_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  scope text NOT NULL DEFAULT 'mcp:read',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid
);
CREATE INDEX IF NOT EXISTS oauth_grants_org_idx ON public.oauth_grants (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.oauth_auth_codes (
  code_hash text PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES public.oauth_grants(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.oauth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
  grant_id uuid NOT NULL REFERENCES public.oauth_grants(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oauth_tokens_grant_idx ON public.oauth_tokens (grant_id);
