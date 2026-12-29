/**
 * Pure functions (no I/O) — unit-testable. Functional core of /retro, the
 * year in review (Spotify Wrapped style): one message per person plus one for
 * the whole group.
 */

// ---------------------------------------------------------------------------
// Check-in time
//
// The time of a workout is the time of its /pontuar (the check-in), not of the
// workout itself. /retroativo stores only the date, which reads back from the
// sheet as exactly 00:00:00. That is a marker for "no time", NEVER a midnight
// workout: those workouts count wherever the date is enough (days, streak,
// month, weekday, rival) and are left out of every time-of-day stat.
// ---------------------------------------------------------------------------

function hasCheckInTime(date) {
  return !(date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0);
}

// Hour at which the "check-in day" starts: a check-in before 5h belongs to the
// night before (00:30 is later than 23:00, not earlier than 05:00).
const RETRO_DAY_START_HOUR = 5;

// Minutes since RETRO_DAY_START_HOUR-shifted midnight, so night check-ins sort
// after the evening ones: 05:00 → 300, 23:00 → 1380, 00:30 → 1470. Null when
// the workout has no time.
function checkInMinutes(date) {
  if (!hasCheckInTime(date)) return null;
  const minutes = date.getHours() * 60 + date.getMinutes();
  return minutes < RETRO_DAY_START_HOUR * 60 ? minutes + 24 * 60 : minutes;
}

// Check-in time bands. `from` is the band's first hour; a band runs until the
// next one starts. The last one wraps past midnight (21h–4h59).
const RETRO_TIME_TRIBES = [
  { id: "amanhecer", from: 5,  emoji: "🌅", name: "Tribo do Amanhecer",      vibe: "acorda antes do sol" },
  { id: "manha",     from: 9,  emoji: "☀️", name: "Tribo da Manhã",          vibe: "começa o dia no pique" },
  { id: "almoco",    from: 12, emoji: "🍽️", name: "Tribo do Almoço",         vibe: "transforma o intervalo em treino" },
  { id: "tarde",     from: 15, emoji: "🌤️", name: "Tribo da Tarde",          vibe: "treina enquanto o mundo cochila" },
  { id: "noite",     from: 18, emoji: "🌆", name: "Tribo do Pós-Expediente", vibe: "fecha o expediente e abre o treino" },
  { id: "coruja",    from: 21, emoji: "🦉", name: "Tribo das Corujas",       vibe: "a noite é uma criança" },
];

// Tribes for whoever has too few check-ins with a time: picked by weekday.
const RETRO_WEEKDAY_TRIBES = {
  weekend:  { id: "fimdesemana", emoji: "🏖️", name: "Tribo do Fim de Semana", vibe: "sábado e domingo são sagrados" },
  weekdays: { id: "diasuteis",   emoji: "💼", name: "Tribo dos Dias Úteis",   vibe: "treino é compromisso de agenda" },
};

const RETRO_MIN_TIMED_FOR_TRIBE = 15;
// Share of workouts on Saturday/Sunday that makes a weekend person.
const RETRO_WEEKEND_SHARE = 0.4;
// Workout partner: both checked in on the same day within this many minutes.
const RETRO_PARTNER_WINDOW_MIN = 60;
const RETRO_PARTNER_MIN_DAYS = 3;
// Rival: "close" in a monthly ranking = at most this many positions apart.
const RETRO_RIVAL_MAX_GAP = 1;
// Group awards for check-ins before 7h / from 21h need at least this many.
const RETRO_MIN_AWARD_CHECKINS = 5;
const RETRO_EARLY_BEFORE_MIN = 7 * 60;
const RETRO_LATE_FROM_MIN = 21 * 60;

function timeTribeFor(minutes) {
  const hour = Math.floor(minutes / 60) % 24;
  // Before the day starts it is still the previous night: last band.
  let tribe = RETRO_TIME_TRIBES[RETRO_TIME_TRIBES.length - 1];
  if (hour < RETRO_DAY_START_HOUR) return tribe;
  RETRO_TIME_TRIBES.forEach(t => {
    if (hour >= t.from) tribe = t;
  });
  return tribe;
}

// ---------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------

function retroDayKey(d) {
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

// Key of the week (starting on Monday) the date falls in.
function retroWeekKey(d) {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return retroDayKey(monday);
}

// Number of weeks (Monday-based) that have at least one day in [start, end].
function countWeeks(start, end) {
  const weeks = {};
  for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    weeks[retroWeekKey(d)] = true;
  }
  return Object.keys(weeks).length;
}

// Index of the largest value; ties go to the first one.
function argMax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[best]) best = i;
  }
  return best;
}

function median(sortedValues) {
  const n = sortedValues.length;
  if (n === 0) return null;
  return n % 2 ? sortedValues[(n - 1) / 2] : (sortedValues[n / 2 - 1] + sortedValues[n / 2]) / 2;
}

function pairKey(a, b) {
  return a < b ? a + "|" + b : b + "|" + a;
}

// Dense positions (1, 1, 2 — not 1, 1, 3) so people right after a tie still
// count as one position away.
function densePositions(ranking) {
  const sorted = ranking.slice().sort((a, b) => a.rank - b.rank);
  const positions = {};
  let position = 0;
  let lastRank = null;
  sorted.forEach(r => {
    if (r.rank !== lastRank) position++;
    lastRank = r.rank;
    positions[r.uuid] = position;
  });
  return positions;
}

// ---------------------------------------------------------------------------
// computeRetro
//
// workouts: [{ uuid, name, date }] of any year (readWorkouts).
// opts:
//   year, until (last instant considered: Dec 31 or "now" for a preview),
//   names: { uuid: display name },
//   monthlyRankings: [{ month, ranking }] for the finished months, each ranking
//     as generateRankingForPeriod returns it (with uuid and rank),
//   annualRanking: generateRankingForPeriod for the year,
//   goals: { uuid: annual goal }, defaultGoal.
// Returns { year, people: { uuid: person }, group }.
// ---------------------------------------------------------------------------

function computeRetro(workouts, opts) {
  const year = opts.year;
  const until = opts.until;
  const yearStart = new Date(year, 0, 1);
  const lastMonth = until.getMonth();

  // One entry per person per day. Legacy duplicates keep the earliest timed one.
  const daysByPerson = {}; // uuid -> { dayKey -> { date, minutes } }
  const fallbackNames = {};
  workouts.forEach(t => {
    if (!t.uuid || t.date < yearStart || t.date > until) return;
    const days = daysByPerson[t.uuid] = daysByPerson[t.uuid] || {};
    const key = retroDayKey(t.date);
    const minutes = checkInMinutes(t.date);
    const current = days[key];
    if (!current || (minutes !== null && (current.minutes === null || minutes < current.minutes))) {
      days[key] = {
        date: new Date(t.date.getFullYear(), t.date.getMonth(), t.date.getDate()),
        minutes: minutes,
      };
    }
    if (t.name && !fallbackNames[t.uuid]) fallbackNames[t.uuid] = t.name;
  });

  const nameOf = uuid => opts.names[uuid] || fallbackNames[uuid] || uuid;
  const totalWeeks = countWeeks(yearStart, until);

  const annualByUuid = {};
  opts.annualRanking.forEach(r => { annualByUuid[r.uuid] = r; });

  const people = {};
  Object.keys(daysByPerson).forEach(uuid => {
    const days = Object.values(daysByPerson[uuid]).sort((a, b) => a.date - b.date);
    people[uuid] = computePersonRetro(uuid, nameOf(uuid), days, {
      totalWeeks: totalWeeks,
      lastMonth: lastMonth,
      annual: annualByUuid[uuid] || null,
      rankedCount: opts.annualRanking.length,
      goal: opts.goals[uuid] || opts.defaultGoal,
    });
  });

  const partners = computePartners(daysByPerson);
  const duels = computeDuels(opts.monthlyRankings);

  Object.keys(people).forEach(uuid => {
    const p = people[uuid];
    p.partner = pickPartner(uuid, partners, nameOf);
    p.rival = pickRival(uuid, people, duels, annualByUuid, nameOf);
  });

  return {
    year: year,
    people: people,
    group: computeGroupRetro(people, daysByPerson, opts, partners, duels, nameOf),
  };
}

function computePersonRetro(uuid, name, days, ctx) {
  const monthDays = new Array(12).fill(0);
  const weekdayDays = new Array(7).fill(0);
  const weeks = {};
  days.forEach(d => {
    monthDays[d.date.getMonth()]++;
    weekdayDays[d.date.getDay()]++;
    weeks[retroWeekKey(d.date)] = true;
  });

  // Longest run of consecutive days, with its first and last day.
  let streak = { days: 0, start: null, end: null };
  let runStart = null;
  let prev = null;
  days.forEach(d => {
    if (!prev || daysBetween(prev, d.date) !== 1) runStart = d.date;
    const length = daysBetween(runStart, d.date) + 1;
    if (length > streak.days) streak = { days: length, start: runStart, end: d.date };
    prev = d.date;
  });

  const firstMonth = days[0].date.getMonth();
  const bestiary = [];
  for (let m = firstMonth; m <= ctx.lastMonth; m++) {
    bestiary.push({ month: m, days: monthDays[m], animal: classifyAnimal(monthDays[m]).current });
  }
  const topMonth = argMax(monthDays);

  const timed = days.filter(d => d.minutes !== null);
  const minutes = timed.map(d => d.minutes).sort((a, b) => a - b);
  const byTime = timed.length >= RETRO_MIN_TIMED_FOR_TRIBE;
  let tribe;
  if (byTime) {
    const counts = RETRO_TIME_TRIBES.map(() => 0);
    minutes.forEach(m => { counts[RETRO_TIME_TRIBES.indexOf(timeTribeFor(m))]++; });
    tribe = RETRO_TIME_TRIBES[argMax(counts)];
  } else {
    const weekendShare = (weekdayDays[0] + weekdayDays[6]) / days.length;
    tribe = weekendShare >= RETRO_WEEKEND_SHARE ? RETRO_WEEKDAY_TRIBES.weekend : RETRO_WEEKDAY_TRIBES.weekdays;
  }
  const earliest = timed.reduce((best, d) => (!best || d.minutes < best.minutes ? d : best), null);
  const latest = timed.reduce((best, d) => (!best || d.minutes > best.minutes ? d : best), null);

  const annual = ctx.annual;
  return {
    uuid: uuid,
    name: name,
    days: days.length,
    firstDay: days[0].date,
    activeWeeks: Object.keys(weeks).length,
    totalWeeks: ctx.totalWeeks,
    annualRank: annual ? annual.rank : null,
    rankedCount: ctx.rankedCount,
    topPct: annual ? Math.max(1, Math.ceil((annual.rank / ctx.rankedCount) * 100)) : null,
    bestMonth: { month: topMonth, days: monthDays[topMonth] },
    favoriteWeekday: favoriteWeekday(weekdayDays),
    weekendShare: (weekdayDays[0] + weekdayDays[6]) / days.length,
    streak: streak,
    bestiary: bestiary,
    topAnimal: { month: topMonth, days: monthDays[topMonth], animal: classifyAnimal(monthDays[topMonth]).current },
    monthDays: monthDays,
    timed: timed.length,
    tribe: Object.assign({ byTime: byTime }, tribe),
    typicalMinutes: byTime ? median(minutes) : null,
    earliest: earliest ? { minutes: earliest.minutes, date: earliest.date } : null,
    latest: latest ? { minutes: latest.minutes, date: latest.date } : null,
    earlyCheckIns: minutes.filter(m => m < RETRO_EARLY_BEFORE_MIN).length,
    lateCheckIns: minutes.filter(m => m >= RETRO_LATE_FROM_MIN).length,
    goal: {
      value: ctx.goal,
      reachedOn: days.length >= ctx.goal ? days[ctx.goal - 1].date : null,
    },
  };
}

// weekdayDays is indexed like Date#getDay (0 = Sunday). Ties go to the
// earliest day of the week as people count it, Monday first.
function favoriteWeekday(weekdayDays) {
  const mondayFirst = weekdayDays.slice(1).concat(weekdayDays.slice(0, 1));
  const index = argMax(mondayFirst);
  return { weekday: (index + 1) % 7, days: mondayFirst[index] };
}

// Days on which two people checked in within RETRO_PARTNER_WINDOW_MIN of each
// other. Only check-ins with a time count. Returns { "a|b": days }.
function computePartners(daysByPerson) {
  const byDay = {}; // dayKey -> [{ uuid, minutes }]
  Object.keys(daysByPerson).forEach(uuid => {
    Object.keys(daysByPerson[uuid]).forEach(key => {
      const minutes = daysByPerson[uuid][key].minutes;
      if (minutes === null) return;
      (byDay[key] = byDay[key] || []).push({ uuid: uuid, minutes: minutes });
    });
  });

  const together = {};
  Object.values(byDay).forEach(list => {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (Math.abs(list[i].minutes - list[j].minutes) > RETRO_PARTNER_WINDOW_MIN) continue;
        const key = pairKey(list[i].uuid, list[j].uuid);
        together[key] = (together[key] || 0) + 1;
      }
    }
  });
  return together;
}

function pickPartner(uuid, partners, nameOf) {
  let best = null;
  Object.keys(partners).forEach(key => {
    const pair = key.split("|");
    if (pair[0] !== uuid && pair[1] !== uuid) return;
    const other = pair[0] === uuid ? pair[1] : pair[0];
    const days = partners[key];
    if (days < RETRO_PARTNER_MIN_DAYS) return;
    if (!best || days > best.days || (days === best.days && nameOf(other).localeCompare(best.name) < 0)) {
      best = { uuid: other, name: nameOf(other), days: days };
    }
  });
  return best;
}

// Month-by-month duels between every two people who were both in a monthly
// ranking. For the pair "a|b": months both ranked, months at most
// RETRO_RIVAL_MAX_GAP positions apart, the sum of the gaps, and how many
// months a finished ahead of b (aAhead), behind it (bAhead) or tied.
function computeDuels(monthlyRankings) {
  const duels = {};
  monthlyRankings.forEach(m => {
    const positions = densePositions(m.ranking);
    const uuids = Object.keys(positions).sort();
    for (let i = 0; i < uuids.length; i++) {
      for (let j = i + 1; j < uuids.length; j++) {
        const a = uuids[i];
        const b = uuids[j];
        const gap = Math.abs(positions[a] - positions[b]);
        const duel = duels[a + "|" + b] = duels[a + "|" + b] ||
          { common: 0, close: 0, gapSum: 0, aAhead: 0, bAhead: 0, tied: 0 };
        duel.common++;
        duel.gapSum += gap;
        if (gap <= RETRO_RIVAL_MAX_GAP) duel.close++;
        if (positions[a] < positions[b]) duel.aAhead++;
        else if (positions[b] < positions[a]) duel.bAhead++;
        else duel.tied++;
      }
    }
  });
  return duels;
}

// Everybody gets a rival (as long as someone else trained that year): the one
// close in the most monthly rankings (tie: smaller average gap, then closer in
// the annual ranking). With dense positions anyone ranked next to somebody has
// someone close, so "nobody close" only happens to whoever shared no finished
// month's ranking with anyone: then it's the closest in the annual ranking.
function pickRival(uuid, people, duels, annualByUuid, nameOf) {
  const me = annualByUuid[uuid];
  const candidates = Object.keys(people).filter(other => other !== uuid).map(other => {
    const duel = duels[pairKey(uuid, other)];
    const mineIsA = uuid < other;
    const them = annualByUuid[other];
    return {
      uuid: other,
      name: nameOf(other),
      close: duel ? duel.close : 0,
      common: duel ? duel.common : 0,
      averageGap: duel ? duel.gapSum / duel.common : Infinity,
      ahead: duel ? (mineIsA ? duel.aAhead : duel.bAhead) : 0,
      behind: duel ? (mineIsA ? duel.bAhead : duel.aAhead) : 0,
      tied: duel ? duel.tied : 0,
      annualGap: me && them ? Math.abs(me.rank - them.rank) : Infinity,
      myAnnualRank: me ? me.rank : null,
      theirAnnualRank: them ? them.rank : null,
    };
  });
  if (candidates.length === 0) return null;

  candidates.sort((x, y) =>
    (y.close - x.close) ||
    (x.averageGap - y.averageGap) ||
    (x.annualGap - y.annualGap) ||
    x.name.localeCompare(y.name)
  );
  const rival = candidates[0];
  rival.kind = rival.close > 0 ? "close" : "annual";
  return rival;
}

function computeGroupRetro(people, daysByPerson, opts, partners, duels, nameOf) {
  const list = Object.values(people);
  const monthDays = new Array(12).fill(0);
  const weekdayDays = new Array(7).fill(0);
  const peopleByDay = {}; // dayKey -> { date, count }
  Object.keys(daysByPerson).forEach(uuid => {
    Object.keys(daysByPerson[uuid]).forEach(key => {
      const date = daysByPerson[uuid][key].date;
      monthDays[date.getMonth()]++;
      weekdayDays[date.getDay()]++;
      const day = peopleByDay[key] = peopleByDay[key] || { date: date, count: 0 };
      day.count++;
    });
  });

  let busiestDay = null;
  Object.keys(peopleByDay).sort().forEach(key => {
    if (!busiestDay || peopleByDay[key].count > busiestDay.count) busiestDay = peopleByDay[key];
  });

  const tribeCounts = {};
  list.forEach(p => {
    const entry = tribeCounts[p.tribe.id] = tribeCounts[p.tribe.id] || { tribe: p.tribe, count: 0 };
    entry.count++;
  });

  const bestMonth = argMax(monthDays);

  // Everyone under the highest animal they reached in a month (on a tie, the
  // first month, like the personal retro), tier by tier from the top.
  const tiers = {};
  list.forEach(p => {
    const top = p.topAnimal;
    const index = ANIMALS.indexOf(top.animal);
    const tier = tiers[index] = tiers[index] || { animal: top.animal, people: [] };
    tier.people.push({
      name: p.name,
      days: top.days,
      month: top.month,
      months: p.bestiary.filter(b => b.animal === top.animal).length,
    });
  });
  const bestiary = Object.keys(tiers).map(Number).sort((a, b) => b - a).map(index => {
    tiers[index].people.sort((a, b) => b.days - a.days || a.month - b.month || a.name.localeCompare(b.name));
    return tiers[index];
  });

  return {
    athletes: list.length,
    workouts: list.reduce((sum, p) => sum + p.days, 0),
    busiestDay: busiestDay,
    bestMonth: { month: bestMonth, days: monthDays[bestMonth] },
    favoriteWeekday: favoriteWeekday(weekdayDays),
    tribes: Object.values(tribeCounts).sort((a, b) => b.count - a.count || a.tribe.name.localeCompare(b.tribe.name)),
    podium: opts.annualRanking.filter(r => r.rank <= 3).map(r => ({ name: nameOf(r.uuid), rank: r.rank, total: r.total })),
    bestiary: bestiary,
    awards: {
      streak: topPeople(list, p => p.streak.days, 2),
      weeks: topPeople(list, p => p.activeWeeks, 1),
      early: topPeople(list, p => p.earlyCheckIns, RETRO_MIN_AWARD_CHECKINS),
      late: topPeople(list, p => p.lateCheckIns, RETRO_MIN_AWARD_CHECKINS),
      duo: topPair(partners, days => days, RETRO_PARTNER_MIN_DAYS, nameOf),
      duel: topDuel(duels, nameOf),
    },
  };
}

// Everyone tied at the highest value, if it reaches `min`.
function topPeople(list, valueOf, min) {
  let best = 0;
  list.forEach(p => { best = Math.max(best, valueOf(p)); });
  if (best < min) return null;
  return {
    value: best,
    names: list.filter(p => valueOf(p) === best).map(p => p.name).sort((a, b) => a.localeCompare(b)),
  };
}

function topPair(pairs, valueOf, min, nameOf) {
  let best = null;
  Object.keys(pairs).forEach(key => {
    const value = valueOf(pairs[key]);
    if (value < min) return;
    const names = key.split("|").map(nameOf).sort((a, b) => a.localeCompare(b));
    if (!best || value > best.value || (value === best.value && names.join() < best.names.join())) {
      best = { value: value, names: names };
    }
  });
  return best;
}

// The pair glued together for the most months (tie: smaller average gap).
function topDuel(duels, nameOf) {
  let best = null;
  Object.keys(duels).forEach(key => {
    const duel = duels[key];
    if (duel.close === 0) return;
    const averageGap = duel.gapSum / duel.common;
    const names = key.split("|").map(nameOf).sort((a, b) => a.localeCompare(b));
    if (!best || duel.close > best.value ||
        (duel.close === best.value && averageGap < best.averageGap) ||
        (duel.close === best.value && averageGap === best.averageGap && names.join() < best.names.join())) {
      best = { value: duel.close, averageGap: averageGap, names: names };
    }
  });
  return best;
}

// ---------------------------------------------------------------------------
// Formatting (pt-BR, WhatsApp markdown). The answer goes to the group, so the
// tone is celebration: e.g. the goal shows only when it was reached.
// ---------------------------------------------------------------------------

const RETRO_WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const RETRO_MEDALS = { 1: "🥇 ", 2: "🥈 ", 3: "🥉 " };
// Everybody sees their annual position (it's public in /rankingano anyway);
// the "top X%" is added only up to here, where it still reads as a compliment.
const RETRO_SHOW_TOP_PCT = 50;

function retroPad(n) {
  return String(n).padStart(2, "0");
}

function retroDayMonth(d) {
  return retroPad(d.getDate()) + "/" + retroPad(d.getMonth() + 1);
}

function retroClock(minutes) {
  const m = Math.round(minutes) % (24 * 60);
  return retroPad(Math.floor(m / 60)) + ":" + retroPad(m % 60);
}

function retroInt(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function retroCount(n, singular, plural) {
  return retroInt(n) + " " + (n === 1 ? singular : plural);
}

// "A", "A e B", "A, B e C", "A, B, C e mais 2"
function retroNames(names, max) {
  max = max || 3;
  if (names.length > max) {
    const rest = names.length - max;
    return names.slice(0, max).join(", ") + " e mais " + rest;
  }
  if (names.length <= 1) return names.join("");
  return names.slice(0, -1).join(", ") + " e " + names[names.length - 1];
}

// Each section is its own WhatsApp message ("stories"): the bot sends them one
// by one, with "digitando…" in between (see MESSAGE_BREAK).
function formatRetroPerson(p, year, preview) {
  const slides = [];

  let intro = preview ? `🔒 _Prévia só pra admins: ${year} ainda não acabou._\n\n` : "";
  intro += `🎁 *Retro ${year} — ${p.name}*\n`;
  intro += `━━━━━━━━━━━━━━━\n\n`;
  intro += `🏋️ *Seu ano em números*\n`;
  intro += `• ${retroCount(p.days, "dia", "dias")} de treino\n`;
  intro += `• Treinou em ${p.activeWeeks} das ${p.totalWeeks} semanas\n`;
  if (p.annualRank !== null) {
    const pct = p.topPct <= RETRO_SHOW_TOP_PCT ? ` — top ${p.topPct}% do grupo` : "";
    intro += `• ${RETRO_MEDALS[p.annualRank] || ""}${p.annualRank}º lugar no ranking do ano${pct}\n`;
  }
  intro += `• Primeiro treino do ano: ${retroDayMonth(p.firstDay)}`;
  slides.push(intro);

  let calendar = `📅 *Calendário*\n`;
  calendar += `• Mês mais forte: ${getMonthNamePtBr(p.bestMonth.month)} (${retroCount(p.bestMonth.days, "treino", "treinos")})\n`;
  calendar += `• Dia favorito: ${RETRO_WEEKDAYS[p.favoriteWeekday.weekday]} (${retroCount(p.favoriteWeekday.days, "treino", "treinos")})`;
  if (p.streak.days >= 2) {
    calendar += `\n• 🔥 Maior sequência: ${p.streak.days} dias seguidos (${retroDayMonth(p.streak.start)} a ${retroDayMonth(p.streak.end)})`;
  }
  slides.push(calendar);

  const first = p.bestiary[0].month;
  const last = p.bestiary[p.bestiary.length - 1].month;
  const range = first === last
    ? `em ${getMonthNamePtBr(first).toLowerCase()}`
    : `de ${getMonthNamePtBr(first).toLowerCase()} a ${getMonthNamePtBr(last).toLowerCase()}`;
  const top = p.topAnimal;
  slides.push(
    `🐾 *Seu bestiário*\n` +
    `${p.bestiary.map(b => b.animal.emoji).join(" ")}\n` +
    `_(${range})_\n` +
    `Seu bicho mais alto: ${top.animal.emoji} *${top.animal.name}* em ${getMonthNamePtBr(top.month)} — ${top.animal.vibe}`
  );

  let tribe = `🕐 *Sua tribo: ${p.tribe.emoji} ${p.tribe.name}*\n`;
  tribe += `_${p.tribe.vibe}_`;
  if (p.tribe.byTime) {
    tribe += `\n• Você costuma bater o ponto por volta das ${Math.round(p.typicalMinutes / 60) % 24}h`;
    tribe += `\n• Check-in mais cedo: ${retroClock(p.earliest.minutes)} (${retroDayMonth(p.earliest.date)})`;
    if (p.latest.minutes !== p.earliest.minutes) {
      tribe += `\n• Check-in mais tarde: ${retroClock(p.latest.minutes)} (${retroDayMonth(p.latest.date)})`;
    }
    if (p.timed < p.days) {
      tribe += `\n_Horário do check-in em ${p.timed} dos ${p.days} treinos (os retroativos não têm horário)._`;
    }
  } else {
    tribe += `\n• ${Math.round(p.weekendShare * 100)}% dos seus treinos foram no fim de semana`;
    tribe += `\n_Poucos check-ins com horário, então a tribo saiu pelos dias da semana._`;
  }
  slides.push(tribe);

  if (p.partner) {
    slides.push(
      `🤝 *Parceiro de treino: ${p.partner.name}*\n` +
      `Vocês bateram o ponto com menos de 1h de diferença em ${p.partner.days} dias.`
    );
  }

  if (p.rival) {
    slides.push(formatRetroRival(p.rival, year));
  }

  if (p.goal.reachedOn) {
    slides.push(`🎯 *Meta de ${p.goal.value} treinos batida em ${retroDayMonth(p.goal.reachedOn)}!* 🏆`);
  }

  slides.push(
    `🙌 Valeu por fazer parte do No Peita em ${year}! Bora pra ${year + 1} 💪\n` +
    `👥 A retro do grupo: /retro grupo`
  );
  return joinMessages(slides);
}

function formatRetroRival(r, year) {
  let text = `⚔️ *Seu rival: ${r.name}*\n`;
  if (r.kind === "annual") {
    return text + `Quem ficou mais perto de você no ranking do ano: você em ${r.myAnnualRank}º, ${r.name} em ${r.theirAnnualRank}º.\n` +
      `Revanche em ${year + 1}? 🔥`;
  }
  text += `Vocês ficaram colados no ranking em ${retroCount(r.close, "mês", "meses")} (no máximo 1 posição de distância).\n`;
  const draws = r.tied ? ` e ${retroCount(r.tied, "empate", "empates")}` : "";
  text += `Placar mês a mês: você na frente ${r.ahead}x, ${r.name} ${r.behind}x${draws}.\n`;
  text += `Revanche em ${year + 1}? 🔥`;
  return text;
}

function formatRetroGroup(g, year, preview) {
  let intro = preview ? `🔒 _Prévia só pra admins: ${year} ainda não acabou._\n\n` : "";
  intro += `🎁 *Retro ${year} — No Peita*\n`;
  intro += `━━━━━━━━━━━━━━━\n\n`;

  if (g.athletes === 0) {
    return intro + `Nenhum treino registrado em ${year}.`;
  }

  const slides = [];
  intro += `🏋️ *O grupo em números*\n`;
  intro += `• ${retroCount(g.athletes, "atleta", "atletas")} e ${retroCount(g.workouts, "treino", "treinos")}\n`;
  intro += `• Dia mais movimentado: ${retroDayMonth(g.busiestDay.date)} (${retroCount(g.busiestDay.count, "pessoa treinou", "pessoas treinaram")})\n`;
  intro += `• Mês mais forte: ${getMonthNamePtBr(g.bestMonth.month)} (${retroCount(g.bestMonth.days, "treino", "treinos")})\n`;
  intro += `• Dia favorito do grupo: ${RETRO_WEEKDAYS[g.favoriteWeekday.weekday]}`;
  slides.push(intro);

  if (g.podium.length > 0) {
    slides.push(`🏆 *Pódio do ano*\n` + g.podium
      .map(r => `${RETRO_MEDALS[r.rank]}${r.name} — ${retroCount(r.total, "treino", "treinos")}`)
      .join("\n"));
  }

  slides.push(`🕐 *Tribos*\n` + g.tribes.map(t => `${t.tribe.emoji} ${t.tribe.name}: ${t.count}`).join("\n"));

  const a = g.awards;
  const awards = [];
  if (a.streak) awards.push(`🔥 Maior sequência: ${retroNames(a.streak.names)} (${a.streak.value} dias seguidos)`);
  if (a.weeks) awards.push(`📅 Mais constante: ${retroNames(a.weeks.names)} (treinou em ${a.weeks.value} semanas)`);
  if (a.early) awards.push(`🌅 Madrugador do ano: ${retroNames(a.early.names)} (${a.early.value} check-ins antes das 7h)`);
  if (a.late) awards.push(`🦉 Coruja do ano: ${retroNames(a.late.names)} (${a.late.value} check-ins depois das 21h)`);
  if (a.duo) awards.push(`🤝 Dupla do ano: ${a.duo.names.join(" & ")} (${a.duo.value} dias com menos de 1h de diferença)`);
  if (a.duel) awards.push(`⚔️ Duelo do ano: ${a.duel.names.join(" x ")} (colados no ranking em ${retroCount(a.duel.value, "mês", "meses")})`);
  if (awards.length > 0) {
    slides.push(`🎖️ *Prêmios*\n${awards.join("\n")}`);
  }

  // The group's bestiary, one message per animal from the top. The legendary
  // top animal stays a secret until someone earns it.
  const tierSlides = g.bestiary.map(formatRetroTier);
  if (!g.bestiary[0].animal.secret) {
    tierSlides.unshift(`🔒 Tem um bicho lendário no topo do bestiário que ninguém desbloqueou em ${year}... 👀`);
  }
  tierSlides[0] = `🐾 *Bestiário do grupo*\n` +
    `_O bicho mais alto de cada um em ${year}, de cima pra baixo_\n\n` + tierSlides[0];
  tierSlides.forEach(slide => slides.push(slide));

  slides.push(`🙌 Valeu, galera! Bora pra ${year + 1} 💪\n👤 A sua retro: /retro`);
  return joinMessages(slides);
}

// One animal of the group's bestiary: who reached it, best month first.
function formatRetroTier(tier) {
  const animal = tier.animal;
  const next = ANIMALS[ANIMALS.indexOf(animal) + 1];
  const range = !next
    ? `${animal.min}+ treinos`
    : next.min - 1 === animal.min
      ? retroCount(animal.min, "treino", "treinos")
      : `${animal.min} a ${next.min - 1} treinos`;
  return `${animal.emoji} *${animal.plural}* (${range} no mês)\n` +
    `_${animal.vibe}_\n` +
    tier.people.map(p =>
      `• ${p.name} — ${retroCount(p.days, "treino", "treinos")} em ${getMonthNamePtBr(p.month).toLowerCase()}` +
      (p.months > 1 ? ` (${animal.emoji} em ${p.months} meses)` : "")
    ).join("\n");
}
