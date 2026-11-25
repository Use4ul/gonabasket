import { board } from "../board/index.js";
import { HttpError } from "./errors.js";

export { HttpError } from "./errors.js";

export function sendJson(res, status, payload, headers = {}) {
  res.set("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(headers)) res.set(name, value);
  res.status(status).json(payload);
}

export function routeId(req, res) {
  if (!/^\d+$/.test(req.params.id)) {
    sendJson(res, 404, { error: "Не найдено" });
    return null;
  }
  return Number(req.params.id);
}

export function sendResult(res, status, error) {
  if (error) {
    sendJson(res, status, { error });
    return;
  }
  sendJson(res, 200, { ...board({ colors: true }), admin: true, member: true });
}

export function trimSlash(req, _res, next) {
  if (req.path.length > 1 && req.path.endsWith("/")) {
    const query = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    req.url = `${req.path.slice(0, -1)}${query}`;
  }
  next();
}

export function objectBody(req, res, next) {
  if (req.body === undefined) req.body = {};
  if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
    sendJson(res, 400, { error: "Некорректный запрос" });
    return;
  }
  next();
}

export function handleError(error, _req, res, next) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.message });
    return;
  }
  if (error.type === "entity.parse.failed" || error.type === "entity.too.large" || error.type === "request.size.invalid") {
    sendJson(res, 400, { error: "Некорректный запрос" });
    return;
  }
  console.error(error);
  if (res.headersSent) {
    next(error);
    return;
  }
  sendJson(res, 500, { error: "Ошибка сервера" });
}
