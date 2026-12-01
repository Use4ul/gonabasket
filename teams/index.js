import { db } from "../db/index.js";
import { activePassDays, currentMonth, inPassMonth, weekdayOf } from "../weekdays/index.js";

export const TEAM_SIZES = [3, 5];

function shuffle(list) {
  const items = list.slice();
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

const MIN_PLAYERS = { 3: 1, 5: 10 };

function playersFor(roster, size) {
  return roster.length >= MIN_PLAYERS[size] ? roster : [];
}

function evenSplit(players, size) {
  return Math.floor(players / size) < 2;
}

function teamCount(players, size) {
  if (!players) return 0;
  return evenSplit(players, size) ? Math.min(players, 2) : Math.floor(players / size);
}

function cut(order, size) {
  const count = teamCount(order.length, size);
  const teams = [];
  if (evenSplit(order.length, size)) {
    let at = 0;
    for (let i = 0; i < count; i += 1) {
      const length = Math.ceil((order.length - at) / (count - i));
      teams.push(order.slice(at, at + length));
      at += length;
    }
    return { teams, bench: [] };
  }
  for (let i = 0; i < count; i += 1) teams.push(order.slice(i * size, (i + 1) * size));
  return { teams, bench: order.slice(count * size) };
}

function members(layout) {
  return [...layout.teams.flat(), ...layout.bench];
}

function passSetFor(date) {
  const month = currentMonth();
  if (!inPassMonth(date, month)) return new Set();
  const weekday = weekdayOf(date);
  const players = db.prepare("SELECT id, pass_days, pass_month FROM players").all();
  const set = new Set();
  for (const player of players) {
    if (activePassDays(player.pass_days, player.pass_month, month).includes(weekday)) {
      set.add(player.id);
    }
  }
  return set;
}

/** @returns {{ pass: Set<number>, reserve: Set<number> }} */
function tiersFor(gameId, roster) {
  const game = db.prepare("SELECT date, max_players FROM games WHERE id = ?").get(gameId);
  const pass = game ? passSetFor(game.date) : new Set();
  const reserve = new Set();
  if (game) {
    const max = game.max_players;
    roster.forEach((id, index) => {
      if (index >= max) reserve.add(id);
    });
  }
  return { pass, reserve };
}

function activeOf(roster, reserve) {
  return roster.filter((id) => !reserve.has(id));
}

/** Абонемент вперёд. Резерв дня сюда не передаём — он всегда на замене. */
function orderForTeams(roster, pass) {
  const inRoster = new Set(roster);
  const holders = shuffle(roster.filter((id) => pass.has(id)));
  const others = shuffle(roster.filter((id) => !pass.has(id)));
  return [...holders, ...others].filter((id) => inRoster.has(id));
}

function benchRank(id, pass, reserve) {
  if (pass.has(id)) return 2;
  if (reserve.has(id)) return 0;
  return 1;
}

/** Абонемент не оставляем на замене, если есть кого поставить вместо него. Резерв дня в команду не ставим. */
function ensurePassOffBench(layout, pass, reserve) {
  const teams = layout.teams.map((team) => team.slice());
  const bench = layout.bench.slice();

  for (let i = 0; i < bench.length; i += 1) {
    const id = bench[i];
    if (!pass.has(id) || reserve.has(id)) continue;
    let swap = null;
    for (const team of teams) {
      for (let j = 0; j < team.length; j += 1) {
        const other = team[j];
        if (pass.has(other) || reserve.has(other)) continue;
        const score = 1;
        if (!swap || score > swap.score) swap = { team, j, score };
      }
    }
    if (!swap) continue;
    bench[i] = swap.team[swap.j];
    swap.team[swap.j] = id;
  }

  bench.sort((a, b) => benchRank(a, pass, reserve) - benchRank(b, pass, reserve));
  return { teams, bench };
}

/** Команды только из активного состава; все сверх max — на замене. */
function finishLayout(layout, roster, pass, reserve) {
  const active = new Set(activeOf(roster, reserve));
  const teams = layout.teams
    .map((team) => team.filter((id) => active.has(id)))
    .filter((team) => team.length);
  const inTeams = new Set(teams.flat());
  const bench = roster.filter((id) => !inTeams.has(id));
  bench.sort((a, b) => benchRank(a, pass, reserve) - benchRank(b, pass, reserve));
  return ensurePassOffBench({ teams, bench }, pass, reserve);
}

function generate(gameId, roster) {
  const { pass, reserve } = tiersFor(gameId, roster);
  const active = activeOf(roster, reserve);
  const ordered = orderForTeams(playersFor(active, 3), pass);
  const three = finishLayout(cut(ordered, 3), roster, pass, reserve);
  const fivePool = playersFor(active, 5);
  const five = finishLayout(cut(orderForTeams(fivePool, pass), 5), roster, pass, reserve);
  return { 3: three, 5: five };
}

function sameSet(layout, roster) {
  const flat = members(layout);
  if (flat.length !== roster.length) return false;
  const want = new Set(roster);
  return new Set(flat).size === flat.length && flat.every((id) => want.has(id));
}

function fits(layout, roster, size, reserve) {
  if (!sameSet(layout, roster)) return false;
  const active = activeOf(roster, reserve);
  if (layout.teams.length !== teamCount(active.length, size)) return false;
  if (!layout.teams.every((team) => team.length && team.length <= size)) return false;
  if (layout.teams.some((team) => team.some((id) => reserve.has(id)))) return false;
  if ([...reserve].some((id) => !layout.bench.includes(id))) return false;
  return true;
}

function closeness(id, team, mates) {
  const near = mates ? mates.get(id) : null;
  return near ? team.filter((other) => near.has(other)).length : 0;
}

function reconcile(layout, roster, size, mates, pass, reserve) {
  const active = activeOf(roster, reserve);
  const want = new Set(active);
  const seen = new Set();
  const keep = (id) => want.has(id) && !seen.has(id) && seen.add(id);
  const pool = [];
  let teams = layout.teams.map((team) => {
    const kept = team.filter(keep);
    pool.push(...kept.splice(size));
    return kept;
  }).filter((team) => team.length);
  const fromBench = layout.bench.filter(keep);
  const bench = [];
  const fresh = active.filter((id) => !seen.has(id));
  pool.push(...orderForTeams([...fromBench, ...fresh], pass));

  const count = teamCount(active.length, size);
  while (teams.length > count) {
    const smallest = teams.reduce((best, team) => (team.length < best.length ? team : best));
    teams = teams.filter((team) => team !== smallest);
    pool.push(...smallest);
  }
  while (teams.length < count) teams.push([]);

  const open = () => teams.filter((team) => team.length < size);
  for (const id of pool) {
    const room = open();
    if (!room.length) {
      bench.push(id);
      continue;
    }
    room.reduce((best, team) => {
      const diff = closeness(id, team, mates) - closeness(id, best, mates);
      return diff > 0 || (diff === 0 && team.length < best.length) ? team : best;
    }).push(id);
  }

  for (const team of open()) {
    while (team.length < size && bench.length) {
      const pick = bench.reduce((best, id) => {
        const rank = benchRank(id, pass, reserve) - benchRank(best, pass, reserve);
        if (rank !== 0) return rank > 0 ? id : best;
        return closeness(id, team, mates) > closeness(best, team, mates) ? id : best;
      });
      bench.splice(bench.indexOf(pick), 1);
      team.push(pick);
    }
  }

  if (evenSplit(active.length, size) && teams.length > 1) {
    for (;;) {
      const big = teams.reduce((best, team) => (team.length > best.length ? team : best));
      const small = teams.reduce((best, team) => (team.length < best.length ? team : best));
      if (big.length - small.length <= 1) break;
      const donorAt = big.reduce((best, id, index) => {
        const score = benchRank(id, pass, reserve);
        if (!best || score < best.score) return { index, score };
        return best;
      }, null);
      small.push(big.splice(donorAt.index, 1)[0]);
    }
  }
  return finishLayout({ teams, bench }, roster, pass, reserve);
}

function matesOf(layout) {
  const mates = new Map();
  for (const group of [...layout.teams, layout.bench]) {
    const set = new Set(group);
    for (const id of group) mates.set(id, set);
  }
  return mates;
}

const readTeams = db.prepare("SELECT size, data FROM teams WHERE game_id = ?");
const writeTeams = db.prepare(`
  INSERT INTO teams (game_id, size, data) VALUES (?, ?, ?)
  ON CONFLICT (game_id, size) DO UPDATE SET data = excluded.data
`);

function save(gameId, size, layout) {
  writeTeams.run(gameId, size, JSON.stringify(layout));
}

function ids(list) {
  return Array.isArray(list) ? list.filter(Number.isInteger) : [];
}

function parse(text) {
  try {
    const data = JSON.parse(text);
    if (Array.isArray(data)) return { teams: data.map(ids), bench: [] };
    if (data && Array.isArray(data.teams)) return { teams: data.teams.map(ids), bench: ids(data.bench) };
  } catch {}
  return { teams: [], bench: [] };
}

function stored(gameId) {
  const result = {};
  for (const row of readTeams.all(gameId)) result[row.size] = parse(row.data);
  return result;
}

export function rosterOf(gameId) {
  const game = db.prepare("SELECT date FROM games WHERE id = ?").get(gameId);
  if (!game) return null;
  const raw = db.prepare("SELECT player_id FROM marks WHERE game_id = ? ORDER BY rowid").all(gameId)
    .map((mark) => mark.player_id);
  const month = currentMonth();
  if (!inPassMonth(game.date, month)) return raw;
  const weekday = weekdayOf(game.date);
  const pass = passSetFor(game.date);
  return raw
    .map((id, index) => ({ id, index }))
    .sort((a, b) => {
      const aPass = pass.has(a.id) ? 0 : 1;
      const bPass = pass.has(b.id) ? 0 : 1;
      if (aPass !== bPass) return aPass - bPass;
      return a.index - b.index;
    })
    .map((item) => item.id);
}

export function teamsFor(gameId, roster) {
  const current = stored(gameId);
  const { pass, reserve } = tiersFor(gameId, roster);
  if (!current[3] && !current[5]) {
    const fresh = generate(gameId, roster);
    for (const size of TEAM_SIZES) save(gameId, size, fresh[size]);
    return fresh;
  }
  const result = {};
  for (const size of TEAM_SIZES) {
    const layout = current[size] || { teams: [], bench: [] };
    const players = playersFor(roster, size);
    if (fits(layout, players, size, reserve)) {
      result[size] = finishLayout(layout, roster, pass, reserve);
      if (JSON.stringify(result[size]) !== JSON.stringify(layout)) save(gameId, size, result[size]);
      continue;
    }
    const mates = size === 5 && result[3] ? matesOf(result[3]) : null;
    result[size] = reconcile(layout, players, size, mates, pass, reserve);
    save(gameId, size, result[size]);
  }
  return result;
}

export function shuffleTeams(gameId, roster) {
  const fresh = generate(gameId, roster);
  for (const size of TEAM_SIZES) save(gameId, size, fresh[size]);
}

export const DEFAULT_SLOT_MINUTES = 8;
export const SLOT_MINUTES_MIN = 4;
export const SLOT_MINUTES_MAX = 30;
export const BREAK_MINUTES = 2;
export const BREAK_MINUTES_MIN = 0;
export const BREAK_MINUTES_MAX = 15;
export const DEFAULT_COURTS = 2;
const MAX_MATCHES = 36;

export function clampSlotMinutes(minutes) {
  const value = Number(minutes);
  if (!Number.isInteger(value)) return DEFAULT_SLOT_MINUTES;
  return Math.min(SLOT_MINUTES_MAX, Math.max(SLOT_MINUTES_MIN, value));
}

export function clampBreakMinutes(minutes) {
  const value = Number(minutes);
  if (!Number.isInteger(value)) return BREAK_MINUTES;
  return Math.min(BREAK_MINUTES_MAX, Math.max(BREAK_MINUTES_MIN, value));
}

export function clampCourts(value) {
  return Number(value) === 1 ? 1 : DEFAULT_COURTS;
}

/** 5 на 5 занимает всё поле; параллельные кольца только у троек. */
export function queueCourts(teamSize, courts = DEFAULT_COURTS) {
  return Number(teamSize) === 5 ? 1 : clampCourts(courts);
}

function clockSpan(start, end) {
  const read = (value) => {
    const match = String(value || "").match(/^(\d{2}):(\d{2})$/);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  };
  const from = read(start);
  const to = read(end);
  if (from == null || to == null) return 0;
  let diff = to - from;
  if (diff <= 0) diff += 24 * 60;
  return diff;
}

export function sessionSlots(start, end, minutes, teamCount, breakMinutes = BREAK_MINUTES) {
  if (teamCount < 2) return 0;
  const pairs = (teamCount * (teamCount - 1)) / 2;
  if (!end) return pairs;
  const span = clockSpan(start, end);
  if (!span) return pairs;
  // Последняя игра должна закончиться до конца тренировки, перерыв после неё не нужен.
  const pause = clampBreakMinutes(breakMinutes);
  const pitch = clampSlotMinutes(minutes) + pause;
  return Math.max(1, Math.min(MAX_MATCHES, Math.floor((span + pause) / pitch)));
}

function before(left, right) {
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i];
  }
  return false;
}

/** Пары команд: сначала те, кто ещё меньше играл друг с другом. */
export function matchSlots(teamCount, slots) {
  const count = Math.floor(Number(teamCount));
  const total = Math.floor(Number(slots));
  if (count < 2 || total < 1) return [];
  const pairs = [];
  for (let a = 0; a < count; a += 1) {
    for (let b = a + 1; b < count; b += 1) pairs.push([a, b]);
  }
  const played = new Map(pairs.map(([a, b]) => [`${a}:${b}`, 0]));
  const games = Array(count).fill(0);
  const order = [];
  let prev = null;
  for (let slot = 0; slot < total; slot += 1) {
    let best = null;
    for (const [a, b] of pairs) {
      const repeats = played.get(`${a}:${b}`);
      const same = prev && prev[0] === a && prev[1] === b ? 1 : 0;
      const load = games[a] + games[b];
      const back = prev && (prev[0] === a || prev[1] === a || prev[0] === b || prev[1] === b) ? 1 : 0;
      const score = [repeats, same, load, back, a, b];
      if (!best || before(score, best.score)) best = { pair: [a, b], score };
    }
    const [a, b] = best.pair;
    played.set(`${a}:${b}`, played.get(`${a}:${b}`) + 1);
    games[a] += 1;
    games[b] += 1;
    prev = best.pair;
    order.push([a, b]);
  }
  return order;
}

/** Волны игр: на двух кольцах в одну волну встают две пары, если команд хватает. */
export function matchWaves(teamCount, waves, courts = DEFAULT_COURTS) {
  const parallel = clampCourts(courts);
  if (parallel === 1) return matchSlots(teamCount, waves).map((pair) => [pair]);
  const count = Math.floor(Number(teamCount));
  const total = Math.floor(Number(waves));
  if (count < 2 || total < 1) return [];
  const pairs = [];
  for (let a = 0; a < count; a += 1) {
    for (let b = a + 1; b < count; b += 1) pairs.push([a, b]);
  }
  const played = new Map(pairs.map(([a, b]) => [`${a}:${b}`, 0]));
  const games = Array(count).fill(0);
  const last = Array(count).fill(-1);
  const capacity = Math.min(parallel, Math.floor(count / 2));
  const order = [];
  let prev = [];
  for (let slot = 0; slot < total; slot += 1) {
    const playing = [...Array(count).keys()].sort((a, b) => {
      if (games[a] !== games[b]) return games[a] - games[b];
      if (last[a] !== last[b]) return last[a] - last[b];
      return slot % 2 === 0 ? a - b : b - a;
    }).slice(0, capacity * 2);
    const allowed = new Set(playing);
    const used = new Set();
    const wave = [];
    const prevKey = new Set(prev.map(([a, b]) => `${a}:${b}`));
    for (let n = 0; n < capacity; n += 1) {
      let best = null;
      for (const [a, b] of pairs) {
        if (!allowed.has(a) || !allowed.has(b) || used.has(a) || used.has(b)) continue;
        const repeats = played.get(`${a}:${b}`);
        const same = prevKey.has(`${a}:${b}`) ? 1 : 0;
        const score = [repeats, same, a, b];
        if (!best || before(score, best.score)) best = { pair: [a, b], score };
      }
      if (!best) break;
      wave.push(best.pair);
      used.add(best.pair[0]);
      used.add(best.pair[1]);
    }
    for (const [a, b] of wave) {
      played.set(`${a}:${b}`, played.get(`${a}:${b}`) + 1);
      games[a] += 1;
      games[b] += 1;
      last[a] = slot;
      last[b] = slot;
    }
    prev = wave;
    order.push(wave);
  }
  return order;
}

export function setTeams(gameId, roster, size, layout) {
  const { pass, reserve } = tiersFor(gameId, roster);
  const players = playersFor(roster, size);
  if (!players.length) return [400, `Команды по ${size} собираются от ${MIN_PLAYERS[size]} участников`];
  if (!sameSet(layout, players)) return [409, "Состав уже поменялся, команды обновлены"];
  const active = activeOf(players, reserve);
  if (!fits(layout, players, size, reserve)) {
    return [400, `Команд должно быть ${teamCount(active.length, size)}, в каждой не больше ${size} чел. Резерв дня — на замене.`];
  }
  save(gameId, size, finishLayout(layout, roster, pass, reserve));
  return [200, null];
}
