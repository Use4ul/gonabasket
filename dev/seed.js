import { db } from "../db/index.js";
import { nameKey } from "../validate/index.js";
import { currentMonth, inPassMonth, packPassDays, weekdayOf } from "../weekdays/index.js";

const PLAYERS = [
  ["Алексей Смирнов", "yellow", ["Пн", "Ср"]],
  ["Дмитрий Иванов", null, ["Пт"]],
  ["Сергей Кузнецов", "green", null],
  ["Андрей Попов", null, ["Вт", "Чт"]],
  ["Максим Васильев", null, null],
  ["Иван Петров", "blue", ["Пн"]],
  ["Артём Соколов", null, null],
  ["Никита Михайлов", null, ["Сб"]],
  ["Михаил Новиков", "pink", null],
  ["Егор Фёдоров", null, ["Пт"]],
  ["Кирилл Морозов", null, null],
  ["Илья Волков", "orange", ["Ср", "Пт"]],
  ["Роман Алексеев", null, null],
  ["Павел Лебедев", null, null],
  ["Владимир Семёнов", "lilac", ["Вт"]],
  ["Тимур Егоров", null, null],
  ["Глеб Павлов", null, null],
  ["Денис Козлов", null, null],
  ["Олег Степанов", null, null],
  ["Антон Николаев", null, null],
  ["Евгений Орлов", null, null],
  ["Григорий Андреев", null, null],
  ["Константин Константинопольский-Ахмедов", null, null],
  ["Марк", null, null],
  ["Лев Захаров", null, null],
  ["Фёдор Зайцев", null, null],
];

const VENUES = [
  ["Зал на Ленина", "https://yandex.ru/maps/?text=%D0%9B%D0%B5%D0%BD%D0%B8%D0%BD%D0%B0%2010"],
  ["Школа №5", "https://yandex.ru/maps/?text=%D0%A8%D0%BA%D0%BE%D0%BB%D0%B0%205"],
  ["Площадка в парке", null],
];

// [сдвиг в днях от сегодня, начало, конец, площадка, максимум, минимум, цена, комментарий, сколько записалось]
const GAMES = [
  [-14, "19:00", "21:00", 0, 12, 6, 300, null, 11],
  [-7, "19:00", "21:00", 0, 12, 6, 300, null, 12],
  [-3, "20:00", "22:00", 1, 10, null, null, "Прошедшая игра", 7],
  [1, "19:00", "21:00", 0, 20, 6, 350, "Большая игра: 20 мест и запас", 22],
  [3, "20:00", "22:00", 1, 10, 4, 250, null, 5],
  [5, "18:00", "20:00", 2, 10, null, null, "На улице, если не будет дождя", 4],
  [7, "19:00", "21:00", 0, 12, 6, 300, null, 12],
  [8, "21:00", null, 1, 10, 6, 250, "Пока никто не записался", 0],
  [10, "19:00", "21:00", 0, 10, null, 300, null, 9],
  [14, "19:00", "21:30", 0, 16, 8, 400, null, 16],
  [21, "20:00", "22:00", 1, 10, null, 250, null, 3],
  [28, "19:00", "21:00", 0, 12, 6, 300, "Далеко впереди", 1],
];

function localDate(offset) {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  const pad = (n) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

function shuffled(list, seed) {
  const result = [...list];
  let state = seed;
  for (let i = result.length - 1; i > 0; i--) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const j = state % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function seed() {
  if (db.prepare("SELECT COUNT(*) AS n FROM players").get().n > 0) return false;

  db.exec("BEGIN");
  try {
    const month = currentMonth();
    const addPlayer = db.prepare(
      "INSERT INTO players (name, name_key, sort_order, row_color, pass_days, pass_month) VALUES (?, ?, ?, ?, ?, ?)"
    );
    const playerIds = PLAYERS.map(([name, color, passes], index) =>
      Number(addPlayer.run(
        name,
        nameKey(name),
        index,
        color,
        passes?.length ? packPassDays(passes) : null,
        passes?.length ? month : null
      ).lastInsertRowid)
    );
    const passByPlayer = new Map(
      PLAYERS.map(([, , passes], index) => [playerIds[index], passes || []])
    );

    const addVenue = db.prepare("INSERT INTO venues (name, name_key, map_url, sort_order) VALUES (?, ?, ?, ?)");
    const venueIds = VENUES.map(([name, url], index) => Number(addVenue.run(name, nameKey(name), url, index).lastInsertRowid));

    const addGame = db.prepare(`
      INSERT INTO games (date, start_time, end_time, place, venue_id, max_players, min_players, price, comment)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const addMark = db.prepare("INSERT OR IGNORE INTO marks (player_id, game_id) VALUES (?, ?)");
    GAMES.forEach(([offset, start, end, venue, max, min, price, comment, going], index) => {
      const date = localDate(offset);
      const gameId = addGame.run(date, start, end, VENUES[venue][0], venueIds[venue], max, min, price, comment).lastInsertRowid;
      const day = weekdayOf(date);
      const passHolders = inPassMonth(date, month)
        ? playerIds.filter((id) => passByPlayer.get(id)?.includes(day))
        : [];
      for (const playerId of passHolders) addMark.run(playerId, gameId);
      if (going > 0) {
        const rest = shuffled(playerIds.filter((id) => !passHolders.includes(id)), index + 1);
        for (const playerId of [...passHolders, ...rest].slice(0, going)) addMark.run(playerId, gameId);
      }
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return true;
}
