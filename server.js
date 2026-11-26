import { TIME_ZONE } from "./tz/index.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  SECRET_FROM_ENV,
  accessFor,
  adminCookie,
  adminLogoutCookie,
  adminOk,
  logoutCookies,
  memberCookie,
  memberOk,
  renewCookies,
  requireAdmin,
  requireMember,
} from "./auth/index.js";
import { board } from "./board/index.js";
import { DEV, db } from "./db/index.js";
import { addGame, deleteGame, gamePayload, setBreakMinutes, setSlotMinutes, updateGame } from "./games/index.js";
import { handleError, objectBody, routeId, sendJson, sendResult, trimSlash } from "./http/index.js";
import { loginFailed, loginWait } from "./limit/index.js";
import { addFeedback, clientIp, deleteFeedback, recentFeedback, recentLogs, requestLog } from "./log/index.js";
import { setMark } from "./marks/index.js";
import { TEAM_SIZES, rosterOf, setTeams, shuffleTeams } from "./teams/index.js";
import { addPlayer, deletePlayer, movePlayer, renamePlayer, setPlayerColor, setPlayerPasses } from "./players/index.js";
import { cleanName, cleanPassDays, cleanRowColor } from "./validate/index.js";
import { addVenue, deleteVenue, updateVenue, venuePayload } from "./venues/index.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(ROOT, "static", "index.html");
const HOST = process.env.BASKET_HOST || "0.0.0.0";
const PORT = Number(process.env.BASKET_PORT || 8080);

if (DEV) {
  const { seed } = await import("./dev/seed.js");
  console.log(seed() ? "Разработка: база data/dev.db заполнена тестовыми данными" : "Разработка: база data/dev.db");
}

function pageCsp() {
  const html = fs.readFileSync(PAGE, "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
  if (scripts.length !== 1) throw new Error("Для CSP нужен один inline-скрипт страницы");
  const hash = crypto.createHash("sha256").update(scripts[0]).digest("base64");
  return [
    "default-src 'self'",
    `script-src 'sha256-${hash}'`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join("; ");
}

const CSP = pageCsp();

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set("Content-Security-Policy", CSP);
  next();
});
app.use(requestLog);
app.use(express.json({ limit: 20_000 }));
app.use(trimSlash);
app.use(objectBody);

app.get("/", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.sendFile(PAGE, (error) => {
    if (error) next(error);
  });
});

app.all("/", (req, res) => {
  req.skipLog = true;
  sendJson(res, 405, { error: "Метод не поддерживается" });
});

function boardFor(req) {
  const admin = adminOk(req.headers.cookie);
  const member = admin || memberOk(req.headers.cookie);
  return { ...board({ colors: admin }), admin, member };
}

app.get("/api/board", requireMember, (req, res) => {
  sendJson(res, 200, boardFor(req), renewCookies(req.headers.cookie));
});

app.post("/api/word", (req, res) => {
  const ip = clientIp(req);
  const wait = loginWait(ip);
  if (wait) {
    sendJson(res, 429, { error: `Слишком много попыток. Попробуй через ${wait} мин` }, { "Retry-After": String(wait * 60) });
    return;
  }
  const access = accessFor(req.body.word ?? "");
  if (!access) {
    loginFailed(ip);
    sendJson(res, 401, { error: "Неверный пароль" });
    return;
  }
  if (access === "admin") {
    sendJson(res, 200, { ok: true, admin: true }, { "Set-Cookie": [adminCookie(), memberCookie()] });
    return;
  }
  sendJson(res, 200, { ok: true, admin: false }, { "Set-Cookie": [memberCookie(), adminLogoutCookie()] });
});

app.post("/api/marks", requireMember, (req, res) => {
  const { playerId, gameId, going } = req.body;
  if (!Number.isInteger(playerId) || !Number.isInteger(gameId) || typeof going !== "boolean") {
    sendJson(res, 400, { error: "Некорректная отметка" });
    return;
  }
  const [status, error, change] = setMark(playerId, gameId, going);
  if (change) req.logBody = change;
  const payload = boardFor(req);
  if (error) {
    sendJson(res, status, { error, board: payload });
    return;
  }
  sendJson(res, 200, payload);
});

app.post("/api/logout", (_req, res) => {
  sendJson(res, 200, { ok: true }, logoutCookies());
});

app.post("/api/admin/logout", (_req, res) => {
  sendJson(res, 200, { ok: true }, logoutCookies());
});

app.post("/api/feedback", requireMember, (req, res) => {
  const [status, error] = addFeedback(req.body.message, req);
  if (error) {
    sendJson(res, status, { error });
    return;
  }
  sendJson(res, 200, { ok: true });
});

app.get("/api/admin/logs", requireAdmin, (_req, res) => {
  sendJson(res, 200, { logs: recentLogs(), feedback: recentFeedback() });
});

app.delete("/api/admin/feedback/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = deleteFeedback(id);
  if (error) {
    sendJson(res, status, { error });
    return;
  }
  sendJson(res, 200, { ok: true, feedback: recentFeedback() });
});

app.post("/api/admin/players", requireAdmin, (req, res) => {
  const [status, error] = addPlayer(
    cleanName(req.body.name),
    cleanRowColor(req.body.color),
    cleanPassDays(req.body.passes)
  );
  sendResult(res, status, error);
});

app.patch("/api/admin/players/:id/color", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = setPlayerColor(id, cleanRowColor(req.body.color));
  sendResult(res, status, error);
});

app.patch("/api/admin/players/:id/passes", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = setPlayerPasses(id, cleanPassDays(req.body.passes));
  sendResult(res, status, error);
});

app.patch("/api/admin/players/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = renamePlayer(id, cleanName(req.body.name));
  sendResult(res, status, error);
});

app.delete("/api/admin/players/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = deletePlayer(id);
  sendResult(res, status, error);
});

app.post("/api/admin/players/:id/move", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  if (req.body.direction !== -1 && req.body.direction !== 1) {
    sendJson(res, 400, { error: "Некорректный запрос" });
    return;
  }
  const [status, error] = movePlayer(id, req.body.direction);
  sendResult(res, status, error);
});

app.post("/api/admin/venues", requireAdmin, (req, res) => {
  const [status, error] = addVenue(venuePayload(req.body));
  sendResult(res, status, error);
});

app.patch("/api/admin/venues/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = updateVenue(id, venuePayload(req.body));
  sendResult(res, status, error);
});

app.delete("/api/admin/venues/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = deleteVenue(id);
  sendResult(res, status, error);
});

app.post("/api/admin/games", requireAdmin, (req, res) => {
  addGame(gamePayload(req.body));
  sendJson(res, 200, boardFor(req));
});

app.patch("/api/admin/games/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = updateGame(id, gamePayload(req.body));
  sendResult(res, status, error);
});

app.patch("/api/admin/games/:id/minutes", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = setSlotMinutes(id, req.body.minutes);
  if (error) {
    sendJson(res, status, { error, board: boardFor(req) });
    return;
  }
  sendResult(res, 200, null);
});

app.patch("/api/admin/games/:id/break", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = setBreakMinutes(id, req.body.minutes);
  if (error) {
    sendJson(res, status, { error, board: boardFor(req) });
    return;
  }
  sendResult(res, 200, null);
});

app.delete("/api/admin/games/:id", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const [status, error] = deleteGame(id);
  sendResult(res, status, error);
});

app.post("/api/admin/games/:id/teams/shuffle", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const roster = rosterOf(id);
  if (!roster) {
    sendResult(res, 404, "Игрового дня уже нет");
    return;
  }
  shuffleTeams(id, roster);
  sendResult(res, 200, null);
});

app.put("/api/admin/games/:id/teams/:size", requireAdmin, (req, res) => {
  const id = routeId(req, res);
  if (id == null) return;
  const size = Number(req.params.size);
  const { teams, bench } = req.body;
  const valid = TEAM_SIZES.includes(size)
    && Array.isArray(teams)
    && teams.length <= 100
    && teams.every((team) => Array.isArray(team) && team.every(Number.isInteger))
    && Array.isArray(bench)
    && bench.every(Number.isInteger);
  if (!valid) {
    sendJson(res, 400, { error: "Некорректные команды" });
    return;
  }
  const roster = rosterOf(id);
  if (!roster) {
    sendResult(res, 404, "Игрового дня уже нет");
    return;
  }
  const [status, error] = setTeams(id, roster, size, { teams, bench });
  if (error) {
    sendJson(res, status, { error, board: boardFor(req) });
    return;
  }
  sendResult(res, 200, null);
});

// Несуществующие адреса — в основном сканеры ботов (/wp-login.php, /.env). В журнал их не пишем.
app.use("/api", (req, res) => {
  req.skipLog = true;
  sendJson(res, 404, { error: "Не найдено" });
});

app.use((req, res) => {
  req.skipLog = true;
  res.status(404).type("text/plain; charset=utf-8").send("Не найдено");
});

app.use(handleError);

export { app };

if (process.env.BASKET_NO_LISTEN !== "1") {
  const server = app.listen(PORT, HOST, () => {
    console.log(`Запись на баскет: http://${HOST}:${PORT}`);
    console.log("Слова входа: BASKET_WORD и BASKET_ADMIN_PASSWORD");
    if (SECRET_FROM_ENV) console.log("Ключ подписи взят из BASKET_SECRET");
    else console.log("Ключ подписи хранится в data/secret.key");
    console.log("Журнал запросов хранится 7 дней");
    console.log(`Часовой пояс: ${TIME_ZONE}`);
  });

  const stop = () => {
    server.close();
    db.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
