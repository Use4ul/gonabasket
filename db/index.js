import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { nameKey } from "../validate/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEV = process.env.BASKET_DEV === "1";
const DB_PATH = process.env.BASKET_DB
  ? path.resolve(process.env.BASKET_DB)
  : path.join(ROOT, "data", DEV ? "dev.db" : "basket.db");

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA journal_mode = WAL");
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
`);

const playerColumns = db.prepare("PRAGMA table_info(players)").all().map((column) => column.name);
if (!playerColumns.includes("row_color")) {
  db.exec("ALTER TABLE players ADD COLUMN row_color TEXT");
}
if (!playerColumns.includes("pass_days")) {
  db.exec("ALTER TABLE players ADD COLUMN pass_days TEXT");
}
if (!playerColumns.includes("pass_month")) {
  db.exec("ALTER TABLE players ADD COLUMN pass_month TEXT");
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  db.prepare(
    "UPDATE players SET pass_month = ? WHERE pass_days IS NOT NULL AND TRIM(pass_days) <> '' AND pass_days <> '[]'"
  ).run(month);
}

const gameColumns = db.prepare("PRAGMA table_info(games)").all().map((column) => column.name);
if (!gameColumns.includes("venue_id")) {
  db.exec("ALTER TABLE games ADD COLUMN venue_id INTEGER");
}
if (!gameColumns.includes("price")) {
  db.exec("ALTER TABLE games ADD COLUMN price INTEGER");
}
if (!gameColumns.includes("comment")) {
  db.exec("ALTER TABLE games ADD COLUMN comment TEXT");
}
if (!gameColumns.includes("min_players")) {
  db.exec("ALTER TABLE games ADD COLUMN min_players INTEGER");
}
if (!gameColumns.includes("slot_minutes")) {
  db.exec("ALTER TABLE games ADD COLUMN slot_minutes INTEGER");
}
if (!gameColumns.includes("break_minutes")) {
  db.exec("ALTER TABLE games ADD COLUMN break_minutes INTEGER");
}
if (!gameColumns.includes("courts")) {
  db.exec("ALTER TABLE games ADD COLUMN courts INTEGER");
}

const placesWithoutVenue = db.prepare(`
  SELECT id, place FROM games
  WHERE venue_id IS NULL AND place IS NOT NULL AND TRIM(place) <> ''
`).all();
for (const game of placesWithoutVenue) {
  const key = nameKey(game.place);
  let venue = db.prepare("SELECT id FROM venues WHERE name_key = ?").get(key);
  if (!venue) {
    const order = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM venues").get().n;
    db.prepare("INSERT INTO venues (name, name_key, map_url, sort_order) VALUES (?, ?, NULL, ?)").run(game.place, key, order);
    venue = db.prepare("SELECT id FROM venues WHERE name_key = ?").get(key);
  }
  db.prepare("UPDATE games SET venue_id = ? WHERE id = ?").run(venue.id, game.id);
}
