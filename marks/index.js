import { db, transaction } from "../db/index.js";
import { activePassDays, currentMonth, inPassMonth, todayIso, weekdayOf } from "../weekdays/index.js";

// Отметка по абонементу не ставится, если игрок сам снял себя с этого дня.
const insertPassMark = db.prepare(`
  INSERT OR IGNORE INTO marks (player_id, game_id, by_pass)
  SELECT ?1, ?2, 1
  WHERE NOT EXISTS (SELECT 1 FROM skips WHERE player_id = ?1 AND game_id = ?2)
`);

export function setMark(playerId, gameId, going) {
  return transaction(() => {
    const player = db.prepare("SELECT id, name FROM players WHERE id = ?").get(playerId);
    const game = db.prepare("SELECT id, date FROM games WHERE id = ?").get(gameId);
    if (!player || !game) return [404, "Уже нечего отмечать"];
    const existing = db.prepare(
      "SELECT 1 AS ok FROM marks WHERE player_id = ? AND game_id = ?"
    ).get(playerId, gameId);
    const was = Boolean(existing);
    if (going) {
      if (!existing) {
        db.prepare("INSERT INTO marks (player_id, game_id, by_pass) VALUES (?, ?, 0)").run(playerId, gameId);
      }
      db.prepare("DELETE FROM skips WHERE player_id = ? AND game_id = ?").run(playerId, gameId);
    } else {
      if (existing) {
        db.prepare("DELETE FROM marks WHERE player_id = ? AND game_id = ?").run(playerId, gameId);
      }
      db.prepare("INSERT OR IGNORE INTO skips (player_id, game_id) VALUES (?, ?)").run(playerId, gameId);
    }
    return [200, null, { was, going, player: player.name, game: game.date }];
  });
}

export function applyPassMarksForGame(gameId) {
  const game = db.prepare("SELECT id, date FROM games WHERE id = ?").get(gameId);
  if (!game || !inPassMonth(game.date)) return;
  const day = weekdayOf(game.date);
  const month = currentMonth();
  const players = db.prepare("SELECT id, pass_days, pass_month FROM players").all();
  transaction(() => {
    for (const player of players) {
      if (activePassDays(player.pass_days, player.pass_month, month).includes(day)) {
        insertPassMark.run(player.id, game.id);
      }
    }
  });
}

export function applyPassMarksForPlayer(playerId, days = null) {
  const player = db.prepare("SELECT id, pass_days, pass_month FROM players WHERE id = ?").get(playerId);
  if (!player) return;
  const month = currentMonth();
  const pass = days ?? activePassDays(player.pass_days, player.pass_month, month);
  if (!pass.length) return;
  const games = db.prepare("SELECT id, date FROM games WHERE date >= ?").all(todayIso());
  transaction(() => {
    for (const game of games) {
      if (inPassMonth(game.date, month) && pass.includes(weekdayOf(game.date))) {
        insertPassMark.run(player.id, game.id);
      }
    }
  });
}

// Снимает отметки, поставленные абонементом, с предстоящих игр в дни, которых больше нет в абонементе.
// Отметки, которые игрок поставил сам, остаются.
export function dropPassMarksForPlayer(playerId, days) {
  const rows = db.prepare(`
    SELECT g.id, g.date FROM marks m JOIN games g ON g.id = m.game_id
    WHERE m.player_id = ? AND m.by_pass = 1 AND g.date >= ?
  `).all(playerId, todayIso());
  const drop = db.prepare("DELETE FROM marks WHERE player_id = ? AND game_id = ? AND by_pass = 1");
  for (const game of rows) {
    if (!days.includes(weekdayOf(game.date))) drop.run(playerId, game.id);
  }
}
