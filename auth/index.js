import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sendJson } from "../http/index.js";

function requiredWord(name) {
  const raw = process.env[name];
  if (typeof raw !== "string") {
    console.error(`Не задана переменная окружения ${name}`);
    process.exit(1);
  }
  const value = raw.normalize("NFC").trim();
  if (!value || value.length > 80) {
    console.error(`${name} должен быть непустым словом до 80 символов`);
    process.exit(1);
  }
  return value;
}

const ADMIN_PASSWORD = requiredWord("BASKET_ADMIN_PASSWORD");
const MEMBER_WORD = requiredWord("BASKET_WORD");
if (ADMIN_PASSWORD === MEMBER_WORD) {
  console.error("BASKET_ADMIN_PASSWORD и BASKET_WORD должны различаться");
  process.exit(1);
}

const SECRET_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "secret.key");
export const SECRET_FROM_ENV = Boolean(process.env.BASKET_SECRET);
const SECRET = process.env.BASKET_SECRET || fileSecret();
const COOKIE_TTL = 60 * 60 * 24 * 400;
const WORD_COOKIE = "basket-pass";
const ADMIN_COOKIE = "basket-admin";

function fileSecret() {
  try {
    const saved = fs.readFileSync(SECRET_PATH, "utf8").trim();
    if (saved) return saved;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const fresh = crypto.randomBytes(32).toString("base64url");
  fs.mkdirSync(path.dirname(SECRET_PATH), { recursive: true });
  fs.writeFileSync(SECRET_PATH, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

function digestWord(value) {
  return crypto.createHash("sha256").update(value).digest();
}

function cleanWord(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.normalize("NFC").trim();
  if (!cleaned || cleaned.length > 80) return null;
  return cleaned;
}

export function passwordOk(password) {
  const cleaned = cleanWord(password);
  if (!cleaned) return false;
  return crypto.timingSafeEqual(digestWord(cleaned), digestWord(ADMIN_PASSWORD));
}

export function wordOk(word) {
  const cleaned = cleanWord(word);
  if (!cleaned) return false;
  return crypto.timingSafeEqual(digestWord(cleaned), digestWord(MEMBER_WORD));
}

/** @returns {"admin"|"member"|null} */
export function accessFor(word) {
  if (passwordOk(word)) return "admin";
  if (wordOk(word)) return "member";
  return null;
}

function sign(value) {
  return crypto.createHmac("sha256", SECRET).update(value).digest("base64url");
}

function memberToken() {
  return sign(`member:${MEMBER_WORD}`);
}

function adminToken() {
  return sign(`admin:${ADMIN_PASSWORD}`);
}

function cookieMatches(cookieHeader, name, expected) {
  if (!cookieHeader) return false;
  const pair = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!pair) return false;
  const actual = Buffer.from(pair.slice(name.length + 1));
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}

export function memberCookie() {
  return `${WORD_COOKIE}=${memberToken()}; HttpOnly; Secure; Path=/; Max-Age=${COOKIE_TTL}; SameSite=Lax`;
}

export function memberOk(cookieHeader) {
  return cookieMatches(cookieHeader, WORD_COOKIE, memberToken());
}

export function adminCookie() {
  return `${ADMIN_COOKIE}=${adminToken()}; HttpOnly; Secure; Path=/; Max-Age=${COOKIE_TTL}; SameSite=Strict`;
}

export function adminLogoutCookie() {
  return `${ADMIN_COOKIE}=; HttpOnly; Secure; Path=/; Max-Age=0; SameSite=Strict`;
}

export function memberLogoutCookie() {
  return `${WORD_COOKIE}=; HttpOnly; Secure; Path=/; Max-Age=0; SameSite=Lax`;
}

export function logoutCookies() {
  return { "Set-Cookie": [memberLogoutCookie(), adminLogoutCookie()] };
}

export function adminOk(cookieHeader) {
  return cookieMatches(cookieHeader, ADMIN_COOKIE, adminToken());
}

export function renewCookies(cookieHeader) {
  const cookies = [];
  if (memberOk(cookieHeader)) cookies.push(memberCookie());
  if (adminOk(cookieHeader)) cookies.push(adminCookie());
  return cookies.length ? { "Set-Cookie": cookies } : {};
}

export function requireMember(req, res, next) {
  if (!adminOk(req.headers.cookie) && !memberOk(req.headers.cookie)) {
    sendJson(res, 401, { error: "Нужен пароль", code: "word" });
    return;
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (!adminOk(req.headers.cookie)) {
    sendJson(res, 401, { error: "Нужен вход организатора" });
    return;
  }
  next();
}
