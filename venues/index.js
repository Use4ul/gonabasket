import { db } from "../db/index.js";
import { cleanMapUrl, cleanName, nameKey } from "../validate/index.js";

export function venuePayload(data) {
  return {
    name: cleanName(data.name),
    mapUrl: cleanMapUrl(data.mapUrl),
  };
}

export function addVenue(payload) {
  const key = nameKey(payload.name);
  if (db.prepare("SELECT 1 AS ok FROM venues WHERE name_key = ?").get(key)) {
    return [409, "Такой зал уже есть"];
  }
  const order = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM venues").get().n;
  db.prepare("INSERT INTO venues (name, name_key, map_url, sort_order) VALUES (?, ?, ?, ?)").run(
    payload.name,
    key,
    payload.mapUrl,
    order
  );
  return [200, null];
}

export function updateVenue(venueId, payload) {
  const key = nameKey(payload.name);
  if (db.prepare("SELECT 1 AS ok FROM venues WHERE name_key = ? AND id <> ?").get(key, venueId)) {
    return [409, "Такой зал уже есть"];
  }
  const current = db.prepare("SELECT id FROM venues WHERE id = ?").get(venueId);
  if (!current) return [404, "Зала уже нет"];
  db.prepare("UPDATE venues SET name = ?, name_key = ?, map_url = ? WHERE id = ?").run(
    payload.name,
    key,
    payload.mapUrl,
    venueId
  );
  db.prepare("UPDATE games SET place = ? WHERE venue_id = ?").run(payload.name, venueId);
  return [200, null];
}

export function deleteVenue(venueId) {
  if (db.prepare("SELECT 1 AS ok FROM games WHERE venue_id = ?").get(venueId)) {
    return [409, "Зал стоит в игровых днях"];
  }
  const result = db.prepare("DELETE FROM venues WHERE id = ?").run(venueId);
  if (Number(result.changes) === 0) return [404, "Зала уже нет"];
  return [200, null];
}
