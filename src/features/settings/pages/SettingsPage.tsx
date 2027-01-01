import React, { useState, useEffect } from 'react';
import { Save, Store, Printer, Database, Monitor, CheckCircle2, Key, Lock, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { getCounterId, saveCounterId, SINGLE_COUNTER_ID, getDevicePrinterSettings, saveDevicePrinterSettings } from '../../../services/deviceSettingsService';
import { getAvailablePrinters, PrinterDevice } from '../../../services/escposService';
import { SettingsService } from '../services/settingsService';
import { syncAllLocalDataToSupabase, pullStoreDataFromCloud } from '../../../services/v3SyncService';
import {
  getActiveLicense,
  activateLicense,
  refreshActiveLicenseStatus,
  isLicenseExpired,
  StoreLicenseInfo,
} from '../../../services/licenseService';
import { getActiveOrFirstStore, updateStore } from '../../stores/services/storeService';
import { useAuth } from '../../auth/context/AuthContext';
import AuthService from '../../auth/services/authService';

export function SettingsPage() {
  const { user, refreshSessionUser } = useAuth();
  const counterId = SINGLE_COUNTER_ID;
  const [storeName, setStoreName] = useState('');
  const [gstin, setGstin] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [upiId, setUpiId] = useState('');
  const [printerWidth, setPrinterWidth] = useState<'80mm' | '58mm'>('80mm');
  const [autoPrint, setAutoPrint] = useState(true);
  const [printers, setPrinters] = useState<PrinterDevice[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState<string>('');
  const [isRefreshingPrinters, setIsRefreshingPrinters] = useState(false);
  const [testPrintStatus, setTestPrintStatus] = useState<{ type: 'loading' | 'success' | 'error'; text: string } | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [licenseInfo, setLicenseInfo] = useState<StoreLicenseInfo | null>(null);
  const [licenseInput, setLicenseInput] = useState('');
  const [isActivatingLicense, setIsActivatingLicense] = useState(false);
  const [isCheckingLicense, setIsCheckingLicense] = useState(false);
  const [licenseMsg, setLicenseMsg] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  // Shop Owner Account & Login Credentials
  const [ownerFullName, setOwnerFullName] = useState(() => user?.fullname || user?.full_name || user?.name || 'Shop Owner');
  const [ownerUsername, setOwnerUsername] = useState(() => user?.username || 'admin');
  const [ownerPhone, setOwnerPhone] = useState(() => user?.phone_number || user?.phone || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showOwnerPasswords, setShowOwnerPasswords] = useState(false);
  const [isUpdatingOwner, setIsUpdatingOwner] = useState(false);
  const [ownerAuthMsg, setOwnerAuthMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    // 1. Enforce locked single counter ID ('C1') in local device_settings
    getCounterId().catch(() => { });

    // 2. Load active store license, then verify live status against Supabase when registered
    getActiveLicense().then((lic) => {
      setLicenseInfo(lic);
      if (lic && lic.licenseKey && !lic.isDemo) {
        setLicenseInput(lic.licenseKey);
        setIsCheckingLicense(true);
        refreshActiveLicenseStatus()
          .then((check) => {
            setLicenseInfo(check.license);
            if (!check.valid && check.checkedOnline && check.message) {
              setLicenseMsg({ type: 'error', text: check.message });
            }
          })
          .catch(() => { })
          .finally(() => setIsCheckingLicense(false));
      }
    });

    // 3. Load system & store settings
    try {
      const s = SettingsService.getSettings();
      if (s) {
        if (s.store) {
          setStoreName(s.store.storeName || '');
          setGstin(s.store.gstin || '');
          setPhone(s.store.phone || '');
          setAddress(s.store.address || '');
          if (s.store.upiId !== undefined) setUpiId(s.store.upiId || '');
        }
        if (s.printer) {
          setPrinterWidth(s.printer.printerWidth === '58mm' ? '58mm' : '80mm');
          setAutoPrint(s.printer.autoPrint !== false);
        }
      }

      getActiveOrFirstStore().then((st) => {
        if (st) {
          setStoreName(st.name || '');
          setGstin(st.gstin || '');
          setPhone(st.phone || '');
          setAddress(st.address || '');
          setUpiId(st.upi_id || '');
        }
      }).catch(() => { });

      // 4. Discover connected printers and device configuration
      Promise.all([
        getAvailablePrinters().catch(() => []),
        getDevicePrinterSettings().catch(() => ({} as any)),
      ]).then(([list, deviceSettings]) => {
        setPrinters(list);
        if (deviceSettings.pos_printer) {
          setSelectedPrinter(deviceSettings.pos_printer.replace(" (1)", "").replace("(1)", "").trim());
        } else if (list.length > 0) {
          const sysDefault = list.find((p) => p.is_default);
          setSelectedPrinter(sysDefault ? sysDefault.name : list[0].name);
        } else {
          setSelectedPrinter("POS80");
        }
      });
    } catch (err) {
      console.warn('Failed to load settings:', err);
    }
  }, []);

  const refreshPrinters = async () => {
    setIsRefreshingPrinters(true);
    try {
      const [list, deviceSettings] = await Promise.all([
        getAvailablePrinters().catch(() => []),
        getDevicePrinterSettings().catch(() => ({} as any)),
      ]);
      setPrinters(list);
      if (deviceSettings.pos_printer) {
        setSelectedPrinter(deviceSettings.pos_printer.replace(" (1)", "").replace("(1)", "").trim());
      } else if (list.length > 0) {
        const sysDefault = list.find((p) => p.is_default);
        setSelectedPrinter(sysDefault ? sysDefault.name : list[0].name);
      } else {
        setSelectedPrinter("POS80");
      }
    } catch (err) {
      console.warn("Failed to query printers:", err);
    } finally {
      setIsRefreshingPrinters(false);
    }
  };

  const handleTestPrint = async () => {
    const rawTarget = selectedPrinter || printers.find((p) => p.is_default)?.name || printers[0]?.name || 'POS80';
    const target = rawTarget.replace(" (1)", "").replace("(1)", "").trim();
    if (!target) {
      setTestPrintStatus({
        type: 'error',
        text: 'No printer found. Please make sure your printer is connected and turned on in Windows.',
      });
      return;
    }

    setTestPrintStatus({ type: 'loading', text: `Sending test print to ${target}...` });
    try {
      const width = printerWidth === '58mm' ? 58 : 80;
      const text = `\x1B\x40` // init
        + `\x1B\x61\x01` // center
        + `\x1D\x21\x11` // 2x double size
        + `${storeName || 'RETAIL POS'}\n`
        + `\x1D\x21\x00` // normal size
        + `TEST PRINT SUCCESSFUL\n`
        + `--------------------------------\n`
        + `Target: ${target}\n`
        + `Roll Width: ${width}mm\n`
        + `Status: Connected & Ready ✓\n`
        + `Time: ${new Date().toLocaleTimeString('en-IN')}\n`
        + `--------------------------------\n`
        + `POS Spooler Communication OK!\n\n\n\n\n`
        + `\x1D\x56\x41\x10`; // partial cut

      const bytes = new TextEncoder().encode(text);
      const res = await invoke<string>('print_raw_escpos', {
        bytes: Array.from(bytes),
        printerName: target,
      });

      setTestPrintStatus({
        type: 'success',
        text: `✓ ${res || `Test print sent to "${target}" successfully!`}`,
      });
      setTimeout(() => setTestPrintStatus(null), 8000);
    } catch (err: any) {
      setTestPrintStatus({
        type: 'error',
        text: err?.message || String(err) || 'Failed to print test slip.',
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      // 1. Enforce & persist local single Counter ID ('C1')
      const savedCounter = await saveCounterId(SINGLE_COUNTER_ID);

      const cleanStoreName = storeName.trim();
      const cleanGstin = gstin.trim();
      const cleanPhone = phone.trim();
      const cleanAddress = address.trim();
      const cleanUpiId = upiId.trim();

      // 2. Persist store and printer configuration
      SettingsService.updateStoreSettings({
        storeName: cleanStoreName,
        gstin: cleanGstin,
        phone: cleanPhone,
        address: cleanAddress,
        upiId: cleanUpiId,
      });

      SettingsService.updatePrinterSettings({
        printerWidth,
        autoPrint,
      });

      await saveDevicePrinterSettings({
        pos_printer: selectedPrinter,
        pos_paper_width: printerWidth === '58mm' ? 58 : 80,
      });

      // 3. Persist to SQLite stores table so billing and receipt generators get the latest info
      try {
        const store = await getActiveOrFirstStore();
        if (store) {
          await updateStore(store.id, {
            name: cleanStoreName,
            gstin: cleanGstin || null,
            phone: cleanPhone || null,
            address: cleanAddress || null,
            upi_id: cleanUpiId || null,
            upi_name: cleanStoreName || null,
          });
        }
      } catch (storeDbErr) {
        console.warn("Failed to persist store settings to SQLite stores table:", storeDbErr);
      }

      if (typeof localStorage !== "undefined") {
        localStorage.removeItem("last_receipt_store_info");
      }

      setSuccessMsg(`Configuration and Counter ID (${savedCounter}) saved successfully!`);
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      alert(`Failed to save settings: ${err?.message || err}`);
    }
  };

  const handleVerifyLicenseStatus = async () => {
    if (isCheckingLicense || isActivatingLicense) return;
    setIsCheckingLicense(true);
    setLicenseMsg(null);
    try {
      const check = await refreshActiveLicenseStatus();
      setLicenseInfo(check.license);
      setLicenseMsg({
        type: check.status === 'offline' || check.status === 'demo' ? 'info' : check.valid ? 'success' : 'error',
        text: check.message || 'License check completed.',
      });
    } catch (err: any) {
      setLicenseMsg({ type: 'error', text: err?.message || 'Failed to verify license status.' });
    } finally {
      setIsCheckingLicense(false);
    }
  };

  const handleActivateLicense = async () => {
    const keyToActivate = licenseInput.trim().toUpperCase();
    if (!keyToActivate || isActivatingLicense || isCheckingLicense) return;

    // Re-checking the already-active license must only verify status cleanly (no local DB wipe)
    if (
      licenseInfo &&
      !licenseInfo.isDemo &&
      keyToActivate === licenseInfo.licenseKey.trim().toUpperCase()
    ) {
      await handleVerifyLicenseStatus();
      return;
    }

    if (licenseInfo && !licenseInfo.isDemo) {
      const confirmed = window.confirm(
        `Switch active store license from "${licenseInfo.shopName}" (${licenseInfo.licenseKey}) to "${keyToActivate}"?\n\nLocal products, sales, customers, and purchase records for the current store will be replaced by the new store's cloud data.`
      );
      if (!confirmed) return;
    }

    const previousShopId = licenseInfo?.shopId;
    setIsActivatingLicense(true);
    setLicenseMsg(null);
    try {
      const res = await activateLicense(keyToActivate);
      if (res.success && res.license) {
        setLicenseInfo(res.license);

        if (previousShopId === res.license.shopId) {
          setLicenseMsg({
            type: 'success',
            text: `✓ Verified "${res.license.shopName}" — local inventory, sales & purchases kept intact.`,
          });
          return;
        }

        setLicenseMsg({ type: 'info', text: `Loading store catalog for "${res.license.shopName}"...` });

        // Pull the activated store's cloud data and isolate it
        const pullRes = await pullStoreDataFromCloud(res.license.shopId);
        if (pullRes.success) {
          setStoreName(pullRes.shopName);
          if (pullRes.shopPhone) {
            setPhone(pullRes.shopPhone);
          }
          SettingsService.updateStoreSettings({
            storeName: pullRes.shopName,
            ...(pullRes.shopPhone ? { phone: pullRes.shopPhone } : {}),
          });
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('last_receipt_store_info');
          }
          setLicenseMsg({
            type: 'success',
            text: `✓ Activated for "${pullRes.shopName}"! Loaded ${pullRes.productsCount} products, ${pullRes.customersCount} customers, ${pullRes.salesCount} sales.`,
          });
          if (pullRes.restoredOwner) {
            setOwnerUsername(pullRes.restoredOwner.username);
            setOwnerFullName(pullRes.restoredOwner.fullname);
            setOwnerPhone(pullRes.restoredOwner.phone_number || '');
            refreshSessionUser({
              ...(user || {}),
              id: pullRes.restoredOwner.id,
              username: pullRes.restoredOwner.username,
              name: pullRes.restoredOwner.fullname,
              fullname: pullRes.restoredOwner.fullname,
              full_name: pullRes.restoredOwner.fullname,
              phone_number: pullRes.restoredOwner.phone_number || '',
              phone: pullRes.restoredOwner.phone_number || '',
              role: 'admin',
              is_active: true,
              status: 'Active',
            });
          }
        } else {
          setLicenseMsg({
            type: 'success',
            text: `✓ License activated, but catalog pull had an issue: ${pullRes.error}`,
          });
        }
      } else {
        const latest = await getActiveLicense().catch(() => null);
        if (latest) {
          setLicenseInfo(latest);
        }
        setLicenseMsg({ type: 'error', text: res.message });
      }
    } catch (err: any) {
      setLicenseMsg({ type: 'error', text: err?.message || 'Failed to activate license.' });
    } finally {
      setIsActivatingLicense(false);
    }
  };

  const [isSyncing, setIsSyncing] = useState(false);

  const handleForceSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setSyncStatus('⏳ Syncing local data to Supabase cloud...');
    try {
      const summary = await syncAllLocalDataToSupabase();
      if (summary.errors.length > 0) {
        setSyncStatus(`⚠️ ${summary.errors[0]}`);
      } else if (summary.localProductsFound === 0 && summary.localSalesFound === 0 && summary.usersSynced === 0) {
        setSyncStatus('ℹ️ Local SQLite has 0 records to sync.');
      } else {
        setSyncStatus(`✓ Synced ${summary.productsSynced} products, ${summary.salesSynced} sales (${summary.saleItemsSynced} items), ${summary.usersSynced} user(s) to Supabase!`);
      }
      setTimeout(() => setSyncStatus(null), 8000);
    } catch (err: any) {
      setSyncStatus(`Sync error: ${err?.message || err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleUpdateOwnerCredentials = async () => {
    if (isUpdatingOwner) return;
    setOwnerAuthMsg(null);
    setIsUpdatingOwner(true);
    try {
      const updatedUser = await AuthService.updateOwnerCredentials({
        currentPassword,
        newUsername: ownerUsername,
        newFullName: ownerFullName,
        newPhoneNumber: ownerPhone,
        newPassword: newPassword.trim() || undefined,
      });
      refreshSessionUser(updatedUser);
      setOwnerUsername(updatedUser.username);
      setOwnerFullName(updatedUser.fullname || updatedUser.full_name || updatedUser.name || 'Shop Owner');
      setOwnerPhone(updatedUser.phone_number || updatedUser.phone || '');
      setCurrentPassword('');
      setNewPassword('');
      setOwnerAuthMsg({
        type: 'success',
        text: `✓ Login credentials updated for @${updatedUser.username}.`,
      });
      setTimeout(() => setOwnerAuthMsg(null), 6000);
    } catch (err: any) {
      setOwnerAuthMsg({
        type: 'error',
        text: err?.message || 'Failed to update login credentials.',
      });
    } finally {
      setIsUpdatingOwner(false);
    }
  };

  const previewCounter = counterId;

  return (
    <div
      className="settings-page-wrapper"
      style={{ padding: 24, overflowY: 'auto', height: '100%', width: '100%', boxSizing: 'border-box' }}
    >
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: '1.25rem', color: '#154273', fontWeight: 700 }}>
          Terminal & Store Settings
        </h2>
        <p style={{ fontSize: '0.8rem', color: '#4d5c6d' }}>
          Configure single-counter terminal settings, billing defaults, and local hardware.
        </p>
      </div>

      {successMsg && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            backgroundColor: '#e6f4ea',
            border: '1px solid #34a853',
            color: '#137333',
            padding: '10px 14px',
            borderRadius: 6,
            marginBottom: 16,
            fontSize: '0.875rem',
            fontWeight: 500,
          }}
        >
          <CheckCircle2 size={18} />
          <span>{successMsg}</span>
        </div>
      )}

      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Counter & POS Terminal ID Card */}
        <div className="card" style={{ border: '1px solid #7092be', padding: 16, backgroundColor: '#fcfdff' }}>
          <h3
            style={{
              fontSize: '0.95rem',
              color: '#103c6b',
              marginBottom: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Monitor size={18} /> Counter & Checkout Terminal Identity (Local)
          </h3>

          <p style={{ fontSize: '0.8rem', color: '#4b5563', marginBottom: 12 }}>
            Single-counter mode is active on this machine. All sales and invoices generated on this terminal belong exclusively to <strong>Counter 1 ({SINGLE_COUNTER_ID})</strong>.
          </p>

          <div className="form-row" style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
            <div className="form-group" style={{ flex: 1 }}>
              <label htmlFor="counter-id" style={{ fontWeight: 600 }}>
                Counter ID / Terminal Tag
              </label>
              <input
                id="counter-id"
                type="text"
                value={`${SINGLE_COUNTER_ID} — Main Counter (Fixed)`}
                readOnly
                disabled
                style={{
                  width: '100%',
                  fontWeight: 700,
                  fontSize: '0.98rem',
                  letterSpacing: '0.5px',
                  color: '#154273',
                  backgroundColor: '#f1f5f9',
                  padding: '6px 10px',
                  border: '1px solid #cbd5e1',
                  borderRadius: 4,
                  cursor: 'not-allowed',
                }}
              />
              <span style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: 4, display: 'block' }}>
                Locked to single counter (<strong>{SINGLE_COUNTER_ID}</strong>).
              </span>
            </div>

            <div
              style={{
                flex: 1.2,
                backgroundColor: '#edf2f7',
                border: '1px dashed #7092be',
                borderRadius: 6,
                padding: '10px 14px',
              }}
            >
              <div style={{ fontSize: '0.75rem', color: '#4a5568', fontWeight: 600, textTransform: 'uppercase' }}>
                Live Invoice Prefix Preview:
              </div>
              <div
                style={{
                  fontSize: '1.05rem',
                  fontFamily: 'monospace',
                  fontWeight: 700,
                  color: '#1a365d',
                  marginTop: 4,
                }}
              >
                INV-{previewCounter}-20261024-123045-842
              </div>
              <div style={{ fontSize: '0.72rem', color: '#718096', marginTop: 4 }}>
                All sales and printed receipts on this terminal will use this prefix.
              </div>
            </div>
          </div>
        </div>

        {/* Store Profile Card */}
        <div className="card" style={{ border: '1px solid #7092be', padding: 16 }}>
          <h3
            style={{
              fontSize: '0.95rem',
              color: '#103c6b',
              marginBottom: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Store size={18} /> Store Identity & Receipt Header
          </h3>

          <div className="form-group">
            <label htmlFor="store-name">Store Name (Printed on Invoices)</label>
            <input
              id="store-name"
              type="text"
              placeholder="Enter store name"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="store-gstin">GSTIN Number</label>
              <input
                id="store-gstin"
                type="text"
                placeholder="Enter GSTIN number (optional)"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label htmlFor="store-phone">Customer Support Phone</label>
              <input
                id="store-phone"
                type="text"
                placeholder="Enter phone number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="store-address">Physical Store Address</label>
            <input
              id="store-address"
              type="text"
              placeholder="Enter physical store address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="store-upi-id">Store UPI ID (Optional — prints Payment QR under receipt barcode)</label>
            <input
              id="store-upi-id"
              type="text"
              placeholder="e.g. yourshop@okicici or 9876543210@ybl (leave blank for Invoice QR)"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
            />
          </div>
        </div>

        {/* Printer & Hardware Card */}
        <div className="card" style={{ border: '1px solid #7092be', padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3
              style={{
                fontSize: '0.95rem',
                color: '#103c6b',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Printer size={18} /> Hardware & Thermal Printer
            </h3>
            <button
              type="button"
              onClick={refreshPrinters}
              disabled={isRefreshingPrinters}
              style={{
                fontSize: '0.78rem',
                padding: '4px 8px',
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                borderRadius: 4,
                cursor: 'pointer',
                color: '#334155',
                fontWeight: 600,
              }}
            >
              {isRefreshingPrinters ? 'Detecting...' : '🔄 Scan Printers'}
            </button>
          </div>

          <div className="form-row">
            <div className="form-group" style={{ flex: 1.5 }}>
              <label htmlFor="selected-printer">Thermal POS Printer</label>
              <select
                id="selected-printer"
                value={selectedPrinter}
                onChange={(e) => {
                  setSelectedPrinter(e.target.value);
                  saveDevicePrinterSettings({ pos_printer: e.target.value });
                }}
                style={{
                  width: '100%',
                  height: 32,
                  border: '1px solid #7092be',
                  padding: '4px 8px',
                  fontWeight: 600,
                }}
              >
                {printers.length === 0 ? (
                  <option value="">No printers detected</option>
                ) : (
                  printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} {p.is_default ? '(Default)' : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="form-group" style={{ flex: 1 }}>
              <label htmlFor="printer-width">Thermal Roll Width</label>
              <select
                id="printer-width"
                value={printerWidth}
                onChange={(e) => setPrinterWidth(e.target.value as any)}
                style={{
                  width: '100%',
                  height: 32,
                  border: '1px solid #7092be',
                  padding: '4px 8px',
                }}
              >
                <option value="80mm">80mm Standard POS Printer (Recommended)</option>
                <option value="58mm">58mm Compact Receipt Printer</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 10 }}>
            <label className="radio-label">
              <input
                type="checkbox"
                checked={autoPrint}
                onChange={(e) => setAutoPrint(e.target.checked)}
              />
              Automatically show print preview on checkout
            </label>

            <button
              type="button"
              className="btn secondary-btn"
              onClick={handleTestPrint}
              disabled={testPrintStatus?.type === 'loading'}
              style={{
                fontSize: '0.82rem',
                padding: '5px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 600,
              }}
            >
              {testPrintStatus?.type === 'loading' ? '⏳ Printing Test...' : '🖨️ Test Print Slip'}
            </button>
          </div>

          {testPrintStatus && (
            <div
              style={{
                marginTop: 10,
                padding: '8px 12px',
                borderRadius: 4,
                fontSize: '0.82rem',
                fontWeight: 600,
                backgroundColor: testPrintStatus.type === 'error' ? '#fee2e2' : testPrintStatus.type === 'success' ? '#ecfdf5' : '#f0f9ff',
                color: testPrintStatus.type === 'error' ? '#991b1b' : testPrintStatus.type === 'success' ? '#065f46' : '#0369a1',
                border: `1px solid ${testPrintStatus.type === 'error' ? '#fca5a5' : testPrintStatus.type === 'success' ? '#6ee7b7' : '#bae6fd'}`,
              }}
            >
              {testPrintStatus.text}
            </div>
          )}
        </div>

        {/* Store License & Cloud Activation Card */}
        <div className="card" style={{ border: '1px solid #7092be', padding: 16, backgroundColor: '#fcfdff' }}>
          <h3
            style={{
              fontSize: '0.95rem',
              color: '#103c6b',
              marginBottom: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Key size={18} /> Store License & Cloud Binding
          </h3>

          <p style={{ fontSize: '0.8rem', color: '#4b5563', marginBottom: 12 }}>
            Link this checkout terminal to your verified store account in Supabase. Your software vendor assigns this license key.
          </p>

          <div
            style={{
              backgroundColor: '#f1f5f9',
              border: '1px solid #cbd5e1',
              borderRadius: 6,
              padding: '10px 14px',
              marginBottom: 14,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <div>
              <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#1e293b' }}>
                Active Store: <span style={{ color: '#0369a1' }}>{licenseInfo?.shopName || 'Main Retail Store'}</span>
                {!licenseInfo?.isDemo && licenseInfo?.licenseKey && (
                  <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 400, marginLeft: 8 }}>
                    ({licenseInfo.licenseKey})
                  </span>
                )}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: 2 }}>
                {licenseInfo?.isDemo ? (
                  <span>Demo Evaluation • Offline Mode • Connect a cloud license to sync</span>
                ) : (
                  <>
                    Plan: <strong style={{ textTransform: 'capitalize' }}>{licenseInfo?.plan || 'Starter'}</strong> • Counter Limit: <strong>{licenseInfo?.maxCounters || 1}</strong> (Terminal: C1)
                    {licenseInfo?.expiresAt && ` • Expires: ${new Date(licenseInfo.expiresAt).toLocaleDateString()}`}
                  </>
                )}
              </div>
            </div>
            {!licenseInfo ? (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: '#475569',
                  backgroundColor: '#e2e8f0',
                  padding: '3px 8px',
                  borderRadius: 4,
                  border: '1px solid #cbd5e1',
                }}
              >
                ⏳ Checking...
              </span>
            ) : licenseInfo.isDemo ? (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: '#b45309',
                  backgroundColor: '#fef3c7',
                  padding: '3px 8px',
                  borderRadius: 4,
                  border: '1px solid #fde68a',
                }}
              >
                ⚠️ Demo Mode (Unregistered)
              </span>
            ) : isLicenseExpired(licenseInfo.expiresAt) ? (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: '#b91c1c',
                  backgroundColor: '#fee2e2',
                  padding: '3px 8px',
                  borderRadius: 4,
                  border: '1px solid #fca5a5',
                }}
              >
                ❌ Expired
              </span>
            ) : licenseInfo.isActive === false ? (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: '#b91c1c',
                  backgroundColor: '#fee2e2',
                  padding: '3px 8px',
                  borderRadius: 4,
                  border: '1px solid #fca5a5',
                }}
              >
                ❌ Deactivated
              </span>
            ) : (
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: '#15803d',
                  backgroundColor: '#dcfce7',
                  padding: '3px 8px',
                  borderRadius: 4,
                  border: '1px solid #86efac',
                }}
              >
                {isCheckingLicense ? '⏳ Verifying...' : '✓ Active License'}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <input
                type="text"
                value={licenseInput}
                onChange={(e) => setLicenseInput(e.target.value)}
                placeholder="Enter License Key (e.g. RS-2026-STOREA-1234)"
                style={{
                  width: '100%',
                  textTransform: 'uppercase',
                  fontWeight: 600,
                  letterSpacing: '0.5px',
                }}
              />
            </div>
            {licenseInfo &&
              !licenseInfo.isDemo &&
              licenseInput.trim().toUpperCase() === licenseInfo.licenseKey.trim().toUpperCase() ? (
              <button
                type="button"
                className="btn secondary-btn"
                onClick={handleVerifyLicenseStatus}
                disabled={isCheckingLicense || isActivatingLicense}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
              >
                <RefreshCw size={14} /> {isCheckingLicense ? 'Verifying...' : 'Verify Status'}
              </button>
            ) : (
              <button
                type="button"
                className="btn primary-btn"
                onClick={handleActivateLicense}
                disabled={isActivatingLicense || isCheckingLicense || !licenseInput.trim()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Key size={14} /> {isActivatingLicense ? 'Activating...' : 'Activate License'}
              </button>
            )}
          </div>

          {licenseMsg && (
            <div
              style={{
                marginTop: 10,
                fontSize: '0.82rem',
                fontWeight: 500,
                color:
                  licenseMsg.type === 'success'
                    ? '#15803d'
                    : licenseMsg.type === 'info'
                      ? '#0369a1'
                      : '#b91c1c',
              }}
            >
              {licenseMsg.text}
            </div>
          )}
        </div>

        {/* Shop Owner Account & Login Credentials Card */}
        <div className="card" style={{ border: '1px solid #7092be', padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3
              style={{
                fontSize: '0.95rem',
                color: '#103c6b',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Lock size={18} /> Shop Owner Account & Password
            </h3>
            <button
              type="button"
              onClick={() => setShowOwnerPasswords((prev) => !prev)}
              style={{
                fontSize: '0.78rem',
                padding: '4px 8px',
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                borderRadius: 4,
                cursor: 'pointer',
                color: '#334155',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 600,
              }}
            >
              {showOwnerPasswords ? <EyeOff size={13} /> : <Eye size={13} />}
              <span>{showOwnerPasswords ? 'Hide Passwords' : 'Show Passwords'}</span>
            </button>
          </div>

          <p style={{ fontSize: '0.8rem', color: '#4b5563', marginBottom: 12 }}>
            Manage your Shop Owner sign-in username and password used at login.
          </p>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="owner-display-name">Owner Display Name</label>
              <input
                id="owner-display-name"
                type="text"
                value={ownerFullName}
                onChange={(e) => setOwnerFullName(e.target.value)}
                placeholder="e.g. Shop Owner"
              />
            </div>
            <div className="form-group">
              <label htmlFor="owner-username">Sign-In Username</label>
              <input
                id="owner-username"
                type="text"
                value={ownerUsername}
                onChange={(e) => setOwnerUsername(e.target.value.toLowerCase())}
                placeholder="e.g. admin"
              />
            </div>
            <div className="form-group">
              <label htmlFor="owner-phone">Owner Phone Number</label>
              <input
                id="owner-phone"
                type="text"
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder="e.g. +91 98765 43210"
              />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="owner-current-password">Current Password *</label>
              <input
                id="owner-current-password"
                type={showOwnerPasswords ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password to confirm"
              />
            </div>
            <div className="form-group">
              <label htmlFor="owner-new-password">New Password (Optional)</label>
              <input
                id="owner-new-password"
                type={showOwnerPasswords ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Leave blank to keep current password"
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, flexWrap: 'wrap', gap: 10 }}>
            <div>
              {ownerAuthMsg && (
                <span
                  style={{
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    color: ownerAuthMsg.type === 'success' ? '#15803d' : '#b91c1c',
                  }}
                >
                  {ownerAuthMsg.text}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={handleUpdateOwnerCredentials}
              disabled={isUpdatingOwner || !currentPassword.trim()}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
            >
              <Lock size={14} /> {isUpdatingOwner ? 'Updating...' : 'Update Login Credentials'}
            </button>
          </div>
        </div>

        {/* Cloud Sync Card */}
        <div className="card" style={{ border: '1px solid #7092be', padding: 16 }}>
          <h3
            style={{
              fontSize: '0.95rem',
              color: '#103c6b',
              marginBottom: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Database size={18} /> Local Storage & Offline Mirror
          </h3>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={handleForceSync}
              disabled={isSyncing}
            >
              {isSyncing ? '⏳ Syncing to Cloud...' : 'Force Sync with Cloud Database'}
            </button>

            {syncStatus && (
              <span style={{ fontSize: '0.8rem', color: '#2b6cb0', fontWeight: 500 }}>
                {syncStatus}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          <button type="submit" className="btn primary-btn add-product-btn">
            <Save size={16} style={{ marginRight: 6 }} /> Save All Configuration
          </button>
        </div>
      </form>
    </div>
  );
}
export default SettingsPage;
