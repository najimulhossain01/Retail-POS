export type ThermalWidth = '80mm' | '58mm';

export interface StoreSettings {
  storeName: string;
  gstin: string;
  phone: string;
  address: string;
  upiId?: string;
  email?: string;
  tagline?: string;
  currencySymbol: string;
}

export interface PrinterSettings {
  printerWidth: ThermalWidth;
  autoPrint: boolean;
  printBarcode: boolean;
  headerNote?: string;
  footerNote: string;
  printerName?: string;
}

export interface SystemSettings {
  store: StoreSettings;
  printer: PrinterSettings;
  allowNegativeStock: boolean;
  enableLoyalty: boolean;
  loyaltyPointsPerHundred: number;
}
