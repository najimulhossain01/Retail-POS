import { supabase, isSupabaseConfigured } from '../../../db';
import { User, LoginCredentials, AuthResponse, UserRole, UserProfile } from '../../../types/auth';
import { getDb } from '../../../services/database';
import { triggerV3Sync } from '../../../services/v3SyncService';

const STORAGE_KEY = 'retail_pos_user';

export const DEMO_USERS: User[] = [
  {
    id: 'usr-1',
    name: 'Shop Owner',
    full_name: 'Shop Owner',
    username: 'admin',
    role: 'admin',
    status: 'Active',
    lastLogin: '2026-10-23 10:00',
  },
];

export class AuthService {
  /**
   * Authenticate Shop Owner with username and password.
   */
  static async login(credentials: LoginCredentials): Promise<AuthResponse> {
    const { username, password } = credentials;
    const cleanUsername = username.trim().toLowerCase();
    const cleanPassword = (password || '').trim();

    if (!cleanUsername) {
      return { success: false, user: null, message: 'Username is required.' };
    }

    // 1. Local SQLite database authentication (Instant 0ms offline-first verification)
    try {
      const db = await getDb();
      const dbUsers = await db.select<any[]>(
        'SELECT id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1;',
        [cleanUsername]
      );
      if (dbUsers && dbUsers.length > 0) {
        const u = dbUsers[0];
        if (String(u.role || '').toLowerCase() !== 'admin') {
          return {
            success: false,
            user: null,
            message: 'Access denied. Only Shop Owner accounts can sign in.',
          };
        }

        if (u.is_active === 0 || u.is_active === false) {
          return {
            success: false,
            user: null,
            message: 'This account has been deactivated.',
          };
        }

        const storedPass = String(u.password || '');
        const validPass = cleanPassword === storedPass;

        if (validPass) {
          const displayName = u.fullname || u.username;
          const phoneNumber = u.phone_number || '';
          const authenticatedUser: User = {
            id: u.id,
            name: displayName,
            fullname: displayName,
            full_name: displayName,
            username: u.username,
            role: 'admin',
            phone_number: phoneNumber,
            phone: phoneNumber,
            store_id: u.store_id ?? null,
            is_active: true,
            status: 'Active',
            created_at: u.created_at,
            updated_at: u.updated_at,
            lastLogin: new Date().toLocaleString(),
          };
          this.setCurrentUser(authenticatedUser);
          return { success: true, user: authenticatedUser };
        }
        return { success: false, user: null, message: 'Invalid password. Please check your credentials.' };
      }
    } catch (sqliteErr) {
      console.warn('[AuthService] Local SQLite auth lookup error:', sqliteErr);
    }

    // 2. Fallback for initial setup if users table could not be queried
    const matchedUser = DEMO_USERS.find((u) => u.username.toLowerCase() === cleanUsername);

    if (matchedUser) {
      const validPass = cleanUsername === 'admin' && cleanPassword === 'admin';

      if (validPass) {
        const authenticatedUser: User = {
          ...matchedUser,
          lastLogin: new Date().toLocaleString(),
        };
        this.setCurrentUser(authenticatedUser);
        return { success: true, user: authenticatedUser };
      }
      return { success: false, user: null, message: 'Invalid password. Please check your credentials.' };
    }

    // 3. Try Supabase cloud auth if configured and online
    if (isSupabaseConfigured() && navigator.onLine) {
      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: `${cleanUsername}@retailpos.local`,
          password: cleanPassword,
        });

        if (!error && data.user) {
          const role = String(data.user.user_metadata?.role || 'admin').toLowerCase();
          if (role !== 'admin') {
            return {
              success: false,
              user: null,
              message: 'Access denied. Only Shop Owner accounts can sign in.',
            };
          }
          const user: User = {
            id: data.user.id,
            name: data.user.user_metadata?.name || cleanUsername,
            username: cleanUsername,
            role: 'admin',
            email: data.user.email,
            status: 'Active',
            lastLogin: new Date().toISOString(),
          };
          this.setCurrentUser(user);
          return { success: true, user };
        }
      } catch (err) {
        console.warn('[AuthService] Supabase cloud auth failed:', err);
      }
    }

    return { success: false, user: null, message: 'User not found. Please verify your username.' };
  }

  /**
   * Updates the Shop Owner login username, display name, phone number, and/or password in SQLite and triggers cloud sync.
   */
  static async updateOwnerCredentials(input: {
    currentPassword: string;
    newUsername: string;
    newFullName: string;
    newPhoneNumber?: string;
    newPassword?: string;
  }): Promise<User> {
    const cleanUsername = (input.newUsername || '').trim().toLowerCase();
    const cleanFullName = (input.newFullName || '').trim();
    const cleanCurrentPass = (input.currentPassword || '').trim();
    const cleanNewPass = (input.newPassword || '').trim();
    const hasPhoneUpdate = input.newPhoneNumber !== undefined;
    const cleanPhone = (input.newPhoneNumber || '').trim();

    if (!cleanFullName) {
      throw new Error('Owner display name is required.');
    }
    if (!cleanUsername || !/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)) {
      throw new Error('Username may only contain letters, numbers, dots, underscores, and dashes.');
    }
    if (!cleanCurrentPass) {
      throw new Error('Current password is required to update login credentials.');
    }
    if (cleanNewPass && cleanNewPass.length < 3) {
      throw new Error('New password must be at least 3 characters long.');
    }

    const db = await getDb();
    const session = this.getCurrentUser();
    const storeRows = await db.select<{ id: number }[]>(
      'SELECT id FROM stores ORDER BY id ASC LIMIT 1;'
    );
    const localStoreId = storeRows?.[0]?.id ?? null;

    let rows = session && typeof session.id === 'number'
      ? await db.select<any[]>(
          "SELECT id, username, password, fullname, role, phone_number, store_id, is_active FROM users WHERE id = $1 AND LOWER(role) = 'admin' LIMIT 1;",
          [session.id]
        )
      : [];

    if (!rows || rows.length === 0) {
      rows = await db.select<any[]>(
        "SELECT id, username, password, fullname, role, phone_number, store_id, is_active FROM users WHERE LOWER(role) = 'admin' ORDER BY id ASC LIMIT 1;"
      );
    }

    let ownerId: number;
    let resolvedPhone = cleanPhone;
    let resolvedStoreId = localStoreId;
    if (!rows || rows.length === 0) {
      if (cleanCurrentPass !== 'admin') {
        throw new Error('Current password is incorrect.');
      }
      const inserted = await db.execute(
        `INSERT INTO users (username, password, fullname, role, phone_number, store_id, is_active)
         VALUES ($1, $2, $3, 'admin', $4, $5, 1);`,
        [cleanUsername, cleanNewPass || cleanCurrentPass, cleanFullName, resolvedPhone, resolvedStoreId]
      );
      ownerId = Number(inserted.lastInsertId) || 1;
    } else {
      const owner = rows[0];
      if (String(owner.password || '') !== cleanCurrentPass) {
        throw new Error('Current password is incorrect.');
      }
      ownerId = Number(owner.id);
      const nextPassword = cleanNewPass || String(owner.password || cleanCurrentPass);
      resolvedPhone = hasPhoneUpdate ? cleanPhone : String(owner.phone_number || '');
      resolvedStoreId = owner.store_id ?? localStoreId;
      await db.execute(
        `UPDATE users
         SET username = $1,
             fullname = $2,
             password = $3,
             phone_number = $4,
             store_id = COALESCE(store_id, $5),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $6;`,
        [cleanUsername, cleanFullName, nextPassword, resolvedPhone, localStoreId, ownerId]
      );
    }

    triggerV3Sync(200);

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('pos_last_username', cleanUsername);
    }

    const updatedUser: User = {
      ...(session || {}),
      id: ownerId,
      username: cleanUsername,
      name: cleanFullName,
      fullname: cleanFullName,
      full_name: cleanFullName,
      role: 'admin',
      phone_number: resolvedPhone,
      phone: resolvedPhone,
      store_id: resolvedStoreId,
      status: 'Active',
      is_active: true,
    };
    this.setCurrentUser(updatedUser);
    return updatedUser;
  }

  /**
   * Sign out current session
   */
  static async logout(): Promise<void> {
    if (isSupabaseConfigured()) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('[AuthService] Supabase logout warning:', err);
      }
    }
    localStorage.removeItem(STORAGE_KEY);
  }

  /**
   * Retrieve currently signed in user
   */
  static getCurrentUser(): User | null {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved) as User;
      if (!parsed || String(parsed.role || '').toLowerCase() !== 'admin') {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Persist user session to local storage
   */
  static setCurrentUser(user: User | null): void {
    if (user) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  /**
   * Check if current session is authenticated
   */
  static isAuthenticated(): boolean {
    return Boolean(this.getCurrentUser());
  }

  /**
   * Check if user has required role
   */
  static hasRole(allowedRoles: UserRole[]): boolean {
    const user = this.getCurrentUser();
    if (!user) return false;
    return allowedRoles.includes(user.role);
  }
}

export type AuthResult = AuthResponse;

export function getStoredSession(): UserProfile | null {
  return AuthService.getCurrentUser();
}

export function setStoredSession(user: UserProfile | null): void {
  AuthService.setCurrentUser(user);
}

export function clearStoredSession(): void {
  AuthService.setCurrentUser(null);
  AuthService.logout();
}

export async function authenticate(username: string, password: string = ''): Promise<AuthResult> {
  return AuthService.login({ username, password });
}

export default AuthService;
