import { HttpError } from "../http/errors.js";

export function nameKey(name) {
  return name.trim().toLowerCase().replaceAll("ё", "е").split(/\s+/).join(" ");
}

export function cleanName(value) {
  if (typeof value !== "string") throw new HttpError(400, "Некорректный запрос");
  const name = value.split(/\s+/).filter(Boolean).join(" ");
  if (!name || name.length > 80) throw new HttpError(400, "Некорректный запрос");
  return name;
}

export function cleanMapUrl(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new HttpError(400, "Ссылка должна вести на Яндекс Карты");
  const url = value.trim();
  if (!url) return null;
  if (url.length > 500) throw new HttpError(400, "Ссылка должна вести на Яндекс Карты");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new HttpError(400, "Ссылка должна вести на Яндекс Карты");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "Ссылка должна вести на Яндекс Карты");
  }
  const host = parsed.hostname.replace(/^www\./, "");
  const yandex = host === "yandex.ru" || host === "yandex.com" || host === "ya.ru" || host.endsWith(".yandex.ru") || host.endsWith(".yandex.com");
  if (!yandex) throw new HttpError(400, "Ссылка должна вести на Яндекс Карты");
  return url;
}

export function cleanDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, "Проверь дату, время, место и максимум");
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new HttpError(400, "Проверь дату, время, место и максимум");
  }
  return value;
}

export function cleanTime(value, required) {
  if (value == null || value === "") {
    if (required) throw new HttpError(400, "Проверь дату, время, место и максимум");
    return null;
  }
  if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) {
    throw new HttpError(400, "Проверь дату, время, место и максимум");
  }
  const [hour, minute] = value.split(":").map(Number);
  if (hour > 23 || minute > 59) throw new HttpError(400, "Проверь дату, время, место и максимум");
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function cleanMax(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  if (typeof value === "boolean" || !Number.isInteger(value) || value < 1 || value > 100) {
    throw new HttpError(400, "Проверь дату, время, место и максимум");
  }
  return value;
}

export function cleanMin(value, max) {
  if (value == null || value === "") return null;
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  if (typeof value === "boolean" || !Number.isInteger(value) || value < 1 || value > 100) {
    throw new HttpError(400, "Проверь минимум");
  }
  if (value > max) throw new HttpError(400, "Минимум больше максимума");
  return value;
}

export function cleanPrice(value) {
  if (value == null || value === "") return null;
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  if (typeof value === "boolean" || !Number.isInteger(value) || value < 0 || value > 100000) {
    throw new HttpError(400, "Проверь стоимость");
  }
  return value;
}

const ROW_COLORS = new Set(["yellow", "green", "blue", "pink", "orange", "lilac"]);
const PASS_DAYS = new Set(["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]);

export function cleanRowColor(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !ROW_COLORS.has(value)) {
    throw new HttpError(400, "Некорректный цвет");
  }
  return value;
}

export function cleanPassDays(value) {
  if (value == null || value === "") return [];
  if (!Array.isArray(value)) throw new HttpError(400, "Некорректные дни абонемента");
  const days = [];
  for (const item of value) {
    if (typeof item !== "string" || !PASS_DAYS.has(item)) {
      throw new HttpError(400, "Некорректные дни абонемента");
    }
    if (!days.includes(item)) days.push(item);
  }
  return ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].filter((day) => days.includes(day));
}

export function cleanComment(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new HttpError(400, "Некорректный запрос");
  const comment = value.split(/\s+/).filter(Boolean).join(" ");
  if (!comment) return null;
  if (comment.length > 80) throw new HttpError(400, "Комментарий слишком длинный");
  return comment;
}
