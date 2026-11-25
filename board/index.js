import { db } from "../db/index.js";
import { BREAK_MINUTES, DEFAULT_SLOT_MINUTES, teamsFor } from "../teams/index.js";
import { activePassDays, currentMonth, inPassMonth, todayIso, weekdayOf } from "../weekdays/index.js";

function sortMarks(playerIds, weekday, passByPlayer) {
  return playerIds
    .map((id, index) => ({ id, index }))
    .sort((a, b) => {
      const aPass = passByPlayer.get(a.id)?.has(weekday) ? 0 : 1;
      const bPass = passByPlayer.get(b.id)?.has(weekday) ? 0 : 1;
      if (aPass !== bPass) return aPass - bPass;
      return a.index - b.index;
    })
    .map((item) => item.id);
}

export function board({ colors = false } = {}) {
  const month = currentMonth();
  const today = todayIso();
  const players = db.prepare(
    "SELECT id, name, row_color, pass_days, pass_month FROM players ORDER BY sort_order, id"
  ).all();
  const venues = db.prepare("SELECT id, name, map_url FROM venues ORDER BY sort_order, id").all();
  const games = db.prepare(`
    SELECT g.id, g.date, g.start_time, g.end_time, g.place, g.max_players, g.min_players, g.price, g.comment, g.venue_id, g.slot_minutes, g.break_minutes, g.courts,
           v.name AS venue_name, v.map_url
    FROM games g
    LEFT JOIN venues v ON v.id = g.venue_id
    WHERE g.date >= ?
    ORDER BY g.date, g.start_time, g.id
  `).all(today);
  const marks = db.prepare(`
    SELECT m.player_id, m.game_id
    FROM marks m
    JOIN games g ON g.id = m.game_id
    WHERE g.date >= ?
    ORDER BY m.rowid
  `).all(today);
  const byGame = new Map();
  for (const mark of marks) {
    const list = byGame.get(mark.game_id) || [];
    list.push(mark.player_id);
    byGame.set(mark.game_id, list);
  }

  const passByPlayer = new Map();
  for (const player of players) {
    const days = activePassDays(player.pass_days, player.pass_month, month);
    if (days.length) passByPlayer.set(player.id, new Set(days));
  }

  return {
    players: players.map((player) => {
      const item = { id: player.id, name: player.name };
      if (colors && player.row_color) item.color = player.row_color;
      const passes = activePassDays(player.pass_days, player.pass_month, month);
      if (passes.length) item.passes = passes;
      return item;
    }),
    venues: venues.map((venue) => ({
      id: venue.id,
      name: venue.name,
      mapUrl: venue.map_url,
    })),
    games: games.map((game) => {
      const weekday = weekdayOf(game.date);
      const raw = byGame.get(game.id) || [];
      const playerIds = inPassMonth(game.date, month)
        ? sortMarks(raw, weekday, passByPlayer)
        : raw;
      const reserve = Math.max(0, playerIds.length - game.max_players);
      const count = playerIds.length - reserve;
      return {
        id: game.id,
        date: game.date,
        weekday,
        start: game.start_time,
        end: game.end_time,
        venueId: game.venue_id,
        place: game.venue_name || game.place,
        mapUrl: game.map_url,
        max: game.max_players,
        min: game.min_players,
        price: game.price,
        comment: game.comment,
        slotMinutes: game.slot_minutes || DEFAULT_SLOT_MINUTES,
        breakMinutes: game.break_minutes == null ? BREAK_MINUTES : game.break_minutes,
        courts: game.courts === 1 ? 1 : 2,
        count,
        reserve,
        full: playerIds.length >= game.max_players,
        marks: playerIds,
        teams: teamsFor(game.id, playerIds),
      };
    }),
  };
}
