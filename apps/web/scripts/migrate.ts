import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { runSqlMigrations } from "../src/server/db/run-migrations";

const defaultPath = path.join(process.cwd(), "data", "owntube.db");
const dbPath = process.env.DATABASE_PATH ?? defaultPath;

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const sqlite = new Database(dbPath);
sqlite.pragma("foreign_keys = ON");

const migrationsFolder = path.join(process.cwd(), "src/server/db/migrations");
runSqlMigrations(sqlite, migrationsFolder);

sqlite.close();
