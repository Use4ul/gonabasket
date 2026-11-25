import net from "node:net";
import { adminOk, memberOk } from "../auth/index.js";
import { db } from "../db/index.js";

const DAY_MS = 24 * 60 * 60 * 1000;

db.exec(`
  CREATE TABLE IF NOT EXISTS request_logs (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    ms INTEGER NOT NULL,
    ip TEXT,
    query TEXT,
    body TEXT,
    device TEXT,
    who TEXT
  );
  CREATE INDEX IF NOT EXISTS request_logs_created_at ON request_logs (created_at);
`);

const logColumns = db.prepare("PRAGMA table_info(request_logs)").all().map((column) => column.name);
if (!logColumns.includes("query")) db.exec("ALTER TABLE request_logs ADD COLUMN query TEXT");
if (!logColumns.includes("body")) db.exec("ALTER TABLE request_logs ADD COLUMN body TEXT");
if (!logColumns.includes("device")) db.exec("ALTER TABLE request_logs ADD COLUMN device TEXT");
if (!logColumns.includes("who")) db.exec("ALTER TABLE request_logs ADD COLUMN who TEXT");

const SECRET_KEYS = new Set(["password", "word"]);

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value == null || typeof value !== "object") return value;
  const copy = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = SECRET_KEYS.has(key) ? "***" : redact(item);
  }
  return copy;
}

function pack(value) {
  if (value == null || typeof value !== "object") return null;
  if (!Array.isArray(value) && Object.keys(value).length === 0) return null;
  return JSON.stringify(redact(value)).slice(0, 2000);
}

function normalizeIp(value) {
  let ip = String(value || "").trim().replace(/^"|"$/g, "");
  if (!ip || ip.toLowerCase() === "unknown") return "";
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end > 1) ip = ip.slice(1, end);
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.slice(0, ip.lastIndexOf(":"));
  }
  if (ip.toLowerCase().startsWith("::ffff:")) ip = ip.slice(7);
  if (!net.isIP(ip)) return "";
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return "127.0.0.1";
  return ip;
}

function isLoopback(ip) {
  return ip === "127.0.0.1" || ip.startsWith("127.");
}

function headerParts(req, name) {
  const value = req.get?.(name) ?? req.headers?.[name.toLowerCase()];
  if (Array.isArray(value)) return value.flatMap((item) => String(item).split(","));
  if (value == null || value === "") return [];
  return String(value).split(",");
}

function forwardedClients(req) {
  const value = req.get?.("forwarded") ?? req.headers?.forwarded ?? "";
  const found = [];
  for (const match of String(value).matchAll(/for=(?:"\[([^\]]+)\]"|([^";,\s]+))/gi)) {
    const ip = normalizeIp(match[1] || match[2]);
    if (ip) found.push(ip);
  }
  return found;
}

function proxyClient(req) {
  for (const name of ["cf-connecting-ip", "true-client-ip", "x-real-ip"]) {
    const ip = headerParts(req, name).map(normalizeIp).find((item) => item && !isLoopback(item));
    if (ip) return ip;
  }
  const chain = headerParts(req, "x-forwarded-for").map(normalizeIp).filter(Boolean);
  const fromChain = chain.findLast((item) => !isLoopback(item));
  if (fromChain) return fromChain;
  return forwardedClients(req).findLast((item) => !isLoopback(item)) || "";
}

export function clientIp(req) {
  const socketIp = normalizeIp(req.socket?.remoteAddress || "");
  if (socketIp && !isLoopback(socketIp)) return socketIp.slice(0, 64);
  const ip = proxyClient(req) || socketIp;
  return ip ? ip.slice(0, 64) : null;
}

function parsePacked(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function formatGameDay(value) {
  const raw = String(value || "");
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  return `${match[3]}.${match[2]}`;
}

function describe(row) {
  const method = row.method;
  const pathName = row.path || "";
  const body = parsePacked(row.body);
  const status = row.status;
  const fail = status >= 400;

  if (method === "GET" && pathName === "/") return "Открыл сайт";
  if (method === "GET" && pathName === "/api/board") return "Обновил табло";
  if (method === "POST" && pathName === "/api/word") {
    return fail ? "Неверный вход по паролю" : "Вошёл по паролю";
  }
  if (method === "POST" && pathName === "/api/marks") {
    const label = (value) => (value ? "идёт" : "не идёт");
    if (body && typeof body.going === "boolean") {
      const who = body.player ? ` · ${body.player}` : "";
      const day = formatGameDay(body.game);
      const when = day ? ` · ${day}` : "";
      if (typeof body.was === "boolean") {
        if (body.was === body.going) {
          return `Отметка без изменений: ${label(body.going)}${who}${when}`;
        }
        return `Отметка: ${label(body.was)} → ${label(body.going)}${who}${when}`;
      }
      return `Отметил: ${label(body.going)}${who}${when}`;
    }
    return "Изменил отметку";
  }
  if (method === "POST" && (pathName === "/api/logout" || pathName === "/api/admin/logout")) {
    return "Вышел";
  }
  if (method === "POST" && pathName === "/api/feedback") {
    return fail ? "Не отправил сообщение" : "Отправил сообщение";
  }
  if (method === "GET" && pathName === "/api/admin/logs") return "Открыл журнал";
  if (method === "DELETE" && /^\/api\/admin\/feedback\/\d+$/.test(pathName)) {
    return "Удалил сообщение";
  }
  if (method === "POST" && pathName === "/api/admin/players") {
    const name = body?.name ? String(body.name) : "";
    return name ? `Добавил игрока «${name}»` : "Добавил игрока";
  }
  if (method === "PATCH" && /^\/api\/admin\/players\/\d+\/color$/.test(pathName)) {
    return "Сменил цвет игрока";
  }
  if (method === "PATCH" && /^\/api\/admin\/players\/\d+\/passes$/.test(pathName)) {
    return "Обновил абонемент";
  }
  if (method === "PATCH" && /^\/api\/admin\/players\/\d+$/.test(pathName)) {
    const name = body?.name ? String(body.name) : "";
    return name ? `Переименовал в «${name}»` : "Переименовал игрока";
  }
  if (method === "DELETE" && /^\/api\/admin\/players\/\d+$/.test(pathName)) {
    return "Удалил игрока";
  }
  if (method === "POST" && /^\/api\/admin\/players\/\d+\/move$/.test(pathName)) {
    if (body?.direction === 1) return "Опустил игрока в списке";
    if (body?.direction === -1) return "Поднял игрока в списке";
    return "Переместил игрока";
  }
  if (method === "POST" && pathName === "/api/admin/venues") {
    const name = body?.name ? String(body.name) : "";
    return name ? `Добавил площадку «${name}»` : "Добавил площадку";
  }
  if (method === "PATCH" && /^\/api\/admin\/venues\/\d+$/.test(pathName)) {
    return "Изменил площадку";
  }
  if (method === "DELETE" && /^\/api\/admin\/venues\/\d+$/.test(pathName)) {
    return "Удалил площадку";
  }
  if (method === "POST" && pathName === "/api/admin/games") {
    if (body?.courts === 1) return "Добавил игровой день, 1 кольцо";
    if (body?.courts === 2) return "Добавил игровой день, 2 кольца";
    return "Добавил игровой день";
  }
  if (method === "PATCH" && /^\/api\/admin\/games\/\d+\/minutes$/.test(pathName)) {
    const minutes = body?.minutes;
    return Number.isInteger(minutes) ? `Поставил ${minutes} мин на игру` : "Изменил минуты игры";
  }
  if (method === "PATCH" && /^\/api\/admin\/games\/\d+\/break$/.test(pathName)) {
    const minutes = body?.minutes;
    return Number.isInteger(minutes) ? `Поставил перерыв ${minutes} мин` : "Изменил перерыв";
  }
  if (method === "PATCH" && /^\/api\/admin\/games\/\d+$/.test(pathName)) {
    return "Изменил игровой день";
  }
  if (method === "DELETE" && /^\/api\/admin\/games\/\d+$/.test(pathName)) {
    return "Удалил игровой день";
  }
  if (method === "POST" && /^\/api\/admin\/games\/\d+\/teams\/shuffle$/.test(pathName)) {
    return "Перемешал команды";
  }
  if (method === "PUT" && /^\/api\/admin\/games\/\d+\/teams\/\d+$/.test(pathName)) {
    const size = pathName.match(/\/teams\/(\d+)$/)?.[1];
    return size ? `Сохранил команды ${size}` : "Сохранил команды";
  }
  if (pathName.startsWith("/api/")) return `${method} ${pathName}`;
  return `${method} ${pathName}`;
}

function deviceOf(userAgent) {
  const ua = String(userAgent || "").slice(0, 400);
  if (!ua) return null;
  let device = "Компьютер";
  if (/iPhone/i.test(ua)) device = "iPhone";
  else if (/iPad/i.test(ua)) device = "iPad";
  else if (/Android/i.test(ua)) device = /Mobile/i.test(ua) ? "Android" : "Android-планшет";
  else if (/Macintosh|Mac OS X/i.test(ua)) device = "Mac";
  else if (/Windows/i.test(ua)) device = "Windows";
  else if (/CrOS/i.test(ua)) device = "Chromebook";
  else if (/Linux/i.test(ua)) device = "Linux";

  let browser = "";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  return browser ? `${device}, ${browser}` : device;
}

function whoOf(req) {
  if (adminOk(req.headers.cookie)) return "admin";
  if (memberOk(req.headers.cookie)) return "member";
  return "guest";
}

const insertLog = db.prepare(
  "INSERT INTO request_logs (method, path, status, ms, ip, query, body, device, who) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
);
const deleteOld = db.prepare("DELETE FROM request_logs WHERE created_at < datetime('now', '-7 days')");

const recent = db.prepare(`
  SELECT id, created_at, method, path, status, ms, ip, query, body, device, who
  FROM request_logs
  ORDER BY id DESC
  LIMIT 200
`);

db.exec(`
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

const insertFeedback = db.prepare(
  "INSERT INTO feedback (message, ip, device, who) VALUES (?, ?, ?, ?)"
);
const deleteOldFeedback = db.prepare("DELETE FROM feedback WHERE created_at < datetime('now', '-30 days')");
const recentFeedbackRows = db.prepare(`
  SELECT id, created_at, message, ip, device, who
  FROM feedback
  ORDER BY id DESC
  LIMIT 100
`);

export function recentLogs() {
  return recent.all().map((row) => ({
    ...row,
    action: describe(row),
    ip: row.ip || null
  }));
}

export function recentFeedback() {
  return recentFeedbackRows.all();
}

export function addFeedback(message, req) {
  const text = String(message || "").trim().replace(/\s+/g, " ");
  if (text.length < 3 || text.length > 500) return [400, "Напиши коротко, от 3 до 500 символов"];
  insertFeedback.run(text, clientIp(req), deviceOf(req.get("user-agent")), whoOf(req));
  return [200, null];
}

const deleteFeedbackRow = db.prepare("DELETE FROM feedback WHERE id = ?");

export function deleteFeedback(id) {
  if (!Number.isInteger(id)) return [400, "Некорректный запрос"];
  const result = deleteFeedbackRow.run(id);
  if (!result.changes) return [404, "Сообщение уже удалено"];
  return [200, null];
}

export function purgeRequestLogs() {
  deleteOld.run();
  deleteOldFeedback.run();
}

purgeRequestLogs();
const timer = setInterval(purgeRequestLogs, DAY_MS);
timer.unref();

export function requestLog(req, res, next) {
  const started = Date.now();
  const pathName = req.path.slice(0, 200);
  const ip = clientIp(req);
  const device = deviceOf(req.get("user-agent"));
  const who = whoOf(req);
  res.on("finish", () => {
    try {
      if (req.method === "GET" && (pathName === "/api/board" || pathName === "/api/board/") && who !== "guest") return;
      insertLog.run(
        req.method,
        pathName,
        res.statusCode,
        Date.now() - started,
        ip,
        pack(req.query),
        pack(req.logBody ?? req.body),
        device,
        who
      );
    } catch (error) {
      console.error(error);
    }
  });
  next();
}
