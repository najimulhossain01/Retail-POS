import { getDb } from '../../../services/database';
import { notifyDbUpdated } from '../../../services/syncProcessor';
import { StaffInput, StaffMember } from '../types';

function mapStaffRow(row: any): StaffMember {
  return {
    id: Number(row.id),
    name: String(row.name || '').trim(),
    phone: String(row.phone || '').trim(),
    address: String(row.address || '').trim(),
    salary: Number(row.salary) || 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function validateStaffInput(input: StaffInput): {
  cleanName: string;
  cleanPhone: string;
  cleanAddress: string;
  cleanSalary: number;
} {
  const cleanName = (input.name || '').trim();
  const cleanPhone = (input.phone || '').trim();
  const cleanAddress = (input.address || '').trim();
  const cleanSalary = Number(input.salary);

  if (!cleanName) {
    throw new Error('Staff name is required.');
  }
  if (!cleanPhone) {
    throw new Error('Phone number is required.');
  }
  if (Number.isNaN(cleanSalary) || cleanSalary < 0) {
    throw new Error('Salary must be 0 or a positive number.');
  }

  return { cleanName, cleanPhone, cleanAddress, cleanSalary };
}

let staffsTableReady = false;

async function ensureStaffsTable() {
  const db = await getDb();
  if (!staffsTableReady) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS staffs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        address TEXT DEFAULT '',
        salary REAL NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    staffsTableReady = true;
  }
  return db;
}

/**
 * Fetches all staff members ordered by name from SQLite.
 */
export async function fetchStaffs(): Promise<StaffMember[]> {
  const db = await ensureStaffsTable();
  const rows = await db.select<any[]>(
    `SELECT id, name, phone, address, salary, created_at, updated_at
     FROM staffs
     ORDER BY name COLLATE NOCASE ASC, id ASC;`
  );
  return rows.map(mapStaffRow);
}

/**
 * Fetches a single staff member by ID.
 */
export async function fetchStaffById(id: number): Promise<StaffMember | null> {
  const db = await ensureStaffsTable();
  const rows = await db.select<any[]>(
    `SELECT id, name, phone, address, salary, created_at, updated_at
     FROM staffs
     WHERE id = $1
     LIMIT 1;`,
    [id]
  );
  return rows.length > 0 ? mapStaffRow(rows[0]) : null;
}

/**
 * Creates a new staff record using only name, phone number, address, and salary.
 */
export async function createStaff(input: StaffInput): Promise<StaffMember> {
  const { cleanName, cleanPhone, cleanAddress, cleanSalary } = validateStaffInput(input);
  const db = await ensureStaffsTable();

  const existingPhone = await db.select<{ id: number; name: string }[]>(
    'SELECT id, name FROM staffs WHERE TRIM(phone) = $1 LIMIT 1;',
    [cleanPhone]
  );
  if (existingPhone.length > 0) {
    throw new Error(
      `A staff member with phone "${cleanPhone}" already exists (${existingPhone[0].name}).`
    );
  }

  const res = await db.execute(
    `INSERT INTO staffs (name, phone, address, salary)
     VALUES ($1, $2, $3, $4);`,
    [cleanName, cleanPhone, cleanAddress, cleanSalary]
  );

  notifyDbUpdated('all');
  const newId = res.lastInsertId || 0;
  const created = await fetchStaffById(newId);
  if (!created) {
    return {
      id: newId,
      name: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      salary: cleanSalary,
    };
  }
  return created;
}

/**
 * Updates an existing staff record.
 */
export async function updateStaff(id: number, input: StaffInput): Promise<StaffMember> {
  const { cleanName, cleanPhone, cleanAddress, cleanSalary } = validateStaffInput(input);
  const db = await ensureStaffsTable();

  const conflict = await db.select<{ id: number; name: string }[]>(
    'SELECT id, name FROM staffs WHERE TRIM(phone) = $1 AND id != $2 LIMIT 1;',
    [cleanPhone, id]
  );
  if (conflict.length > 0) {
    throw new Error(
      `Phone number "${cleanPhone}" is already assigned to another staff member (${conflict[0].name}).`
    );
  }

  await db.execute(
    `UPDATE staffs
     SET name = $1,
         phone = $2,
         address = $3,
         salary = $4,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $5;`,
    [cleanName, cleanPhone, cleanAddress, cleanSalary, id]
  );

  notifyDbUpdated('all');
  const updated = await fetchStaffById(id);
  if (!updated) {
    throw new Error(`Staff member #${id} not found after update.`);
  }
  return updated;
}

/**
 * Removes a staff record from SQLite.
 */
export async function deleteStaff(id: number): Promise<void> {
  const db = await ensureStaffsTable();
  await db.execute('DELETE FROM staffs WHERE id = $1;', [id]);
  notifyDbUpdated('all');
}
