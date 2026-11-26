import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import {
  ADMIN,
  WORD,
  close,
  cookiesOf,
  db,
  limit,
  listen,
  log,
  reset,
} from "./setup.js";

let base;

before(async () => {
  base = await listen();
});

after(async () => {
  await close();
});

beforeEach(() => reset());

async function api(path, { method = "GET", body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { response, data };
}

async function login(word) {
  const { response, data } = await api("/api/word", { method: "POST", body: { word } });
  return { response, data, cookie: cookiesOf(response) };
}

test("без куки закрыты данные, отметки, журнал и сообщения", async () => {
  for (const path of ["/api/board", "/api/admin/logs"]) {
    const { response, data } = await api(path);
    assert.equal(response.status, 401, path);
    assert.equal(data.code, path.startsWith("/api/admin") ? undefined : "word");
  }
  const mark = await api("/api/marks", { method: "POST", body: { playerId: 1, gameId: 1, going: true } });
  assert.equal(mark.response.status, 401);
  assert.equal(mark.data.code, "word");
  const feedback = await api("/api/feedback", { method: "POST", body: { message: "сломалось" } });
  assert.equal(feedback.response.status, 401);
  const players = await api("/api/admin/players", { method: "POST", body: { name: "Хакер" } });
  assert.equal(players.response.status, 401);
  const missing = await api("/api/nope");
  assert.equal(missing.response.status, 404);
});

test("пароль участника и организатора, неверный и пустой", async () => {
  const bad = await login("нет");
  assert.equal(bad.response.status, 401);
  assert.equal(bad.cookie, "");
  const empty = await login("   ");
  assert.equal(empty.response.status, 401);
  const member = await login(WORD);
  assert.equal(member.response.status, 200);
  assert.equal(member.data.admin, false);
  assert.match(member.response.headers.getSetCookie().join("\n"), /Secure/);
  assert.match(member.cookie, /basket-pass=/);
  assert.doesNotMatch(member.cookie, /basket-admin=[^;]/);
  const admin = await login(ADMIN);
  assert.equal(admin.data.admin, true);
  assert.match(admin.cookie, /basket-pass=/);
  assert.match(admin.cookie, /basket-admin=/);
});

test("участник видит табло без цвета и не правит состав", async () => {
  const admin = await login(ADMIN);
  const venue = await api("/api/admin/venues", {
    method: "POST",
    cookie: admin.cookie,
    body: { name: "Зал", mapUrl: "https://yandex.ru/maps/1" },
  });
  assert.equal(venue.response.status, 200);
  const venueId = db.prepare("SELECT id FROM venues").get().id;
  await api("/api/admin/players", {
    method: "POST",
    cookie: admin.cookie,
    body: { name: "Игрок", color: "blue", passes: [] },
  });
  const date = localToday();
  await api("/api/admin/games", {
    method: "POST",
    cookie: admin.cookie,
    body: { venueId, date, start: "20:00", end: "00:00", max: 8, min: 4, price: 200, comment: "вечер" },
  });
  const member = await login(WORD);
  const board = await api("/api/board", { cookie: member.cookie });
  assert.equal(board.response.status, 200);
  assert.equal(board.data.member, true);
  assert.equal(board.data.admin, false);
  assert.equal(board.data.players[0].color, undefined);
  assert.equal(board.data.games[0].end, "00:00");
  const denied = await api("/api/admin/players", {
    method: "POST",
    cookie: member.cookie,
    body: { name: "Чужой" },
  });
  assert.equal(denied.response.status, 401);
  const logs = await api("/api/admin/logs", { cookie: member.cookie });
  assert.equal(logs.response.status, 401);
  const asAdmin = await api("/api/board", { cookie: admin.cookie });
  assert.equal(asAdmin.data.players[0].color, "blue");
  assert.equal(asAdmin.data.admin, true);
});

test("отметка пишет было и стало, сообщение удаляет только админ", async () => {
  const admin = await login(ADMIN);
  await api("/api/admin/venues", { method: "POST", cookie: admin.cookie, body: { name: "Зал", mapUrl: "" } });
  const venueId = db.prepare("SELECT id FROM venues").get().id;
  await api("/api/admin/players", { method: "POST", cookie: admin.cookie, body: { name: "Оля", passes: [] } });
  const playerId = db.prepare("SELECT id FROM players").get().id;
  const date = localToday();
  await api("/api/admin/games", {
    method: "POST",
    cookie: admin.cookie,
    body: { venueId, date, start: "18:00", end: "", max: 10 },
  });
  const gameId = db.prepare("SELECT id FROM games").get().id;
  const member = await login(WORD);
  const on = await api("/api/marks", {
    method: "POST",
    cookie: member.cookie,
    body: { playerId, gameId, going: true },
  });
  assert.equal(on.response.status, 200);
  assert.equal(on.data.games[0].marks.includes(playerId), true);
  const bad = await api("/api/marks", {
    method: "POST",
    cookie: member.cookie,
    body: { playerId: "x", gameId, going: true },
  });
  assert.equal(bad.response.status, 400);
  const short = await api("/api/feedback", { method: "POST", cookie: member.cookie, body: { message: "ок" } });
  assert.equal(short.response.status, 400);
  const sent = await api("/api/feedback", { method: "POST", cookie: member.cookie, body: { message: "кнопка не жмётся" } });
  assert.equal(sent.response.status, 200);
  const badWord = await login("нет");
  assert.equal(badWord.response.status, 401);
  const journal = await api("/api/admin/logs", { cookie: admin.cookie });
  assert.equal(journal.response.status, 200);
  assert.equal(journal.data.feedback.length, 1);
  const markLog = journal.data.logs.find((entry) => entry.path === "/api/marks" && entry.status === 200);
  assert.match(markLog.action, /не идёт → идёт/);
  assert.match(markLog.action, /Оля/);
  const wordLog = journal.data.logs.find((entry) => entry.path === "/api/word" && entry.status === 401);
  assert.match(wordLog.body, /\*\*\*/);
  assert.doesNotMatch(wordLog.body, /нет/);
  const removeGuest = await api(`/api/admin/feedback/${journal.data.feedback[0].id}`, { method: "DELETE", cookie: member.cookie });
  assert.equal(removeGuest.response.status, 401);
  const removed = await api(`/api/admin/feedback/${journal.data.feedback[0].id}`, { method: "DELETE", cookie: admin.cookie });
  assert.equal(removed.response.status, 200);
  assert.equal(removed.data.feedback.length, 0);
  const missing = await api("/api/admin/feedback/999", { method: "DELETE", cookie: admin.cookie });
  assert.equal(missing.response.status, 404);
  assert.equal(log.deleteFeedback(1.5)[0], 400);
});

test("выход, кривой json, страница и CSP", async () => {
  const member = await login(WORD);
  const out = await api("/api/logout", { method: "POST", cookie: member.cookie });
  assert.equal(out.response.status, 200);
  assert.match(out.response.headers.getSetCookie().join("\n"), /Max-Age=0/);
  const headers = { "Content-Type": "application/json", Cookie: member.cookie };
  const broken = await fetch(`${base}/api/marks`, { method: "POST", headers, body: "[" });
  assert.equal(broken.status, 400);
  const arrayBody = await fetch(`${base}/api/marks`, { method: "POST", headers, body: "[]" });
  assert.equal(arrayBody.status, 400);
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /script-src 'sha256-/);
  assert.equal(page.headers.get("cache-control"), "no-store");
  const post = await api("/", { method: "POST", body: {} });
  assert.equal(post.response.status, 405);
  const slash = await api("/api/board/", { cookie: member.cookie });
  assert.equal(slash.response.status, 200);
});

function localToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

test("опрос табло пишется только от гостя", async () => {
  const guest = await api("/api/board");
  assert.equal(guest.response.status, 401);
  const guestRow = db.prepare(
    "SELECT who, status FROM request_logs WHERE path = '/api/board' ORDER BY id DESC LIMIT 1"
  ).get();
  assert.equal(guestRow.who, "guest");
  assert.equal(guestRow.status, 401);

  const member = await login(WORD);
  const before = db.prepare("SELECT COUNT(*) AS n FROM request_logs").get().n;
  const board = await api("/api/board", { cookie: member.cookie });
  assert.equal(board.response.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM request_logs").get().n, before);

  const admin = await login(ADMIN);
  const adminBefore = db.prepare("SELECT COUNT(*) AS n FROM request_logs").get().n;
  const asAdmin = await api("/api/board/", { cookie: admin.cookie });
  assert.equal(asAdmin.response.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM request_logs").get().n, adminBefore);
});

function fakeReq(socket, headers) {
  const lower = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    socket: { remoteAddress: socket },
    headers: lower,
    get(name) {
      return lower[String(name).toLowerCase()];
    },
  };
}

test("адрес клиента: прямой сокет, прокси и петля", async () => {
  assert.equal(log.clientIp(fakeReq("192.168.1.20", { "x-forwarded-for": "127.0.0.1" })), "192.168.1.20");
  assert.equal(log.clientIp(fakeReq("::ffff:10.1.2.3", { "x-forwarded-for": "198.51.100.1" })), "10.1.2.3");
  assert.equal(log.clientIp(fakeReq("::1", {})), "127.0.0.1");
  assert.equal(log.clientIp(fakeReq("127.0.0.1", { "x-forwarded-for": "1.1.1.1, 203.0.113.8" })), "203.0.113.8");
  assert.equal(
    log.clientIp(fakeReq("127.0.0.1", { "x-forwarded-for": "127.0.0.1", "x-real-ip": "198.51.100.4" })),
    "198.51.100.4"
  );
  // Заголовкам, которые прокси не перезаписывает, не верим: их подделает кто угодно.
  assert.equal(
    log.clientIp(fakeReq("127.0.0.1", { "cf-connecting-ip": "203.0.113.50", "x-forwarded-for": "10.0.0.8" })),
    "10.0.0.8"
  );
  assert.equal(log.clientIp(fakeReq("127.0.0.1", { forwarded: 'for=192.0.2.10;proto=https' })), "127.0.0.1");
  assert.equal(log.clientIp(fakeReq("127.0.0.1", { "x-real-ip": "unknown" })), "127.0.0.1");

  const response = await fetch(`${base}/api/word`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.8" },
    body: JSON.stringify({ word: WORD }),
  });
  assert.equal(response.status, 200);
  const row = db.prepare("SELECT ip FROM request_logs WHERE path = '/api/word' ORDER BY id DESC LIMIT 1").get();
  assert.equal(row.ip, "203.0.113.8");
});

test("после множества неверных паролей вход закрыт, верный тоже ждёт", async () => {
  for (let i = 0; i < limit.MAX_FAILS; i += 1) {
    assert.equal((await login("нет")).response.status, 401);
  }
  const blocked = await login(WORD);
  assert.equal(blocked.response.status, 429);
  assert.match(blocked.data.error, /Слишком много попыток/);
  assert.ok(Number(blocked.response.headers.get("retry-after")) > 0);
  limit.resetLoginLimits();
  assert.equal((await login(WORD)).response.status, 200);
});

test("счётчик попыток считает адреса раздельно и забывает через 15 минут", () => {
  const now = 1_000_000;
  for (let i = 0; i < limit.MAX_FAILS; i += 1) limit.loginFailed("203.0.113.1", now);
  assert.ok(limit.loginWait("203.0.113.1", now) > 0);
  assert.equal(limit.loginWait("203.0.113.2", now), 0);
  assert.equal(limit.loginWait("203.0.113.1", now + 15 * 60 * 1000), 0);
});

test("запросы ботов к несуществующим адресам не пишутся в журнал", async () => {
  for (const path of ["/wp-login.php", "/.env", "/api/nope"]) {
    assert.equal((await api(path)).response.status, 404, path);
  }
  assert.equal((await api("/", { method: "POST", body: {} })).response.status, 405);
  await login("нет");
  const paths = db.prepare("SELECT path FROM request_logs").all().map((row) => row.path);
  assert.deepEqual(paths, ["/api/word"]);
});
