export const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export function weekdayOf(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const index = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  return WEEKDAYS[index];
}

export function currentMonth() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

export function todayIso() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function monthOf(iso) {
  return typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(0, 7) : null;
}

export function parsePassDays(raw) {
  if (raw == null || raw === "") return [];
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(value)) return [];
    return WEEKDAYS.filter((day) => value.includes(day));
  } catch {
    return [];
  }
}

export function packPassDays(days) {
  return JSON.stringify(WEEKDAYS.filter((day) => days.includes(day)));
}

export function activePassDays(passDays, passMonth, month = currentMonth()) {
  if (!passMonth || passMonth !== month) return [];
  return parsePassDays(passDays);
}

export function inPassMonth(iso, month = currentMonth()) {
  return monthOf(iso) === month;
}
