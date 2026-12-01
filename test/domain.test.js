import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { HttpError } from "../http/errors.js";
import {
  board,
  db,
  games,
  isoOn,
  marks,
  nextMonthIso,
  players,
  reset,
  teams,
  validate,
  venues,
  weekdays,
} from "./setup.js";

const { cleanComment, cleanDate, cleanMapUrl, cleanMax, cleanMin, cleanName, cleanPassDays, cleanPrice, cleanRowColor, cleanTime, nameKey } = validate;

function throws(fn, status, message) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, status);
    if (message) assert.equal(error.message, message);
    return true;
  });
}

beforeEach(() => reset());

test("имена: пробелы, ё и пустые", () => {
  assert.equal(nameKey("  Пётр   Иванов "), "петр иванов");
  assert.equal(cleanName("  Анна   Белова "), "Анна Белова");
  throws(() => cleanName(""), 400);
  throws(() => cleanName("   "), 400);
  throws(() => cleanName(1), 400);
  throws(() => cleanName("а".repeat(81)), 400);
});

test("даты и время", () => {
  assert.equal(cleanDate("2026-11-24"), "2026-11-24");
  throws(() => cleanDate("2026-02-31"), 400);
  throws(() => cleanDate("24.11.2026"), 400);
  throws(() => cleanDate(null), 400);
  assert.equal(cleanTime("07:05", true), "07:05");
  assert.equal(cleanTime("00:00", true), "00:00");
  throws(() => cleanTime("7:5", true), 400);
  assert.equal(cleanTime("", false), null);
  assert.equal(cleanTime(null, false), null);
  throws(() => cleanTime("", true), 400);
  throws(() => cleanTime("24:00", true), 400);
  throws(() => cleanTime("12:60", true), 400);
  throws(() => cleanTime("noon", true), 400);
});

test("числа: максимум, минимум, цена", () => {
  assert.equal(cleanMax("10"), 10);
  assert.equal(cleanMax(1), 1);
  assert.equal(cleanMax(100), 100);
  throws(() => cleanMax(0), 400);
  throws(() => cleanMax(101), 400);
  throws(() => cleanMax(true), 400);
  throws(() => cleanMax("10.5"), 400);
  assert.equal(cleanMin("", 10), null);
  assert.equal(cleanMin(null, 10), null);
  assert.equal(cleanMin("3", 10), 3);
  throws(() => cleanMin(11, 10), 400, "Минимум больше максимума");
  throws(() => cleanMin(0, 10), 400);
  assert.equal(cleanPrice(""), null);
  assert.equal(cleanPrice(0), 0);
  assert.equal(cleanPrice("500"), 500);
  throws(() => cleanPrice(-1), 400);
  throws(() => cleanPrice(100001), 400);
});

test("цвет, абонемент, комментарий, карта", () => {
  assert.equal(cleanRowColor(""), null);
  assert.equal(cleanRowColor("green"), "green");
  throws(() => cleanRowColor("red"), 400);
  assert.deepEqual(cleanPassDays(null), []);
  assert.deepEqual(cleanPassDays(["Сб", "Пн", "Пн", "Вт"]), ["Пн", "Вт", "Сб"]);
  throws(() => cleanPassDays("Пн"), 400);
  throws(() => cleanPassDays(["Пнд"]), 400);
  assert.equal(cleanComment("  два   слова "), "два слова");
  assert.equal(cleanComment("   "), null);
  throws(() => cleanComment("я".repeat(81)), 400);
  assert.equal(cleanMapUrl(""), null);
  assert.equal(cleanMapUrl("https://yandex.ru/maps/-/abc"), "https://yandex.ru/maps/-/abc");
  assert.equal(cleanMapUrl("https://www.yandex.com/maps/1"), "https://www.yandex.com/maps/1");
  throws(() => cleanMapUrl("https://google.com/maps"), 400);
  throws(() => cleanMapUrl("notaurl"), 400);
  throws(() => cleanMapUrl("ftp://yandex.ru/maps"), 400);
});

test("дни недели и абонемент текущего месяца", () => {
  assert.equal(weekdays.weekdayOf("2026-11-24"), "Вт");
  assert.equal(weekdays.weekdayOf("2026-11-02"), "Пн");
  assert.equal(weekdays.monthOf("2026-11-24"), "2026-11");
  assert.equal(weekdays.monthOf("bad"), null);
  const packed = weekdays.packPassDays(["Вс", "Пн"]);
  assert.deepEqual(weekdays.parsePassDays(packed), ["Пн", "Вс"]);
  assert.deepEqual(weekdays.parsePassDays("{"), []);
  assert.deepEqual(weekdays.parsePassDays(null), []);
  const month = weekdays.currentMonth();
  assert.deepEqual(weekdays.activePassDays(packed, month, month), ["Пн", "Вс"]);
  assert.deepEqual(weekdays.activePassDays(packed, "2000-01", month), []);
  assert.equal(weekdays.inPassMonth(`${month}-01`, month), true);
  assert.equal(weekdays.inPassMonth(nextMonthIso(), month), false);
});

test("участники: дубли, цвет, порядок, чужой id", () => {
  assert.deepEqual(players.addPlayer("Иван", null, []), [200, null]);
  assert.deepEqual(players.addPlayer("  иван ", null, []), [409, "Такое имя уже есть"]);
  assert.deepEqual(players.addPlayer("Пётр", "blue", []), [200, null]);
  assert.deepEqual(players.addPlayer("Петр", null, []), [409, "Такое имя уже есть"]);
  const ids = db.prepare("SELECT id, name FROM players ORDER BY sort_order, id").all();
  const ivan = ids.find((row) => row.name === "Иван").id;
  const petr = ids.find((row) => row.name === "Пётр").id;
  assert.deepEqual(players.renamePlayer(ivan, "Иван Петров"), [200, null]);
  assert.deepEqual(players.renamePlayer(999, "Кто-то"), [404, "Участника уже нет"]);
  assert.deepEqual(players.setPlayerColor(petr, "pink"), [200, null]);
  assert.deepEqual(players.setPlayerColor(petr, null), [200, null]);
  assert.deepEqual(players.setPlayerColor(999, "green"), [404, "Участника уже нет"]);
  assert.deepEqual(players.movePlayer(ivan, -1), [200, null]);
  assert.equal(db.prepare("SELECT id FROM players ORDER BY sort_order, id").all()[0].id, ivan);
  assert.deepEqual(players.movePlayer(ivan, 1), [200, null]);
  assert.equal(db.prepare("SELECT id FROM players ORDER BY sort_order, id").all()[0].id, petr);
  assert.deepEqual(players.movePlayer(999, 1), [404, "Участника уже нет"]);
  assert.deepEqual(players.deletePlayer(ivan), [200, null]);
  assert.deepEqual(players.deletePlayer(ivan), [404, "Участника уже нет"]);
});

test("абонемент отмечает игры только своего дня и месяца", () => {
  const day = upcomingWeekday();
  const label = weekdays.weekdayOf(day);
  players.addPlayer("С абонементом", null, [label]);
  players.addPlayer("Без", null, []);
  const holder = db.prepare("SELECT id FROM players WHERE name = ?").get("С абонементом").id;
  const other = db.prepare("SELECT id FROM players WHERE name = ?").get("Без").id;
  const venueId = insertVenue("Зал");
  const thisGame = insertGame(venueId, day);
  const later = insertGame(venueId, nextMonthIso());
  const marked = db.prepare("SELECT game_id FROM marks WHERE player_id = ?").all(holder).map((row) => row.game_id);
  assert.ok(marked.includes(thisGame));
  assert.equal(marked.includes(later), false);
  assert.equal(db.prepare("SELECT 1 AS ok FROM marks WHERE player_id = ?").get(other), undefined);
  players.setPlayerPasses(other, [label]);
  assert.ok(db.prepare("SELECT 1 AS ok FROM marks WHERE player_id = ? AND game_id = ?").get(other, thisGame));
  players.setPlayerPasses(holder, []);
  const view = board.board({ colors: true });
  const shown = view.players.find((player) => player.id === other);
  assert.deepEqual(shown.passes, [label]);
  assert.equal(view.players.find((player) => player.id === holder).passes, undefined);
});

test("залы: дубль, ссылка, удаление занятого, смена имени в днях", () => {
  assert.deepEqual(venues.addVenue(venues.venuePayload({ name: "Зал", mapUrl: "" })), [200, null]);
  assert.deepEqual(venues.addVenue(venues.venuePayload({ name: "зал", mapUrl: "" })), [409, "Такой зал уже есть"]);
  throws(() => venues.venuePayload({ name: "Новый", mapUrl: "https://example.com" }), 400);
  const id = db.prepare("SELECT id FROM venues").get().id;
  const gameId = insertGame(id, isoOn("Пн"));
  assert.deepEqual(venues.deleteVenue(id), [409, "Зал стоит в игровых днях"]);
  assert.deepEqual(venues.updateVenue(id, venues.venuePayload({
    name: "Новый зал",
    mapUrl: "https://yandex.ru/maps/1",
  })), [200, null]);
  assert.equal(db.prepare("SELECT place FROM games WHERE id = ?").get(gameId).place, "Новый зал");
  assert.deepEqual(venues.updateVenue(999, venues.venuePayload({ name: "Нет", mapUrl: "" })), [404, "Зала уже нет"]);
  games.deleteGame(gameId);
  assert.deepEqual(venues.deleteVenue(id), [200, null]);
  assert.deepEqual(venues.deleteVenue(id), [404, "Зала уже нет"]);
});

test("игровой день: зал, полночь, совпадение времени", () => {
  const venueId = insertVenue("Площадка");
  const ok = games.gamePayload({
    venueId: String(venueId),
    date: upcomingWeekday(),
    start: "22:00",
    end: "00:00",
    max: 10,
    min: 6,
    price: 300,
    comment: "  кольца  ",
  });
  assert.equal(ok.end, "00:00");
  assert.equal(ok.place, "Площадка");
  assert.equal(ok.min, 6);
  assert.equal(ok.comment, "кольца");
  assert.equal(ok.courts, 2);
  assert.equal(games.gamePayload({ ...ok, courts: "1" }).courts, 1);
  assert.equal(games.gamePayload({ ...ok, courts: 9 }).courts, 2);
  games.addGame(ok);
  const id = db.prepare("SELECT id FROM games").get().id;
  assert.equal(board.board().games[0].courts, 2);
  assert.deepEqual(games.updateGame(id, games.gamePayload({ ...ok, courts: 1 })), [200, null]);
  assert.equal(board.board().games[0].courts, 1);
  throws(() => games.gamePayload({ ...ok, venueId, end: "22:00" }), 400, "Конец совпадает с началом");
  throws(() => games.gamePayload({ ...ok, venueId: 999 }), 400, "Выбери зал");
  throws(() => games.gamePayload({ ...ok, venueId: "нет" }), 400, "Выбери зал");
  throws(() => games.gamePayload({ ...ok, venueId, min: 11 }), 400, "Минимум больше максимума");
  assert.deepEqual(games.updateGame(999, ok), [404, "Игрового дня уже нет"]);
  assert.deepEqual(games.deleteGame(id), [200, null]);
  assert.deepEqual(games.deleteGame(id), [404, "Игрового дня уже нет"]);
});

test("отметки: было и стало, повтор, чужие id", () => {
  const venueId = insertVenue("Зал");
  const gameId = insertGame(venueId, isoOn("Пт"));
  players.addPlayer("Марк", null, []);
  const playerId = db.prepare("SELECT id FROM players").get().id;
  const [status, error, change] = marks.setMark(playerId, gameId, true);
  assert.equal(status, 200);
  assert.equal(error, null);
  assert.deepEqual(change, { was: false, going: true, player: "Марк", game: isoOn("Пт") });
  const again = marks.setMark(playerId, gameId, true);
  assert.equal(again[2].was, true);
  assert.equal(again[2].going, true);
  const off = marks.setMark(playerId, gameId, false);
  assert.equal(off[2].was, true);
  assert.equal(off[2].going, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM marks").get().n, 0);
  assert.equal(marks.setMark(999, gameId, true)[0], 404);
  assert.equal(marks.setMark(playerId, 999, true)[0], 404);
});

test("снятая отметка по абонементу не возвращается после правок", () => {
  const day = upcomingWeekday();
  const label = weekdays.weekdayOf(day);
  const venueId = insertVenue("Зал");
  players.addPlayer("С абонементом", null, [label]);
  const holder = db.prepare("SELECT id FROM players").get().id;
  const gameId = insertGame(venueId, day);
  const marked = () => Boolean(db.prepare("SELECT 1 AS ok FROM marks WHERE player_id = ? AND game_id = ?").get(holder, gameId));
  assert.equal(marked(), true);

  marks.setMark(holder, gameId, false);
  const payload = { venueId, date: day, start: "19:00", max: 10, price: 500 };
  games.updateGame(gameId, games.gamePayload(payload));
  players.setPlayerPasses(holder, [label]);
  assert.equal(marked(), false);

  marks.setMark(holder, gameId, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM skips").get().n, 0);
  marks.setMark(holder, gameId, false);
  marks.setMark(holder, gameId, true);
  games.updateGame(gameId, games.gamePayload(payload));
  assert.equal(marked(), true);
});

test("отказ от абонемента снимает его отметки, свои отметки игрока остаются", () => {
  const day = upcomingWeekday();
  const label = weekdays.weekdayOf(day);
  const venueId = insertVenue("Зал");
  players.addPlayer("С абонементом", null, [label]);
  players.addPlayer("Сам записался", null, [label]);
  const [holder, manual] = db.prepare("SELECT id FROM players ORDER BY id").all().map((row) => row.id);
  const gameId = insertGame(venueId, day);
  const marked = (id) => Boolean(db.prepare("SELECT 1 AS ok FROM marks WHERE player_id = ? AND game_id = ?").get(id, gameId));
  assert.equal(marked(holder), true);

  // второй игрок снялся и записался сам: отметка теперь его, а не абонемента
  marks.setMark(manual, gameId, false);
  marks.setMark(manual, gameId, true);

  players.setPlayerPasses(holder, []);
  players.setPlayerPasses(manual, []);
  assert.equal(marked(holder), false);
  assert.equal(marked(manual), true);

  // абонемент вернули: отметка снова ставится
  players.setPlayerPasses(holder, [label]);
  assert.equal(marked(holder), true);
});

test("схема базы помечена последней версией", () => {
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 3);
});

test("команды: мало людей, абонемент не на замене, резерв уходит на замену", () => {
  const day = isoOn("Сб");
  const venueId = insertVenue("Зал");
  const gameId = insertGame(venueId, day, 10);
  const ids = [];
  for (let i = 0; i < 7; i += 1) {
    const passes = i === 0 ? ["Сб"] : [];
    players.addPlayer(`Игрок ${i}`, null, passes);
    ids.push(db.prepare("SELECT id FROM players WHERE name = ?").get(`Игрок ${i}`).id);
    if (i !== 0) marks.setMark(ids[i], gameId, true);
  }
  marks.setMark(ids[0], gameId, true);
  const roster = teams.rosterOf(gameId);
  assert.equal(roster[0], ids[0]);
  assert.equal(teams.rosterOf(999), null);
  assert.deepEqual(teams.setTeams(gameId, roster, 5, { teams: [roster], bench: [] })[0], 400);

  const pass = ids[0];
  const reserve = roster[roster.length - 1];
  const rest = roster.filter((id) => id !== pass && id !== reserve);
  const layout = {
    teams: [[reserve, rest[0], rest[1]], [rest[2], rest[3], rest[4]]],
    bench: [pass],
  };
  assert.deepEqual(teams.setTeams(gameId, roster, 3, layout), [200, null]);
  const saved = JSON.parse(db.prepare("SELECT data FROM teams WHERE game_id = ? AND size = 3").get(gameId).data);
  assert.equal(saved.bench.includes(pass), false);
  assert.ok(saved.bench.includes(reserve));
  assert.ok(saved.teams.flat().includes(pass));

  teams.shuffleTeams(gameId, roster);
  const shuffled = JSON.parse(db.prepare("SELECT data FROM teams WHERE game_id = ? AND size = 3").get(gameId).data);
  assert.equal(shuffled.bench.includes(pass), false);
  const flat = [...shuffled.teams.flat(), ...shuffled.bench].sort((a, b) => a - b);
  assert.deepEqual(flat, roster.slice().sort((a, b) => a - b));
});

test("резерв дня не входит в команды", () => {
  const day = upcomingWeekday();
  const venueId = insertVenue("Зал");
  const gameId = insertGame(venueId, day, 15);
  const ids = [];
  for (let i = 0; i < 18; i += 1) {
    players.addPlayer(`Игрок ${i}`, null, []);
    ids.push(db.prepare("SELECT id FROM players WHERE name = ?").get(`Игрок ${i}`).id);
    marks.setMark(ids[i], gameId, true);
  }
  const roster = teams.rosterOf(gameId);
  assert.equal(roster.length, 18);
  const dayReserve = new Set(roster.slice(15));
  teams.shuffleTeams(gameId, roster);
  const three = JSON.parse(db.prepare("SELECT data FROM teams WHERE game_id = ? AND size = 3").get(gameId).data);
  assert.equal(three.teams.length, 5);
  assert.equal(three.teams.flat().length, 15);
  assert.equal(three.bench.length, 3);
  assert.ok([...dayReserve].every((id) => three.bench.includes(id)));
  assert.ok(three.teams.every((team) => team.every((id) => !dayReserve.has(id))));
  const five = JSON.parse(db.prepare("SELECT data FROM teams WHERE game_id = ? AND size = 5").get(gameId).data);
  assert.equal(five.teams.length, 3);
  assert.equal(five.teams.flat().length, 15);
  assert.equal(five.bench.length, 3);
  assert.ok([...dayReserve].every((id) => five.bench.includes(id)));
  assert.ok(five.teams.every((team) => team.every((id) => !dayReserve.has(id))));

  const bad = {
    teams: [roster.slice(0, 5), roster.slice(5, 10), roster.slice(10, 15), roster.slice(15, 18)],
    bench: [],
  };
  assert.equal(teams.setTeams(gameId, roster, 5, bad)[0], 400);

  const view = board.board();
  const game = view.games.find((item) => item.id === gameId);
  assert.equal(game.teams[3].teams.length, 5);
  assert.equal(game.teams[5].teams.length, 3);
  assert.ok(game.teams[5].bench.every((id) => roster.includes(id)));

  const wide = insertGame(venueId, day, 20);
  for (const id of ids) marks.setMark(id, wide, true);
  players.addPlayer("Игрок 18", null, []);
  players.addPlayer("Игрок 19", null, []);
  const extra = db.prepare("SELECT id FROM players WHERE name IN ('Игрок 18', 'Игрок 19') ORDER BY name").all();
  for (const row of extra) marks.setMark(row.id, wide, true);
  const full = teams.rosterOf(wide);
  assert.equal(full.length, 20);
  teams.shuffleTeams(wide, full);
  const fours = JSON.parse(db.prepare("SELECT data FROM teams WHERE game_id = ? AND size = 5").get(wide).data);
  assert.equal(fours.teams.length, 4);
  assert.equal(fours.bench.length, 0);
  assert.equal(teams.queueCourts(5, 2), 1);
  assert.equal(teams.queueCourts(3, 2), 2);
  const fiveWaves = teams.matchWaves(fours.teams.length, 3, teams.queueCourts(5, 2));
  assert.ok(fiveWaves.every((wave) => wave.length === 1));
  const threeWaves = teams.matchWaves(4, 3, teams.queueCourts(3, 2));
  assert.ok(threeWaves.every((wave) => wave.length === 2));
});

test("очередь игр реже повторяет соперников", () => {
  assert.deepEqual(teams.matchSlots(1, 4), []);
  assert.deepEqual(teams.matchSlots(2, 3), [[0, 1], [0, 1], [0, 1]]);
  const once = teams.matchSlots(4, 6);
  const pairKey = ([a, b]) => `${a}:${b}`;
  assert.equal(new Set(once.map(pairKey)).size, 6);
  for (let i = 1; i < once.length; i += 1) assert.notDeepEqual(once[i], once[i - 1]);
  const twice = teams.matchSlots(3, 6);
  const counts = new Map();
  for (const pair of twice) counts.set(pairKey(pair), (counts.get(pairKey(pair)) || 0) + 1);
  assert.deepEqual([...counts.values()].sort(), [2, 2, 2]);
  assert.equal(teams.sessionSlots("19:00", "21:00", 8, 4), 12);
  assert.equal(teams.sessionSlots("22:00", "00:00", 8, 4), 12);
  assert.equal(teams.sessionSlots("19:00", "21:00", 10, 4), 10);
  assert.equal(teams.sessionSlots("19:00", "21:00", 8, 4, 0), 15);
  assert.equal(teams.sessionSlots("19:00", null, 8, 4), 6);
  assert.equal(teams.sessionSlots("19:00", "21:00", 8, 1), 0);
  const sideBySide = teams.matchWaves(4, 3, 2);
  assert.equal(sideBySide.length, 3);
  for (const wave of sideBySide) {
    assert.equal(wave.length, 2);
    assert.equal(new Set(wave.flat()).size, 4);
  }
  assert.equal(new Set(sideBySide.flat().map(([a, b]) => `${a}:${b}`)).size, 6);
  assert.deepEqual(teams.matchWaves(4, 6, 1), teams.matchSlots(4, 6).map((pair) => [pair]));
  const three = teams.matchWaves(3, 6, 2);
  assert.ok(three.every((wave) => wave.length === 1));
  const six = teams.matchWaves(6, 3, 2);
  const played = Array(6).fill(0);
  for (const wave of six) {
    assert.equal(wave.length, 2);
    assert.equal(new Set(wave.flat()).size, 4);
    for (const id of wave.flat()) played[id] += 1;
  }
  assert.ok(Math.max(...played) - Math.min(...played) <= 1);

  const venueId = insertVenue("Зал");
  const gameId = insertGame(venueId, upcomingWeekday());
  assert.equal(board.board().games[0].slotMinutes, 8);
  assert.equal(board.board().games[0].breakMinutes, 2);
  assert.deepEqual(games.setSlotMinutes(gameId, 10), [200, null]);
  assert.equal(board.board().games[0].slotMinutes, 10);
  assert.equal(games.setSlotMinutes(gameId, 3)[0], 400);
  assert.equal(games.setSlotMinutes(gameId, 10.5)[0], 400);
  assert.equal(games.setSlotMinutes(999, 8)[0], 404);
  assert.deepEqual(games.setBreakMinutes(gameId, 0), [200, null]);
  assert.equal(board.board().games[0].breakMinutes, 0);
  assert.equal(board.board().games[0].slotMinutes, 10);
  assert.deepEqual(games.setBreakMinutes(gameId, 5), [200, null]);
  assert.equal(board.board().games[0].breakMinutes, 5);
  assert.equal(games.setBreakMinutes(gameId, -1)[0], 400);
  assert.equal(games.setBreakMinutes(gameId, 16)[0], 400);
  assert.equal(games.setBreakMinutes(gameId, 2.5)[0], 400);
  assert.equal(games.setBreakMinutes(999, 2)[0], 404);
});

test("табло не отдаёт прошедшие дни", () => {
  const venueId = insertVenue("Зал");
  const past = new Date();
  past.setDate(past.getDate() - 2);
  const pad = (n) => String(n).padStart(2, "0");
  const pastIso = `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}`;
  insertGame(venueId, pastIso);
  const todayId = insertGame(venueId, upcomingWeekday());
  const ids = board.board().games.map((game) => game.id);
  assert.deepEqual(ids, [todayId]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games").get().n, 2);
});

test("табло прячет цвет от участника и считает резерв", () => {
  const venueId = insertVenue("Зал");
  insertGame(venueId, upcomingWeekday(), 1);
  players.addPlayer("Первый", "yellow", []);
  players.addPlayer("Второй", "green", []);
  const [first, second] = db.prepare("SELECT id FROM players ORDER BY sort_order").all();
  const gameId = db.prepare("SELECT id FROM games").get().id;
  marks.setMark(first.id, gameId, true);
  marks.setMark(second.id, gameId, true);
  const admin = board.board({ colors: true });
  const member = board.board({ colors: false });
  assert.equal(admin.players[0].color, "yellow");
  assert.equal(member.players[0].color, undefined);
  const game = admin.games[0];
  assert.equal(game.count, 1);
  assert.equal(game.reserve, 1);
  assert.equal(game.full, true);
});

function upcomingWeekday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function insertVenue(name) {
  venues.addVenue(venues.venuePayload({ name, mapUrl: "" }));
  return db.prepare("SELECT id FROM venues WHERE name = ?").get(name).id;
}

function insertGame(venueId, date, max = 12) {
  games.addGame(games.gamePayload({
    venueId,
    date,
    start: "19:00",
    end: "21:00",
    max,
    min: "",
    price: "",
    comment: "",
  }));
  return db.prepare("SELECT id FROM games ORDER BY id DESC LIMIT 1").get().id;
}
