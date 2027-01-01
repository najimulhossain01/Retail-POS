import { SystemSettings } from '../../../types/settings';
import { StorageService } from '../../../services/storageService';

const SETTINGS_STORAGE_KEY = 'pos_system_settings';

const LEGACY_STORE_PLACEHOLDERS = {
  storeName: new Set(['My Retail Supermarket', 'Retail Sathi Supermarket', 'Retail POS Supermarket']),
  gstin: new Set(['19ABCDE1234F1Z5', '29AAAAA0000A1Z5']),
  phone: new Set(['+91 98765 43210']),
  address: new Set([
    '123 Market Road, City Centre, West Bengal',
    '123 Market Road,City Centre,West Bengal',
    '123 Commercial Street, Market Area',
  ]),
} as const;

export type LegacyStorePlaceholderField = keyof typeof LEGACY_STORE_PLACEHOLDERS;

/**
 * Strips legacy auto-seeded placeholder Store Identity values while preserving user-entered values.
 */
export function stripLegacyStorePlaceholder(
  field: LegacyStorePlaceholderField,
  value?: string | null
): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  return LEGACY_STORE_PLACEHOLDERS[field].has(trimmed) ? '' : trimmed;
}

const DEFAULT_SETTINGS: SystemSettings = {
  store: {
    storeName: '',
    gstin: '',
    phone: '',
    address: '',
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
    const settings = StorageService.get<SystemSettings>(SETTINGS_STORAGE_KEY, DEFAULT_SETTINGS);
    if (!settings?.store) return DEFAULT_SETTINGS;

    const cleanedStore = {
      ...settings.store,
      storeName: stripLegacyStorePlaceholder('storeName', settings.store.storeName),
      gstin: stripLegacyStorePlaceholder('gstin', settings.store.gstin),
      phone: stripLegacyStorePlaceholder('phone', settings.store.phone),
      address: stripLegacyStorePlaceholder('address', settings.store.address),
    };

    const changed =
      cleanedStore.storeName !== (settings.store.storeName || '') ||
      cleanedStore.gstin !== (settings.store.gstin || '') ||
      cleanedStore.phone !== (settings.store.phone || '') ||
      cleanedStore.address !== (settings.store.address || '');

    const normalized: SystemSettings = { ...settings, store: cleanedStore };
    if (changed) {
      StorageService.set(SETTINGS_STORAGE_KEY, normalized);
    }
    return normalized;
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
