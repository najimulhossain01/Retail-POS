import { SystemSettings } from '../../../types/settings';
import { StorageService } from '../../../services/storageService';

const SETTINGS_STORAGE_KEY = 'pos_system_settings';

const DEFAULT_SETTINGS: SystemSettings = {
  store: {
    storeName: 'My Retail Supermarket',
    gstin: '19ABCDE1234F1Z5',
    phone: '+91 98765 43210',
    address: '123 Market Road, City Centre, West Bengal',
    currencySymbol: '₹',
  },
  printer: {
    printerWidth: '80mm',
    autoPrint: true,
    printBarcode: true,
    footerNote: 'Thank You! Visit Again.',
  },
  allowNegativeStock: false,
  enableLoyalty: true,
  loyaltyPointsPerHundred: 1,
};

export class SettingsService {
  static getSettings(): SystemSettings {
    return StorageService.get<SystemSettings>(SETTINGS_STORAGE_KEY, DEFAULT_SETTINGS);
  }

  static saveSettings(settings: SystemSettings): boolean {
    StorageService.set(SETTINGS_STORAGE_KEY, settings);
    return true;
  }

  static updateStoreSettings(store: Partial<SystemSettings['store']>): SystemSettings {
    const current = this.getSettings();
    const updated: SystemSettings = {
      ...current,
      store: { ...current.store, ...store },
    };
    this.saveSettings(updated);
    return updated;
  }

  static updatePrinterSettings(printer: Partial<SystemSettings['printer']>): SystemSettings {
    const current = this.getSettings();
    const updated: SystemSettings = {
      ...current,
      printer: { ...current.printer, ...printer },
    };
    this.saveSettings(updated);
    return updated;
  }
}

export default SettingsService;
