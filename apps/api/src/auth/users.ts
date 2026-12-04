import '../db/types.js';
import type { Pool } from 'pg';

export type RoleCode = 'ADMIN_GENERAL' | 'ODONTOLOGO';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  fullName: string;
  roleCode: RoleCode;
  mustChangePassword: boolean;
  professionalId: number | null;
  branchIds: number[];
}

interface UserRow {
  id: number;
  username: string;
  email: string;
  full_name: string;
  must_change_password: boolean;
  is_active: boolean;
  deleted_at: Date | null;
  role_code: RoleCode;
  professional_id: number | null;
  professional_active: boolean | null;
}

// Fuente de verdad de los permisos: se lee de la base de datos en cada petición.
export async function loadAuthUser(pool: Pool, userId: number): Promise<AuthUser | null> {
  const r = await pool.query<UserRow>(
    `SELECT u.id, u.username, u.email, u.full_name, u.must_change_password, u.is_active, u.deleted_at,
            r.code AS role_code, p.id AS professional_id, p.is_active AS professional_active
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN professionals p ON p.user_id = u.id
      WHERE u.id = $1`,
    [userId],
  );
  const row = r.rows[0];
  if (!row || !row.is_active || row.deleted_at) return null;
  if (row.role_code === 'ODONTOLOGO' && (row.professional_id === null || !row.professional_active)) return null;

  let branchIds: number[] = [];
  if (row.professional_id !== null) {
    const b = await pool.query<{ branch_id: number }>(
      `SELECT pb.branch_id
         FROM professional_branches pb
         JOIN branches br ON br.id = pb.branch_id
        WHERE pb.professional_id = $1 AND pb.is_active AND br.is_active
        ORDER BY pb.branch_id`,
      [row.professional_id],
    );
    branchIds = b.rows.map((x) => x.branch_id);
  }

  return {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    roleCode: row.role_code,
    mustChangePassword: row.must_change_password,
    professionalId: row.professional_id,
    branchIds,
  };
}
