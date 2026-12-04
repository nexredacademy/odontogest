-- 0001: seguridad base (roles, usuarios, sesiones, sucursales, profesionales, auditoría)

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$$;

CREATE TABLE roles (
  id smallint PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code IN ('ADMIN_GENERAL', 'ODONTOLOGO')),
  name text NOT NULL,
  description text
);

INSERT INTO roles (id, code, name, description) VALUES
  (1, 'ADMIN_GENERAL', 'Administrador general', 'Acceso global, autoriza descuentos, auditoría y configuración'),
  (2, 'ODONTOLOGO', 'Odontólogo', 'Acceso únicamente a pacientes asignados');

CREATE TABLE users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_id smallint NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
  username text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  failed_login_count integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT users_username_format CHECK (username ~ '^[a-z0-9._-]{3,40}$'),
  CONSTRAINT users_email_format CHECK (position('@' IN email) > 1)
);
CREATE UNIQUE INDEX users_username_uq ON users (username);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Tokens de renovación (se guarda solo el hash). family_id permite detectar reutilización.
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by uuid,
  source_ip text,
  user_agent text
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id) WHERE revoked_at IS NULL;
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE branches (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  internal_code text NOT NULL,
  commercial_name text NOT NULL,
  address text NOT NULL,
  city text NOT NULL,
  department text NOT NULL,
  phone text NOT NULL,
  email text,
  admin_responsible_name text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX branches_code_uq ON branches (upper(internal_code));
CREATE TRIGGER branches_set_updated_at BEFORE UPDATE ON branches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE professionals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL UNIQUE REFERENCES users (id) ON DELETE RESTRICT,
  license_number text,
  specialty text NOT NULL DEFAULT 'Odontología general',
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER professionals_set_updated_at BEFORE UPDATE ON professionals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE professional_branches (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  professional_id bigint NOT NULL REFERENCES professionals (id) ON DELETE RESTRICT,
  branch_id bigint NOT NULL REFERENCES branches (id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (professional_id, branch_id)
);

-- Auditoría: solo inserción. Protegida por permisos Y por trigger (incluso contra el dueño).
CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint REFERENCES users (id) ON DELETE RESTRICT,
  action text NOT NULL,
  entity_name text NOT NULL,
  entity_id text,
  branch_id bigint REFERENCES branches (id) ON DELETE RESTRICT,
  source_ip text,
  user_agent text,
  previous_values jsonb,
  new_values jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_name, entity_id);
CREATE INDEX audit_logs_user_idx ON audit_logs (user_id, created_at DESC);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

CREATE FUNCTION audit_logs_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs es append-only: % no permitido', TG_OP;
END
$$;
CREATE TRIGGER audit_logs_no_update_delete BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();

-- Permisos mínimos para el rol de la aplicación (sin DELETE en tablas de negocio)
GRANT USAGE ON SCHEMA public TO {{APP_ROLE}};
GRANT SELECT ON roles TO {{APP_ROLE}};
GRANT SELECT, INSERT, UPDATE ON users, branches, professionals, professional_branches TO {{APP_ROLE}};
GRANT SELECT, INSERT, UPDATE, DELETE ON refresh_tokens TO {{APP_ROLE}};
GRANT SELECT, INSERT ON audit_logs TO {{APP_ROLE}};
