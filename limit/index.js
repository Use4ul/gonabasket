// Ограничение неверных попыток входа по IP. Хранится в памяти: после перезапуска счёт сбрасывается.
const WINDOW_MS = 15 * 60 * 1000;
export const MAX_FAILS = 20;

const fails = new Map();

function entryOf(key, now) {
  const entry = fails.get(key);
  if (entry && entry.reset <= now) {
    fails.delete(key);
    return null;
  }
  return entry || null;
}

function sweep(now) {
  for (const [key, entry] of fails) {
    if (entry.reset <= now) fails.delete(key);
  }
}

/** Сколько минут ждать, если вход с этого адреса закрыт; 0 — можно пробовать. */
export function loginWait(ip, now = Date.now()) {
  const entry = entryOf(ip || "unknown", now);
  if (!entry || entry.count < MAX_FAILS) return 0;
  return Math.max(1, Math.ceil((entry.reset - now) / 60_000));
}

export function loginFailed(ip, now = Date.now()) {
  const key = ip || "unknown";
  if (fails.size > 10_000) sweep(now);
  const entry = entryOf(key, now) || { count: 0, reset: now + WINDOW_MS };
  entry.count += 1;
  fails.set(key, entry);
}

export function resetLoginLimits() {
  fails.clear();
}
