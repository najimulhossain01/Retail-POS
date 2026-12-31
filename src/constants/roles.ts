import { UserRole, UserPermissions } from '../types/auth';

export const USER_ROLES: { [key in UserRole]: string } = {
  admin: 'Shop Owner',
};

export const ROLE_PERMISSIONS: Record<UserRole, UserPermissions> = {
  admin: {
    canAccessBilling: true,
    canAccessInventory: true,
    canAccessPurchases: true,
    canAccessSales: true,
    canAccessCustomers: true,
    canAccessReports: true,
    canAccessUsers: true,
    canAccessSettings: true,
    canApplyCustomDiscount: true,
    canRefundSale: true,
  },
};
