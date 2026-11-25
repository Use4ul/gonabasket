import { db } from "../db/index.js";
import { activePassDays, currentMonth, inPassMonth, weekdayOf } from "../weekdays/index.js";

function todayIso() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function setMark(playerId, gameId, going) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const player = db.prepare("SELECT id, name FROM players WHERE id = ?").get(playerId);
    const game = db.prepare("SELECT id, date FROM games WHERE id = ?").get(gameId);
    if (!player || !game) {
      db.exec("ROLLBACK");
      return [404, "Уже нечего отмечать"];
    }
    const existing = db.prepare(
      "SELECT 1 AS ok FROM marks WHERE player_id = ? AND game_id = ?"
    ).get(playerId, gameId);
    const was = Boolean(existing);
    if (going) {
      if (!existing) {
        db.prepare("INSERT INTO marks (player_id, game_id) VALUES (?, ?)").run(playerId, gameId);
      }
    } else if (existing) {
      db.prepare("DELETE FROM marks WHERE player_id = ? AND game_id = ?").run(playerId, gameId);
    }
    db.exec("COMMIT");
    return [200, null, { was, going, player: player.name, game: game.date }];
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function applyPassMarksForGame(gameId) {
  const game = db.prepare("SELECT id, date FROM games WHERE id = ?").get(gameId);
  if (!game || !inPassMonth(game.date)) return;
  const day = weekdayOf(game.date);
  const month = currentMonth();
  const players = db.prepare("SELECT id, pass_days, pass_month FROM players").all();
  const insert = db.prepare("INSERT OR IGNORE INTO marks (player_id, game_id) VALUES (?, ?)");
  for (const player of players) {
    if (activePassDays(player.pass_days, player.pass_month, month).includes(day)) {
      insert.run(player.id, game.id);
    }
  }
}

export function applyPassMarksForPlayer(playerId, days = null) {
  const player = db.prepare("SELECT id, pass_days, pass_month FROM players WHERE id = ?").get(playerId);
  if (!player) return;
  const month = currentMonth();
  const pass = days ?? activePassDays(player.pass_days, player.pass_month, month);
  if (!pass.length) return;
  const today = todayIso();
  const games = db.prepare("SELECT id, date FROM games WHERE date >= ?").all(today);
  const insert = db.prepare("INSERT OR IGNORE INTO marks (player_id, game_id) VALUES (?, ?)");
  for (const game of games) {
    if (inPassMonth(game.date, month) && pass.includes(weekdayOf(game.date))) {
      insert.run(player.id, game.id);
    }
  }
}
