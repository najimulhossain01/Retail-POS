export const APP_ROUTES = {
  LOGIN: '/login',
  ROOT: '/',
  BILLING: '/billing',
  INVENTORY: '/inventory',
  PURCHASES: '/purchases',
  SALES: '/sales',
  SALES_HISTORY: '/sales-history',
  CUSTOMERS: '/customers',
  GST_REPORT: '/gst-report',
  REPORTS: '/reports',
  USERS: '/users',
  SETTINGS: '/settings',
} as const;

export type AppRoute = typeof APP_ROUTES[keyof typeof APP_ROUTES];
