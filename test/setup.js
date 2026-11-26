import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "basket-test-"));
process.env.BASKET_DB = path.join(dir, "test.db");
process.env.BASKET_WORD = "свои";
process.env.BASKET_ADMIN_PASSWORD = "админ";
process.env.BASKET_SECRET = "test-secret";
process.env.BASKET_NO_LISTEN = "1";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WORD = process.env.BASKET_WORD;
export const ADMIN = process.env.BASKET_ADMIN_PASSWORD;

const dbMod = await import("../db/index.js");
export const db = dbMod.db;

export const validate = await import("../validate/index.js");
export const weekdays = await import("../weekdays/index.js");
export const players = await import("../players/index.js");
export const venues = await import("../venues/index.js");
export const games = await import("../games/index.js");
export const marks = await import("../marks/index.js");
export const teams = await import("../teams/index.js");
export const board = await import("../board/index.js");
export const auth = await import("../auth/index.js");
export const log = await import("../log/index.js");
export const http = await import("../http/index.js");
export const limit = await import("../limit/index.js");

const { app } = await import("../server.js");
export { app };

export function reset() {
  db.exec("DELETE FROM skips");
  db.exec("DELETE FROM teams");
  db.exec("DELETE FROM marks");
  db.exec("DELETE FROM games");
  db.exec("DELETE FROM players");
  db.exec("DELETE FROM venues");
  db.exec("DELETE FROM request_logs");
  db.exec("DELETE FROM feedback");
  limit.resetLoginLimits();
}

export function isoOn(label) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  for (let day = 1; day <= 31; day += 1) {
    const date = new Date(Date.UTC(year, month, day));
    if (date.getUTCMonth() !== month) break;
    const iso = date.toISOString().slice(0, 10);
    if (weekdays.weekdayOf(iso) === label) return iso;
  }
  throw new Error(`нет дня ${label}`);
}

export function nextMonthIso() {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 15));
  return date.toISOString().slice(0, 10);
}

let server;
let baseUrl;

export async function listen() {
  if (baseUrl) return baseUrl;
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  return baseUrl;
}

export async function close() {
  if (!server) return;
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  server = null;
  baseUrl = null;
}

export function cookiesOf(response) {
  return (response.headers.getSetCookie?.() || []).map((cookie) => cookie.split(";")[0]).join("; ");
}
