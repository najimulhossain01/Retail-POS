#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::{Connection, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

// -----------------------------------------------------------------------------
// 1. DATA TYPE STRUCTURES
// -----------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct LocalProduct {
    id: String,
    sku: String,
    name: String,
    category: String,
    is_perishable: bool,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct ShelfLifeAlert {
    #[serde(rename = "batchId")]
    batch_id: String,
    #[serde(rename = "productName")]
    product_name: String,
    sku: String,
    #[serde(rename = "expiryDate")]
    expiry_date: String,
    #[serde(rename = "daysRemaining")]
    days_remaining: i64,
    #[serde(rename = "currentStock")]
    current_stock: f64,
}

// Flat structure matching our Supabase `global_stock_ledger` columns
#[derive(Serialize, Debug, Clone)]
pub struct OutboundSyncPayload {
    batch_id: String,
    store_id: String,
    quantity_delta: f64,
    transaction_type: String,
}

pub struct DbState(Arc<Mutex<Option<Connection>>>);

// -----------------------------------------------------------------------------
// 2. LIFECYCLE MANAGEMENT & SCHEMA MIGRATION
// -----------------------------------------------------------------------------

fn initialize_database(app: &AppHandle) -> Result<Connection, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve system application path: {}", e))?;

    fs::create_dir_all(&app_dir).map_err(|e| format!("Directory creation failure: {}", e))?;
    let db_path = app_dir.join("groceros_mirror.db");

    let conn =
        Connection::open(db_path).map_err(|e| format!("Database connection failed: {}", e))?;

    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
        
        CREATE TABLE IF NOT EXISTS local_products (
            id TEXT PRIMARY KEY,
            sku TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            category TEXT,
            is_perishable INTEGER DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS local_inventory_batches (
            id TEXT PRIMARY KEY,
            product_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            batch_number TEXT NOT NULL,
            expiry_date TEXT NOT NULL,
            received_date TEXT NOT NULL,
            FOREIGN KEY(product_id) REFERENCES local_products(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS local_stock_ledger (
            id TEXT PRIMARY KEY,
            batch_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            quantity_delta REAL NOT NULL,
            transaction_type TEXT NOT NULL,
            created_at TEXT NOT NULL,
            is_synced INTEGER DEFAULT 0,
            FOREIGN KEY(batch_id) REFERENCES local_inventory_batches(id) ON DELETE CASCADE
        );
        
        CREATE INDEX IF NOT EXISTS idx_local_products_sku ON local_products(sku);
        CREATE INDEX IF NOT EXISTS idx_local_batches_expiry ON local_inventory_batches(expiry_date);"
    ).map_err(|e| format!("Schema setup error: {}", e))?;

    Ok(conn)
}

// -----------------------------------------------------------------------------
// 3. BACKGROUND SYNC ROUTINE ENGINE (Supabase Push)
// -----------------------------------------------------------------------------

fn spawn_supabase_sync_worker(db_mutex: Arc<Mutex<Option<Connection>>>) {
    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(r) => r,
            Err(e) => {
                eprintln!("Failed to initialize Tokio runtime for sync worker: {}", e);
                return;
            }
        };

        rt.block_on(async move {
            let supabase_url = "https://supabase.co";
            let supabase_anon_key = "YOUR_SUPABASE_ANON_KEY";

            let client = reqwest::Client::new();

            loop {
                // Keep the execution interval to 10 seconds to reduce CPU thrashing
                tokio::time::sleep(Duration::from_secs(10)).await;

                // If Supabase credentials are placeholders, remain on standby
                if supabase_anon_key == "YOUR_SUPABASE_ANON_KEY" || supabase_url == "https://supabase.co" {
                    continue;
                }

                let mut pending_records = Vec::new();

                // 1. Read un-synced entries out of our local database cache
                {
                    if let Ok(lock) = db_mutex.lock() {
                        if let Some(conn) = lock.as_ref() {
                            if let Ok(mut stmt) = conn.prepare(
                                "SELECT id, batch_id, store_id, quantity_delta, transaction_type 
                                 FROM local_stock_ledger WHERE is_synced = 0 LIMIT 50"
                            ) {
                                if let Ok(rows) = stmt.query_map([], |row| {
                                    Ok((
                                        row.get::<_, String>(0)?,
                                        OutboundSyncPayload {
                                            batch_id: row.get(1)?,
                                            store_id: row.get(2)?,
                                            quantity_delta: row.get(3)?,
                                            transaction_type: row.get(4)?,
                                        }
                                    ))
                                }) {
                                    for row in rows.flatten() {
                                        pending_records.push(row);
                                    }
                                }
                            }
                        }
                    }
                }

                if pending_records.is_empty() {
                    continue;
                }

                println!("Sync Engine: Found {} transactions to offload...", pending_records.len());

                // 2. Iterate and stream payloads up to the Supabase REST endpoint over HTTPS
                for (local_id, payload) in pending_records {
                    let response = client.post(supabase_url)
                        .header("apikey", supabase_anon_key)
                        .header("Authorization", format!("Bearer {}", supabase_anon_key))
                        .header("Content-Type", "application/json")
                        .header("Prefer", "return=minimal")
                        .json(&payload)
                        .send()
                        .await;

                    match response {
                        Ok(res) if res.status().is_success() => {
                            // 3. If Supabase accepts it, flag it as synced locally so we don't send it again
                            if let Ok(lock) = db_mutex.lock() {
                                if let Some(conn) = lock.as_ref() {
                                    let _ = conn.execute(
                                        "UPDATE local_stock_ledger SET is_synced = 1 WHERE id = ?1",
                                        [&local_id],
                                    );
                                }
                            }
                            println!("Sync Engine: Successfully pushed item record {}", local_id);
                        }
                        Ok(res) => {
                            eprintln!("Sync Engine Server Error: Received code status {}", res.status());
                            break; // Server error: break loop and try again later
                        }
                        Err(_) => {
                            eprintln!("Sync Engine Network Warning: Store terminal appears offline. Retaining local logs.");
                            break; // Connection drop: pause syncing loop execution safely
                        }
                    }
                }
            }
        });
    });
}

// -----------------------------------------------------------------------------
// 4. TAURI EXPOSED COMMAND INTERFACES
// -----------------------------------------------------------------------------

#[tauri::command]
fn get_local_product_by_sku(
    sku: String,
    state: State<'_, DbState>,
) -> Result<LocalProduct, String> {
    let lock = state.0.lock().unwrap();
    let conn = lock.as_ref().ok_or("Database uninitialized.")?;

    let mut stmt = conn
        .prepare("SELECT id, sku, name, category, is_perishable FROM local_products WHERE sku = ?1 LIMIT 1")
        .map_err(|e| e.to_string())?;

    let product = stmt
        .query_row([sku], |row| {
            Ok(LocalProduct {
                id: row.get(0)?,
                sku: row.get(1)?,
                name: row.get(2)?,
                category: row.get(3)?,
                is_perishable: row.get::<_, i32>(4)? != 0,
            })
        })
        .map_err(|_| "Product variant not found in local cache.".to_string())?;

    Ok(product)
}

#[tauri::command]
fn get_shelf_life_alerts(
    threshold_days: i64,
    state: State<'_, DbState>,
) -> Result<Vec<ShelfLifeAlert>, String> {
    let lock = state.0.lock().unwrap();
    let conn = lock.as_ref().ok_or("Database uninitialized.")?;

    let mut stmt = conn
        .prepare(
            "SELECT 
            b.id, p.name, p.sku, b.expiry_date,
            (strftime('%s', b.expiry_date) - strftime('%s', 'now')) / 86400 as days_left,
            COALESCE(SUM(l.quantity_delta), 0.0) as current_stock
         FROM local_inventory_batches b
         JOIN local_products p ON b.product_id = p.id
         LEFT JOIN local_stock_ledger l ON b.id = l.batch_id
         GROUP BY b.id
         HAVING days_left <= ?1 AND current_stock > 0
         ORDER BY days_left ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([threshold_days], |row| {
            Ok(ShelfLifeAlert {
                batch_id: row.get(0)?,
                product_name: row.get(1)?,
                sku: row.get(2)?,
                expiry_date: row.get(3)?,
                days_remaining: row.get(4)?,
                current_stock: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut alerts = Vec::new();
    for row in rows.flatten() {
        alerts.push(row);
    }

    Ok(alerts)
}

// -----------------------------------------------------------------------------
// 3.5. NATIVE WINDOWS PRINT SPOOLER ENGINE (RAW ESC/POS & TSPL)
// -----------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct PrinterDevice {
    pub name: String,
    pub is_default: bool,
    pub status: String,
}

#[cfg(target_os = "windows")]
mod win_print {
    use super::PrinterDevice;
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct DocInfo1W {
        p_doc_name: *const u16,
        p_output_file: *const u16,
        p_data_type: *const u16,
    }

    #[repr(C)]
    struct PrinterInfo4W {
        p_printer_name: *const u16,
        p_server_name: *const u16,
        attributes: u32,
    }

    #[link(name = "winspool")]
    unsafe extern "system" {
        fn OpenPrinterW(
            p_printer_name: *const u16,
            ph_printer: *mut isize,
            p_default: *const std::ffi::c_void,
        ) -> i32;
        fn StartDocPrinterW(h_printer: isize, level: u32, p_doc_info: *const DocInfo1W) -> u32;
        fn StartPagePrinter(h_printer: isize) -> i32;
        fn WritePrinter(
            h_printer: isize,
            p_buf: *const u8,
            cb_buf: u32,
            pc_written: *mut u32,
        ) -> i32;
        fn EndPagePrinter(h_printer: isize) -> i32;
        fn EndDocPrinter(h_printer: isize) -> i32;
        fn ClosePrinter(h_printer: isize) -> i32;
        fn GetDefaultPrinterW(psz_buffer: *mut u16, pcch_buffer: *mut u32) -> i32;
        fn EnumPrintersW(
            flags: u32,
            name: *const u16,
            level: u32,
            p_printer_enum: *mut u8,
            cb_buf: u32,
            pcb_needed: *mut u32,
            pc_returned: *mut u32,
        ) -> i32;
    }

    fn is_virtual_printer(name: &str) -> bool {
        let lower = name.to_lowercase();
        lower.contains("onenote")
            || lower.contains("print to pdf")
            || lower.contains("pdf writer")
            || lower.contains("xps document")
            || lower.contains("fax")
            || lower.contains("root print queue")
    }

    pub fn get_default_printer() -> Option<String> {
        let mut size: u32 = 0;
        let sys_default = unsafe {
            GetDefaultPrinterW(ptr::null_mut(), &mut size);
            if size == 0 {
                None
            } else {
                let mut buf = vec![0u16; size as usize];
                if GetDefaultPrinterW(buf.as_mut_ptr(), &mut size) != 0 {
                    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                    Some(String::from_utf16_lossy(&buf[..len]))
                } else {
                    None
                }
            }
        };

        if let Some(ref name) = sys_default {
            if !is_virtual_printer(name) {
                return Some(name.clone());
            }
        }

        None
    }

    pub fn list_printers() -> Vec<PrinterDevice> {
        let default_name_opt = get_default_printer();
        let default_name = default_name_opt.clone().unwrap_or_default();
        let mut needed: u32 = 0;
        let mut returned: u32 = 0;
        let flags = 0x00000002 | 0x00000004; // PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS
        unsafe {
            EnumPrintersW(flags, ptr::null(), 4, ptr::null_mut(), 0, &mut needed, &mut returned);
            let mut list = Vec::new();

            if needed > 0 {
                let mut buffer = vec![0u8; needed as usize];
                if EnumPrintersW(
                    flags,
                    ptr::null(),
                    4,
                    buffer.as_mut_ptr(),
                    needed,
                    &mut needed,
                    &mut returned,
                ) != 0 {
                    let info_array = buffer.as_ptr() as *const PrinterInfo4W;
                    for i in 0..returned {
                        let info = &*info_array.add(i as usize);
                        if !info.p_printer_name.is_null() {
                            let mut len = 0;
                            while *info.p_printer_name.add(len) != 0 {
                                len += 1;
                            }
                            let slice = std::slice::from_raw_parts(info.p_printer_name, len);
                            let mut name = String::from_utf16_lossy(slice);

                            // Normalize duplicate/ghost suffixes so POS80 (1) is always clean POS80
                            name = name
                                .replace(" (1)", "")
                                .replace("(1)", "")
                                .replace(" (Copy 1)", "")
                                .trim()
                                .to_string();

                            if is_virtual_printer(&name) {
                                continue;
                            }

                            // Verify whether OpenPrinterW can successfully open this printer name
                            let mut test_handle: isize = 0;
                            let printer_w: Vec<u16> = OsStr::new(&name).encode_wide().chain(once(0)).collect();
                            let can_open = OpenPrinterW(printer_w.as_ptr(), &mut test_handle, ptr::null());
                            if can_open != 0 && test_handle != 0 {
                                ClosePrinter(test_handle);
                            } else {
                                continue; // Skip ghost queues that cannot be opened
                            }

                            let is_default = !default_name.is_empty() && name.eq_ignore_ascii_case(&default_name);
                            if !list.iter().any(|p: &PrinterDevice| p.name.eq_ignore_ascii_case(&name)) {
                                list.push(PrinterDevice {
                                    name,
                                    is_default,
                                    status: "Ready".to_string(),
                                });
                            }
                        }
                    }
                }
            }

            // Always ensure the Windows default printer is present if openable
            if let Some(ref def) = default_name_opt {
                if !is_virtual_printer(def) && !list.iter().any(|p| p.name.eq_ignore_ascii_case(def)) {
                    let mut test_handle: isize = 0;
                    let def_w: Vec<u16> = OsStr::new(def).encode_wide().chain(once(0)).collect();
                    if OpenPrinterW(def_w.as_ptr(), &mut test_handle, ptr::null()) != 0 && test_handle != 0 {
                        ClosePrinter(test_handle);
                        list.insert(0, PrinterDevice {
                            name: def.clone(),
                            is_default: true,
                            status: "Ready".to_string(),
                        });
                    }
                }
            }

            list
        }
    }

    pub fn print_raw_data(printer_name: &str, data: &[u8], doc_title: &str) -> Result<String, String> {
        if data.is_empty() {
            return Err("No print data provided to spooler.".to_string());
        }

        // Build candidate printer names:
        // 1. Exact requested name (e.g. "POS80")
        // 2. Name with " (1)" stripped (e.g. "POS80 (1)" -> "POS80")
        // 3. System default printer (e.g. "POS80")
        let mut candidates = Vec::new();
        candidates.push(printer_name.to_string());

        let clean = printer_name.replace(" (1)", "").replace("(1)", "").trim().to_string();
        if !clean.is_empty() && !candidates.iter().any(|c| c.eq_ignore_ascii_case(&clean)) {
            candidates.push(clean);
        }

        if let Some(def) = get_default_printer() {
            if !candidates.iter().any(|c| c.eq_ignore_ascii_case(&def)) {
                candidates.push(def);
            }
        }

        unsafe {
            for candidate in &candidates {
                let printer_w: Vec<u16> = OsStr::new(candidate).encode_wide().chain(once(0)).collect();
                let doc_name_w: Vec<u16> = OsStr::new(doc_title).encode_wide().chain(once(0)).collect();
                let raw_type_w: Vec<u16> = OsStr::new("RAW").encode_wide().chain(once(0)).collect();

                let mut handle: isize = 0;
                if OpenPrinterW(printer_w.as_ptr(), &mut handle, ptr::null()) == 0 || handle == 0 {
                    continue; // Try next candidate
                }

                let doc_info = DocInfo1W {
                    p_doc_name: doc_name_w.as_ptr(),
                    p_output_file: ptr::null(),
                    p_data_type: raw_type_w.as_ptr(),
                };

                let job_id = StartDocPrinterW(handle, 1, &doc_info);
                if job_id == 0 {
                    ClosePrinter(handle);
                    continue;
                }

                if StartPagePrinter(handle) == 0 {
                    EndDocPrinter(handle);
                    ClosePrinter(handle);
                    continue;
                }

                let mut written: u32 = 0;
                let write_res = WritePrinter(handle, data.as_ptr(), data.len() as u32, &mut written);

                EndPagePrinter(handle);
                EndDocPrinter(handle);
                ClosePrinter(handle);

                if write_res == 0 || written != data.len() as u32 {
                    return Err(format!(
                        "Spooler write failed on '{}': only wrote {} of {} bytes",
                        candidate, written, data.len()
                    ));
                }

                return Ok(format!(
                    "Successfully sent {} bytes to '{}' (Job #{})",
                    data.len(), candidate, job_id
                ));
            }

            Err(format!(
                "Could not open printer '{}'. Please verify the printer is connected, turned on, and installed in Windows Settings.",
                printer_name
            ))
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_print {
    use super::PrinterDevice;
    pub fn get_default_printer() -> Option<String> { None }
    pub fn list_printers() -> Vec<PrinterDevice> { Vec::new() }
    pub fn print_raw_data(_printer_name: &str, _data: &[u8], _doc_title: &str) -> Result<String, String> {
        Err("Raw printer spooler is only supported on Windows".to_string())
    }
}

#[tauri::command]
fn list_printers() -> Vec<PrinterDevice> {
    win_print::list_printers()
}

#[tauri::command]
fn print_raw_escpos(bytes: Vec<u8>, printer_name: Option<String>) -> Result<String, String> {
    let clean_target = printer_name
        .map(|s| s.replace(" (1)", "").replace("(1)", "").replace(" (Copy 1)", "").trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(win_print::get_default_printer)
        .unwrap_or_else(|| "POS80".to_string());

    win_print::print_raw_data(&clean_target, &bytes, "Retail POS Receipt")
}

#[tauri::command]
fn print_raw(data: Vec<u8>, printer_name: Option<String>) -> Result<String, String> {
    let clean_target = printer_name
        .map(|s| s.replace(" (1)", "").replace("(1)", "").replace(" (Copy 1)", "").trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(win_print::get_default_printer)
        .unwrap_or_else(|| "POS80".to_string());

    win_print::print_raw_data(&clean_target, &data, "Barcode Label")
}

// -----------------------------------------------------------------------------
// 4. MAIN ENTRY RUNTIME ENGINE
// -----------------------------------------------------------------------------

fn main() {
    let db_conn = Arc::new(Mutex::new(None));
    let db_conn_worker = Arc::clone(&db_conn);

    // Spawn the background worker for Supabase synchronization
    spawn_supabase_sync_worker(db_conn_worker);

    let db_conn_setup = Arc::clone(&db_conn);

    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_sql::Builder::default().build())
        // Inject our global Mutex state into the application container context
        .manage(DbState(db_conn))
        .setup(move |app| {
            let handle = app.handle().clone();

            // Safe multi-threaded initialization of our database handle
            match initialize_database(&handle) {
                Ok(connection) => {
                    *db_conn_setup.lock().unwrap() = Some(connection);
                    println!("Offline-first storage layer established successfully.");
                }
                Err(err_msg) => {
                    eprintln!("CRITICAL FAILURE: {}", err_msg);
                    // Abort initialization loop if local drive hardware access is denied
                    std::process::exit(1);
                }
            }
            Ok(())
        })
        // Register client commands to expose them securely over internal JSON-RPC bridge
        .invoke_handler(tauri::generate_handler![
            get_local_product_by_sku,
            get_shelf_life_alerts,
            list_printers,
            print_raw_escpos,
            print_raw
        ])
        .run(tauri::generate_context!())
        .expect(
            "Error occurred while executing Tauri runtime environment application context loop.",
        );
}
