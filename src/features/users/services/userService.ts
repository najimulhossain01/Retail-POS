import { getDb } from '../../../services/database';
import { notifyDbUpdated } from '../../../services/syncProcessor';
import { triggerV3Sync } from '../../../services/v3SyncService';
import { User, UserCreateInput, UserUpdateInput } from '../types';

/**
 * Ensures default store administrative account is initialized
 * if the local SQLite database is completely fresh.
 * Only the Master Administrator ('admin' / 'admin') is initialized.
 */
export async function initDefaultUsers(): Promise<void> {
  const db = await getDb();
  try {
    await db.execute(`DELETE FROM users WHERE LOWER(role) != 'admin';`);
    const rows = await db.select<{ count: number }[]>(
      "SELECT count(*) as count FROM users WHERE LOWER(role) = 'admin';"
    );
    const count = rows && rows[0] ? Number(rows[0].count) : 0;
    if (count === 0) {
      await db.execute(
        `INSERT INTO users (username, password, fullname, role, phone_number, store_id, is_active)
         VALUES 
           ('admin', 'admin', 'Shop Owner', 'admin', '', (SELECT id FROM stores ORDER BY id ASC LIMIT 1), 1);`
      );
      notifyDbUpdated('all');
    }
  } catch (err) {
    console.warn('[UserService] initDefaultUsers note:', err);
  }
}

/**
 * Fetches Shop Owner accounts from SQLite.
 */
export async function fetchUsers(): Promise<User[]> {
  await initDefaultUsers();
  const db = await getDb();
  const rawList = await db.select<any[]>(
    `SELECT id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at
     FROM users 
     WHERE LOWER(role) = 'admin'
     ORDER BY fullname ASC;`
  );

  return rawList.map((u) => ({
    id: u.id,
    username: u.username,
    name: u.fullname || u.username,
    fullname: u.fullname || u.username,
    full_name: u.fullname || u.username,
    role: 'admin',
    phone_number: u.phone_number || '',
    phone: u.phone_number || '',
    store_id: u.store_id || null,
    is_active: u.is_active === 1 || u.is_active === true,
    status: (u.is_active === 1 || u.is_active === true) ? 'Active' : 'Suspended',
    created_at: u.created_at,
    updated_at: u.updated_at,
  }));
}

/**
 * Fetches a single user by their primary ID.
 */
export async function fetchUserById(id: number): Promise<User | null> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at
     FROM users 
     WHERE id = $1 
     LIMIT 1;`,
    [id]
  );

  if (!rows || rows.length === 0) return null;
  const u = rows[0];
  return {
    id: u.id,
    username: u.username,
    name: u.fullname || u.username,
    fullname: u.fullname || u.username,
    full_name: u.fullname || u.username,
    role: 'admin',
    phone_number: u.phone_number || '',
    phone: u.phone_number || '',
    store_id: u.store_id || null,
    is_active: u.is_active === 1 || u.is_active === true,
    status: (u.is_active === 1 || u.is_active === true) ? 'Active' : 'Suspended',
    created_at: u.created_at,
    updated_at: u.updated_at,
  };
}

/**
 * Creates a new staff member account in SQLite.
 */
export async function createUser(input: UserCreateInput): Promise<User> {
  const cleanUsername = (input.username || '').trim().toLowerCase();
  const cleanFullName = (input.full_name || '').trim();
  const cleanPassword = (input.password || '').trim();
  const cleanPhone = (input.phone || '').trim();
  const role = 'admin';
  const isActive = input.is_active !== undefined ? input.is_active : 1;

  if (!cleanUsername) {
    throw new Error('Username is required.');
  }
  if (!cleanFullName) {
    throw new Error('Full Name is required.');
  }
  if (!cleanPassword || cleanPassword.length < 3) {
    throw new Error('Password must be at least 3 characters long.');
  }

  const db = await getDb();

  // Check unique username constraint
  const existing = await db.select<any[]>(
    'SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1;',
    [cleanUsername]
  );
  if (existing && existing.length > 0) {
    throw new Error(`Username "${cleanUsername}" is already in use. Please pick another username.`);
  }

  const res = await db.execute(
    `INSERT INTO users (username, password, fullname, role, phone_number, store_id, is_active)
     VALUES ($1, $2, $3, $4, $5, (SELECT id FROM stores ORDER BY id ASC LIMIT 1), $6);`,
    [cleanUsername, cleanPassword, cleanFullName, role, cleanPhone, isActive]
  );

  notifyDbUpdated('all');
  triggerV3Sync();

  const newId = res.lastInsertId || 0;
  const created = await fetchUserById(newId);
  if (!created) {
    return {
      id: newId,
      username: cleanUsername,
      name: cleanFullName,
      full_name: cleanFullName,
      role,
      phone: cleanPhone,
      is_active: isActive === 1,
      status: isActive === 1 ? 'Active' : 'Suspended',
    };
  }
  return created;
}

/**
 * Updates an existing staff account.
 */
export async function updateUser(id: number, input: UserUpdateInput): Promise<User> {
  const db = await getDb();

  const existing = await fetchUserById(id);
  if (!existing) {
    throw new Error(`Staff member #${id} not found.`);
  }

  const cleanUsername = input.username !== undefined ? input.username.trim().toLowerCase() : undefined;
  const cleanFullName = input.full_name !== undefined ? input.full_name.trim() : undefined;
  const cleanPassword = input.password !== undefined ? input.password.trim() : undefined;
  const cleanPhone = input.phone !== undefined ? input.phone.trim() : undefined;
  const role = input.role;
  const isActive = input.is_active;

  // If username is changing, ensure it remains unique
  if (cleanUsername && cleanUsername !== existing.username.toLowerCase()) {
    const dupes = await db.select<any[]>(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id != $2 LIMIT 1;',
      [cleanUsername, id]
    );
    if (duesUniqueCheck(dupes)) {
      throw new Error(`Username "${cleanUsername}" is already taken by another staff account.`);
    }
  }

  if (cleanPassword) {
    if (cleanPassword.length < 3) {
      throw new Error('New password must be at least 3 characters long.');
    }
    await db.execute(
      `UPDATE users 
       SET username = COALESCE($1, username),
           fullname = COALESCE($2, fullname),
           role = COALESCE($3, role),
           phone_number = COALESCE($4, phone_number),
           is_active = COALESCE($5, is_active),
           password = $6,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $7;`,
      [
        cleanUsername || null,
        cleanFullName || null,
        role || null,
        cleanPhone !== undefined ? cleanPhone : null,
        isActive !== undefined ? isActive : null,
        cleanPassword,
        id,
      ]
    );
  } else {
    await db.execute(
      `UPDATE users 
       SET username = COALESCE($1, username),
           fullname = COALESCE($2, fullname),
           role = COALESCE($3, role),
           phone_number = COALESCE($4, phone_number),
           is_active = COALESCE($5, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6;`,
      [
        cleanUsername || null,
        cleanFullName || null,
        role || null,
        cleanPhone !== undefined ? cleanPhone : null,
        isActive !== undefined ? isActive : null,
        id,
      ]
    );
  }

  notifyDbUpdated('all');
  triggerV3Sync();

  const updated = await fetchUserById(id);
  if (!updated) {
    throw new Error('Failed to retrieve updated staff record.');
  }
  return updated;
}

function duesUniqueCheck(dupes: any[] | null): boolean {
  return Boolean(dupes && dupes.length > 0);
}

/**
 * Toggles an account's active status between Active (1) and Suspended (0).
 */
export async function toggleUserStatus(id: number): Promise<User> {
  const existing = await fetchUserById(id);
  if (!existing) {
    throw new Error(`Staff member #${id} not found.`);
  }

  const newStatus = existing.is_active ? 0 : 1;
  const db = await getDb();
  await db.execute(
    'UPDATE users SET is_active = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2;',
    [newStatus, id]
  );

  notifyDbUpdated('all');
  triggerV3Sync();

  const updated = await fetchUserById(id);
  if (!updated) throw new Error('User not found after status toggle.');
  return updated;
}

/**
 * Permanently removes a staff user account from SQLite.
 */
export async function deleteUser(id: number): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM users WHERE id = $1;', [id]);
  notifyDbUpdated('all');
  triggerV3Sync();
}

/**
 * Compatibility class wrapper for existing imports.
 */
export class UserService {
  static getUsers = fetchUsers;
  static fetchUsers = fetchUsers;
  static fetchUserById = fetchUserById;
  static createUser = createUser;
  static updateUser = updateUser;
  static toggleUserStatus = toggleUserStatus;
  static deleteUser = deleteUser;
}

export default UserService;
