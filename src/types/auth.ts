export type UserRole = 'admin';

export interface User {
  id: string | number;
  uuid?: string;
  name?: string;
  full_name?: string;
  username: string;
  password_hash?: string;
  role: UserRole;
  email?: string;
  phone?: string | null;
  status?: 'Active' | 'Suspended';
  store_id?: number | null;
  store_name?: string | null;
  is_active?: number | boolean;
  createdAt?: string;
  created_at?: string;
  updated_at?: string;
  lastLogin?: string;
}

// UserProfile alias for compatibility
export type UserProfile = User;

export interface LoginCredentials {
  username: string;
  password?: string;
}

export interface AuthResponse {
  success: boolean;
  user: User | null;
  message?: string;
}

export interface UserPermissions {
  canAccessBilling: boolean;
  canAccessInventory: boolean;
  canAccessPurchases: boolean;
  canAccessSales: boolean;
  canAccessCustomers: boolean;
  canAccessReports: boolean;
  canAccessUsers: boolean;
  canAccessSettings: boolean;
  canApplyCustomDiscount: boolean;
  canRefundSale: boolean;
}
