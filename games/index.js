import { db, transaction } from "../db/index.js";
import { HttpError } from "../http/errors.js";
import { applyPassMarksForGame } from "../marks/index.js";
import { BREAK_MINUTES_MAX, BREAK_MINUTES_MIN, SLOT_MINUTES_MAX, SLOT_MINUTES_MIN, clampCourts } from "../teams/index.js";
import { cleanComment, cleanDate, cleanMax, cleanMin, cleanPrice, cleanTime } from "../validate/index.js";

export function gamePayload(data) {
  const venueId = typeof data.venueId === "string" && /^\d+$/.test(data.venueId) ? Number(data.venueId) : data.venueId;
  if (!Number.isInteger(venueId)) throw new HttpError(400, "Выбери зал");
  const venue = db.prepare("SELECT id, name FROM venues WHERE id = ?").get(venueId);
  if (!venue) throw new HttpError(400, "Выбери зал");
  const max = cleanMax(data.max);
  const start = cleanTime(data.start, true);
  const end = cleanTime(data.end, false);
  // Конец может быть после полуночи (например 22:00 → 00:00).
  if (end && end === start) throw new HttpError(400, "Конец совпадает с началом");
  return {
    date: cleanDate(data.date),
    start,
    end,
    venueId: venue.id,
    place: venue.name,
    max,
    min: cleanMin(data.min, max),
    price: cleanPrice(data.price),
    comment: cleanComment(data.comment),
    courts: clampCourts(data.courts),
  };
}

export function addGame(payload) {
  transaction(() => {
    const result = db.prepare(`
      INSERT INTO games (date, start_time, end_time, place, venue_id, max_players, min_players, price, comment, courts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(payload.date, payload.start, payload.end, payload.place, payload.venueId, payload.max, payload.min, payload.price, payload.comment, payload.courts);
    applyPassMarksForGame(Number(result.lastInsertRowid));
  });
}

export function updateGame(gameId, payload) {
  const current = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!current) return [404, "Игрового дня уже нет"];
  transaction(() => {
    db.prepare(`
      UPDATE games
      SET date = ?, start_time = ?, end_time = ?, place = ?, venue_id = ?, max_players = ?, min_players = ?, price = ?, comment = ?, courts = ?
      WHERE id = ?
    `).run(payload.date, payload.start, payload.end, payload.place, payload.venueId, payload.max, payload.min, payload.price, payload.comment, payload.courts, gameId);
    applyPassMarksForGame(gameId);
  });
  return [200, null];
}

export function setSlotMinutes(gameId, minutes) {
  if (!Number.isInteger(minutes) || minutes < SLOT_MINUTES_MIN || minutes > SLOT_MINUTES_MAX) {
    return [400, `Минуты одной игры: от ${SLOT_MINUTES_MIN} до ${SLOT_MINUTES_MAX}`];
  }
  const current = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!current) return [404, "Игрового дня уже нет"];
  db.prepare("UPDATE games SET slot_minutes = ? WHERE id = ?").run(minutes, gameId);
  return [200, null];
}

export function setBreakMinutes(gameId, minutes) {
  if (!Number.isInteger(minutes) || minutes < BREAK_MINUTES_MIN || minutes > BREAK_MINUTES_MAX) {
    return [400, `Перерыв: от ${BREAK_MINUTES_MIN} до ${BREAK_MINUTES_MAX} мин`];
  }
  const current = db.prepare("SELECT id FROM games WHERE id = ?").get(gameId);
  if (!current) return [404, "Игрового дня уже нет"];
  db.prepare("UPDATE games SET break_minutes = ? WHERE id = ?").run(minutes, gameId);
  return [200, null];
}

export function deleteGame(gameId) {
  const result = db.prepare("DELETE FROM games WHERE id = ?").run(gameId);
  if (Number(result.changes) === 0) return [404, "Игрового дня уже нет"];
  return [200, null];
}
