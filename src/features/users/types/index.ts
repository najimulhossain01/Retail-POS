import { UserRole } from '../../../types/auth';

export * from '../../../types/auth';

export interface StaffMember {
  id: number;
  name: string;
  phone: string;
  address: string;
  salary: number;
  created_at?: string;
  updated_at?: string;
}

export interface StaffInput {
  name: string;
  phone: string;
  address?: string;
  salary: number;
}

export interface StaffSummaryStats {
  totalStaffs: number;
  totalMonthlySalary: number;
  averageSalary: number;
}

export interface UserCreateInput {
  username: string;
  password: string;
  full_name: string;
  role: UserRole;
  phone?: string;
  is_active?: number;
}

export interface UserUpdateInput {
  username?: string;
  password?: string;
  full_name?: string;
  role?: UserRole;
  phone?: string;
  is_active?: number;
}

export interface StaffStatsData {
  totalStaff: number;
  totalAdmins: number;
  totalSuspended: number;
}
