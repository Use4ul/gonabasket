import { db, transaction } from "../db/index.js";
import { applyPassMarksForPlayer, dropPassMarksForPlayer } from "../marks/index.js";
import { nameKey } from "../validate/index.js";
import { currentMonth, packPassDays } from "../weekdays/index.js";

export function addPlayer(name, color = null, passes = []) {
  const key = nameKey(name);
  if (db.prepare("SELECT 1 AS ok FROM players WHERE name_key = ?").get(key)) {
    return [409, "Такое имя уже есть"];
  }
  const order = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM players").get().n;
  const packed = passes.length ? packPassDays(passes) : null;
  const month = passes.length ? currentMonth() : null;
  transaction(() => {
    const result = db.prepare(
      "INSERT INTO players (name, name_key, sort_order, row_color, pass_days, pass_month) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(name, key, order, color, packed, month);
    if (passes.length) applyPassMarksForPlayer(Number(result.lastInsertRowid), passes);
  });
  return [200, null];
}

export function renamePlayer(playerId, name) {
  const key = nameKey(name);
  if (db.prepare("SELECT 1 AS ok FROM players WHERE name_key = ? AND id <> ?").get(key, playerId)) {
    return [409, "Такое имя уже есть"];
  }
  const current = db.prepare("SELECT id FROM players WHERE id = ?").get(playerId);
  if (!current) return [404, "Участника уже нет"];
  db.prepare("UPDATE players SET name = ?, name_key = ? WHERE id = ?").run(name, key, playerId);
  return [200, null];
}

export function deletePlayer(playerId) {
  const result = db.prepare("DELETE FROM players WHERE id = ?").run(playerId);
  if (Number(result.changes) === 0) return [404, "Участника уже нет"];
  return [200, null];
}

export function setPlayerColor(playerId, color) {
  const current = db.prepare("SELECT id FROM players WHERE id = ?").get(playerId);
  if (!current) return [404, "Участника уже нет"];
  db.prepare("UPDATE players SET row_color = ? WHERE id = ?").run(color, playerId);
  return [200, null];
}

export function setPlayerPasses(playerId, days) {
  const current = db.prepare("SELECT id FROM players WHERE id = ?").get(playerId);
  if (!current) return [404, "Участника уже нет"];
  const packed = days.length ? packPassDays(days) : null;
  const month = days.length ? currentMonth() : null;
  transaction(() => {
    db.prepare("UPDATE players SET pass_days = ?, pass_month = ? WHERE id = ?").run(packed, month, playerId);
    dropPassMarksForPlayer(playerId, days);
    applyPassMarksForPlayer(playerId, days);
  });
  return [200, null];
}

export function movePlayer(playerId, direction) {
  const ids = db.prepare("SELECT id FROM players ORDER BY sort_order, id").all().map((row) => row.id);
  const index = ids.indexOf(playerId);
  if (index === -1) return [404, "Участника уже нет"];
  const target = index + direction;
  if (target >= 0 && target < ids.length) {
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const update = db.prepare("UPDATE players SET sort_order = ? WHERE id = ?");
    transaction(() => ids.forEach((id, order) => update.run(order, id)));
  }
  return [200, null];
}
