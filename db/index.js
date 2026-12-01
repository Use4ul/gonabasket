import "../tz/index.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { nameKey } from "../validate/index.js";
import { activePassDays, monthOf, weekdayOf } from "../weekdays/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEV = process.env.BASKET_DEV === "1";
const DB_PATH = process.env.BASKET_DB
  ? path.resolve(process.env.BASKET_DB)
  : path.join(ROOT, "data", DEV ? "dev.db" : "basket.db");

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA journal_mode = WAL");

let depth = 0;

/** Выполняет fn в одной транзакции. Вложенные вызовы идут внутри внешней. */
export function transaction(fn) {
  if (depth > 0) {
    depth += 1;
    try {
      return fn();
    } finally {
      depth -= 1;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  depth = 1;
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    depth = 0;
  }
}

function columnsOf(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
}

function addColumns(table, columns) {
  const existing = columnsOf(table);
  for (const [name, type] of columns) {
    if (!existing.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}

/**
 * Шаги схемы. Номер выполненного шага хранится в PRAGMA user_version.
 * Новые изменения — только новым шагом в конце, старые шаги не править.
 */
const MIGRATIONS = [
  // 1. Базовая схема. Шаг повторяемый: базы до user_version уже частично её содержат.
  () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS players (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        sort_order INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS venues (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        map_url TEXT,
        sort_order INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT,
        place TEXT NOT NULL,
        venue_id INTEGER,
        max_players INTEGER NOT NULL,
        min_players INTEGER,
        price INTEGER,
        comment TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS marks (
        player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (player_id, game_id)
      );

      CREATE TABLE IF NOT EXISTS teams (
        game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        size INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (game_id, size)
      );

      CREATE TABLE IF NOT EXISTS request_logs (
        id INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        status INTEGER NOT NULL,
        ms INTEGER NOT NULL,
        ip TEXT
      );
      CREATE INDEX IF NOT EXISTS request_logs_created_at ON request_logs (created_at);

      CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        message TEXT NOT NULL,
        ip TEXT,
        device TEXT,
        who TEXT
      );
      CREATE INDEX IF NOT EXISTS feedback_created_at ON feedback (created_at);
    `);

    const hadPassMonth = columnsOf("players").includes("pass_month");
    addColumns("players", [["row_color", "TEXT"], ["pass_days", "TEXT"], ["pass_month", "TEXT"]]);
    if (!hadPassMonth) {
      const now = new Date();
      const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      db.prepare(
        "UPDATE players SET pass_month = ? WHERE pass_days IS NOT NULL AND TRIM(pass_days) <> '' AND pass_days <> '[]'"
      ).run(month);
    }

    addColumns("games", [
      ["venue_id", "INTEGER"],
      ["price", "INTEGER"],
      ["comment", "TEXT"],
      ["min_players", "INTEGER"],
      ["slot_minutes", "INTEGER"],
      ["break_minutes", "INTEGER"],
      ["courts", "INTEGER"],
    ]);

    addColumns("request_logs", [["query", "TEXT"], ["body", "TEXT"], ["device", "TEXT"], ["who", "TEXT"]]);

    const placesWithoutVenue = db.prepare(`
      SELECT id, place FROM games
      WHERE venue_id IS NULL AND place IS NOT NULL AND TRIM(place) <> ''
    `).all();
    const findVenue = db.prepare("SELECT id FROM venues WHERE name_key = ?");
    const nextOrder = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM venues");
    const insertVenue = db.prepare("INSERT INTO venues (name, name_key, map_url, sort_order) VALUES (?, ?, NULL, ?)");
    const setVenue = db.prepare("UPDATE games SET venue_id = ? WHERE id = ?");
    for (const game of placesWithoutVenue) {
      const key = nameKey(game.place);
      let venue = findVenue.get(key);
      if (!venue) {
        insertVenue.run(game.place, key, nextOrder.get().n);
        venue = findVenue.get(key);
      }
      setVenue.run(venue.id, game.id);
    }
  },

  // 2. Явный отказ игрока от дня: отметка по абонементу поверх него не ставится.
  () => {
    db.exec(`
      CREATE TABLE skips (
        player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (player_id, game_id)
      );
    `);
  },

  // 3. Признак «отметку поставил абонемент»: такие отметки снимаются, если игрок отказался от абонемента.
  //    Старые отметки на дни действующего абонемента считаем поставленными абонементом.
  () => {
    addColumns("marks", [["by_pass", "INTEGER NOT NULL DEFAULT 0"]]);
    const rows = db.prepare(`
      SELECT m.player_id, m.game_id, g.date, p.pass_days, p.pass_month
      FROM marks m JOIN games g ON g.id = m.game_id JOIN players p ON p.id = m.player_id
      WHERE p.pass_month IS NOT NULL
    `).all();
    const flag = db.prepare("UPDATE marks SET by_pass = 1 WHERE player_id = ? AND game_id = ?");
    for (const row of rows) {
      if (activePassDays(row.pass_days, row.pass_month, monthOf(row.date)).includes(weekdayOf(row.date))) {
        flag.run(row.player_id, row.game_id);
      }
    }
  },
];

function migrate() {
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (version > MIGRATIONS.length) {
    throw new Error(`База новее кода: версия схемы ${version}, код знает ${MIGRATIONS.length}`);
  }
  for (let step = version; step < MIGRATIONS.length; step += 1) {
    transaction(() => {
      MIGRATIONS[step]();
      db.exec(`PRAGMA user_version = ${step + 1}`);
    });
  }
}

migrate();
