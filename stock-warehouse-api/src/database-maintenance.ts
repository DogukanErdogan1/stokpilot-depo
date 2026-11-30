import "dotenv/config";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, rmdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import Database from "better-sqlite3";

const databasePath = resolve(process.env.DATABASE_PATH ?? "./data/inventory.sqlite");
const defaultBackupDirectory = join(dirname(databasePath), "backups");
const coreTables = ["workspaces", "users", "sessions", "products", "warehouses", "inventory_balances", "stock_movements"];

function checkDatabase(db: Database.Database) {
  const tables = new Set((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[])
    .map(table => table.name));
  if (!coreTables.every(table => tables.has(table))) {
    throw new Error("Dosyada gerekli StokPilot tabloları bulunamadı.");
  }
  const checks = db.pragma("integrity_check") as { integrity_check: string }[];
  if (checks.length !== 1 || checks[0]?.integrity_check !== "ok") {
    throw new Error("SQLite bütünlük kontrolü başarısız.");
  }
}

// Use SQLite's snapshot API so committed changes in the WAL are included.
async function snapshot(source: string, stage: string) {
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(stage);
  } finally {
    db.close();
  }
  const copy = new Database(stage, { fileMustExist: true });
  try {
    copy.pragma("trusted_schema = OFF");
    checkDatabase(copy);
    copy.pragma("journal_mode = DELETE");
    copy.exec("PRAGMA secure_delete = ON; DELETE FROM sessions;");
  } finally {
    copy.close();
  }
  chmodSync(stage, 0o600);
}

async function withStage<T>(directory: string, operation: (stage: string) => Promise<T>) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(directory, ".stokpilot-backup-"));
  const stage = join(temp, "snapshot.sqlite");
  try {
    return await operation(stage);
  } finally {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(stage + suffix, { force: true });
    rmdirSync(temp);
  }
}

function datedBackup(prefix: string) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return join(defaultBackupDirectory, `stokpilot-${prefix}-${stamp}.sqlite`);
}

async function backup(destination: string) {
  if (existsSync(destination)) throw new Error("Yedek hedefi zaten var. Farklı bir dosya adı seç.");
  await withStage(dirname(destination), async stage => {
    await snapshot(databasePath, stage);
    // Publish a complete snapshot and fail if the name was taken in the meantime.
    linkSync(stage, destination);
  });
}

async function restore(source: string) {
  const incoming = statSync(source);
  if (!incoming.isFile()) throw new Error("Bir SQLite yedek dosyası seç.");
  const existing = existsSync(databasePath) ? statSync(databasePath) : undefined;
  if (existing && (!existing.isFile() || (existing.dev === incoming.dev && existing.ino === incoming.ino))) {
    throw new Error("Yedek dosyası ile etkin veritabanı farklı dosyalar olmalı.");
  }

  await withStage(dirname(databasePath), async stage => {
    await snapshot(source, stage);
    if (!existing) {
      if (["-wal", "-shm", "-journal"].some(suffix => existsSync(databasePath + suffix))) {
        throw new Error("Hedef veritabanı yok ancak SQLite günlük dosyaları mevcut. Geri yükleme için boş bir hedef seç.");
      }
      linkSync(stage, databasePath);
      return;
    }

    const rescue = datedBackup("geri-yukleme-oncesi");
    await backup(rescue);
    console.log(`Önceki veritabanının yedeği: ${rescue}`);

    // Restore through SQLite's destination transaction to keep the database
    // and its journal consistent if the copy is interrupted.
    const verified = new Database(stage, { readonly: true, fileMustExist: true });
    try {
      await verified.backup(databasePath);
    } finally {
      verified.close();
    }
  });
}

const [command, filename, ...flags] = process.argv.slice(2);
try {
  if (command === "backup" && flags.length === 0) {
    const destination = filename ? resolve(filename) : datedBackup("yedek");
    await backup(destination);
    console.log(`Yedek hazır: ${destination}`);
  } else if (command === "restore" && filename && flags.length === 1 && flags[0] === "--offline") {
    await restore(resolve(filename));
    console.log(`Veritabanı geri yüklendi: ${databasePath}. Uygulamayı yeniden başlatıp giriş yapabilirsin.`);
  } else {
    throw new Error("Kullanım: npm run db:backup -- [yedek-dosyası] veya sunucu durdurulduktan sonra npm run db:restore -- <yedek-dosyası> --offline");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Veritabanı işlemi tamamlanamadı.");
  process.exitCode = 1;
}
