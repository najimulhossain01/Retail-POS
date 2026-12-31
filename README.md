<div align="center">

<h1>Retail POS</h1>

<h3>Offline-First Desktop Point of Sale &amp; Retail Store Management System</h3>

<!-- badges -->

[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Linux%20%7C%20macOS-blue.svg)](#download-installers)
[![Stack](https://img.shields.io/badge/built%20with-Tauri%20v2%20%2B%20React%20%2B%20TypeScript-FFC131.svg)](#quick-start-guide)
[![Database](https://img.shields.io/badge/database-SQLite%20%2B%20Supabase-3ECF8E?logo=sqlite&logoColor=white)](#5-offline-first-sqlite-storage--licensed-cloud-sync)
[![GST Ready](https://img.shields.io/badge/GST%20Filing-GSTR--1%20%26%20GSTR--3B-154273.svg)](#4-sales-intelligence--gst-tax-reporting)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](#license)

</div>

<br />

**Retail POS is an offline-first retail billing, inventory, and GST accounting desktop application built with Tauri v2, React, TypeScript, embedded SQLite (`retail_sathi.db`), and Supabase cloud synchronization. Designed for supermarkets, grocery stores, and retail shops, it delivers instant local checkout alongside isolated multi-store cloud backup and thermal receipt/barcode printing.**

---

## Download Installers

Download the latest ready-to-install desktop package from [**GitHub Releases**](https://github.com/najimulhossain01/Retail-POS/releases/latest):

| Operating System | Installer Format | Notes |
|---|---|---|
| **Windows 10/11 (64-bit)** | `.exe` / `.msi` | Includes native Windows raw ESC/POS & TSPL printer spooler + System Print |
| **macOS (Apple Silicon & Intel)** | `.dmg` (Universal) | Supports receipt-only **System Print**; auto-updates via **Check Update** |
| **Linux (Ubuntu / Debian / Fedora)** | `.AppImage` / `.deb` / `.rpm` | Supports receipt-only **System Print**; auto-updates via **Check Update** |

---

## Business Value & Core Modules

### 1. High-Speed POS & Billing Counter (`/billing`)
* **Fast Barcode & Product Lookup (`F2`):** Instant resolution by barcode, SKU, or product name with keyboard-first cart navigation (`Tab` / `Enter`).
* **Hold & Resume Bills (`F6` / `F7`):** Park active customer carts mid-checkout and resume them anytime without losing items.
* **Sales Returns & Exchanges (`F4`):** Process partial or full item returns with automatic inventory restocking, loyalty point adjustments, and accurate refund receipt totals.
* **Flexible Payments & Customer Lookup:** Supports **Cash**, **UPI**, **Split (Cash + UPI)**, and partial/credit payments with instant existing customer autocomplete by **name or phone number** and delivery/bill address support.
* **Thermal & System Receipt Printing:** Prints **58mm / 80mm** ESC/POS receipts (`Print Bill`) with GSTIN, itemized savings, EAN-13 invoice barcode, UPI/Invoice QR code, plus an isolated receipt-only **System Print** mode and **Save Only** option.

### 2. Inventory, Barcodes & Purchases (`/inventory`, `/purchases`)
* **Complete Product Catalog:** Track barcodes, batch numbers, HSN codes, GST slabs (`0%`, `5%`, `12%`, `18%`), MRP, purchase cost, selling price, and low-stock reorder thresholds.
* **Live Stock Alerts & Reorder Slips:** Header notification center flags out-of-stock and low-stock products with printable thermal **Reorder Lists**.
* **TSPL Barcode Label Printing:** Print single or bulk adhesive barcode labels directly to thermal label printers.
* **Supplier & Purchase Orders:** Record inward purchase invoices, maintain vendor contacts/GSTINs, automatically increment stock on received orders, and export Purchase Registers to CSV.

### 3. Customers & Loyalty Management (`/customers`)
* **Customer Directory & Purchase History:** Store customer names, phone numbers, and addresses with duplicate-prevention and invoice history inspection.
* **Loyalty Points Engine:** Automatically awards points on qualifying sales and deducts points accurately when items are returned.
* **One-Click Exports:** Export clean customer directories directly to CSV.

### 4. Sales Intelligence & GST Tax Reporting (`/sales`, `/gst-report`)
* **Sales Log & Audit Trail:** Filter invoices by **Today**, **Yesterday**, **7 Days**, **Custom Range**, or **All**, inspect or reprint receipts, edit/delete records, and export filtered CSV logs.
* **GSTR-1 & GSTR-3B Reports:** Switch across **Monthly**, **Quarterly (Indian FY)**, **Custom Range**, and **All Time** periods:
  * **Rate-wise Summary (`0%`, `5%`, `12%`, `18%`):** Click any GST tier row to drill down into matching invoices with Taxable Value, CGST, SGST, and Total Tax.
  * **HSN Summary (Table 12):** Itemized HSN/SAC grouping with UQC, quantity, and tax splits.
  * **B2C Invoice Register & Tax Audit Modal:** Inspect itemized line-level tax breakdowns per invoice, export individual invoice tax CSVs, or open the thermal receipt.
  * **Purchase ITC Reconciliation:** Calculates eligible input CGST/SGST from received purchase bills for net GSTR-3B liability estimation.
  * **Portal Exports:** Download **GSTR-1 JSON** and tab-specific CSV reports.

### 5. Offline-First SQLite Storage & Licensed Cloud Sync (`/settings`)
* **Zero Internet Downtime:** Every transaction runs locally against embedded SQLite (`retail_sathi.db`) so billing stays fast even without internet.
* **Single-Counter (`C1`) + Store License Isolation:** Demo mode works offline locally, while activating a **Store License Key** binds the desktop terminal to its isolated tenant `shop_id` in Supabase (`x-shop-license` RLS enforcement, `verify_and_activate_license` RPC, live license status verification, and `pullStoreDataFromCloud` store recovery).
* **Real-Time Health & Connection Monitor:** Header network popover monitors local SQLite availability, pending offline sync counts, and Supabase cloud reachability.

### 6. Shop Owner Security & Staff Payroll (`/users`, `/settings`)
* **Shop Owner Sign-In (`admin`):** Dedicated single-owner authentication (`admin` / `admin` on initial desktop launch), with live username, display name, and password management in **Settings → Shop Owner Account & Password**.
* **Staff Directory & Payroll (`/users`):** Track employees by **Name**, **Phone Number**, **Address**, and **Monthly Salary**, view active headcount and total monthly payroll summaries, and export to CSV.

---

## System Workflows

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           RETAIL POS WORKFLOW                           │
└─────────────────────────────────────────────────────────────────────────┘
                                     │
           ┌─────────────────────────┴─────────────────────────┐
           ▼                                                   ▼
   [ POS BILLING COUNTER ]                           [ STORE MANAGEMENT ]
   • Barcode Scan & Search (F2)                      • Inventory & Barcode Labels
   • Hold / Resume Bills (F6 / F7)                   • Vendor Purchases & Stock
   • Returns & Exchanges (F4)                        • Sales Log & Customers
   • Cash / UPI / Split Checkout                     • GSTR-1 / 3B & HSN Reports
   • ESC/POS & Receipt-Only System Print             • Staff Payroll & Settings
           │                                                   │
           └─────────────────────────┬─────────────────────────┘
                                     ▼
                    [ LOCAL SQLITE + CLOUD SYNC ]
                    • Instant 0ms local SQLite DB (retail_sathi.db)
                    • License-isolated Supabase sync (x-shop-license RLS)
                    • Offline queue & store data recovery
```

---

## Quick Start Guide

### Step 1: System Requirements
* **Operating System:** Windows 10/11 (64-bit) *(primary target with native Windows raw ESC/POS & TSPL spooler printing)*, Linux, or macOS.
* **Runtime:** Node.js (`v18+`) & Rust toolchain (`>= 1.75` for Tauri v2).
* **Hardware:** Standard POS terminal, desktop, or laptop (supports barcode scanners, 58mm/80mm ESC/POS receipt printers, and TSPL barcode label printers).

### Step 2: Setup & Installation

```bash
# Clone the repository
git clone https://github.com/najimulhossain01/Retail-POS.git
cd Retail-POS

# Install dependencies
npm install

# Create local environment config from template
cp .env.example .env.local
```

Configure your Supabase credentials in `.env.local` (required only if using cloud sync & store license activation):

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

*(Optional for multi-shop Supabase cloud sync)*: Run the SQL migrations in `superbase/migrations/01_initial_schema.sql` and `superbase/migrations/02_multi_shop_hardening.sql` in your Supabase SQL Editor, then create store license keys using `vendor_create_shop_license(...)`.

### Step 3: Launch Application

```bash
# Launch desktop POS in development mode
npm run tauri dev
```

* **First-Time Shop Owner Sign-In:** Log in with default credentials **`admin` / `admin`**, then update your username and password in **Settings → Shop Owner Account & Password** and (optionally) enter your Store License Key under **Store License & Cloud Binding**.

### Step 4: Build Production Desktop App

```bash
# Typecheck and bundle frontend assets
npm run build

# Build standalone desktop installer via Tauri CLI
npx tauri build
```

---

## Keyboard Shortcuts Reference

| Shortcut | Action | Description |
|---|---|---|
| `F2` | Focus Search | Focuses the barcode / product search input from anywhere on the billing screen |
| `F4` | Return / Exchange | Toggles the Sales Return & Exchange modal |
| `F6` | Hold Bill | Parks the current cart so you can serve the next customer |
| `F7` | Held Bills | Opens parked bills to resume or discard |
| `Enter` | Select / Confirm | Adds highlighted product search result or confirms inline cell edits |
| `Escape` | Close / Reset | Dismisses active modals or refocuses the product search bar |
| `Tab` | Field Navigation | Moves focus cleanly across cart fields, customer inputs, and payment controls |

---

## License

Provided for **Retail POS** (`com.sk-najimul-hossain.retail-pos`). Add a `LICENSE` file if distributing under **MIT** or your preferred open-source / commercial terms.

---

<div align="center">
  <sub>Built with Tauri v2, React, TypeScript, SQLite, and Supabase for fast offline-first retail billing.</sub>
</div>
