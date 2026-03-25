import pg from "pg";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function runMigrations() {
  const sql1 = readFileSync(join(__dirname, "..", "migrations", "001_create_event_types.sql"), "utf-8");
  const sql2 = readFileSync(join(__dirname, "..", "migrations", "002_add_schema_alert.sql"), "utf-8");
  await pool.query(sql1);
  await pool.query(sql2);
  console.log("Migrations complete");
}

export default pool;
