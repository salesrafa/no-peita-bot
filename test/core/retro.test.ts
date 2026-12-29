import { describe, it, expect } from 'vitest';
import { core } from '../helpers/gasCore';
import { splitReply } from '../../src/core/messageParts';

const {
  hasCheckInTime, checkInMinutes, timeTribeFor, computeRetro,
  formatRetroPerson, formatRetroGroup,
} = core;

const YEAR = 2026;
const at = (month: number, day: number, hour = 0, minute = 0) =>
  new Date(YEAR, month, day, hour, minute);
// A /retroativo workout: the sheet keeps only the date (00:00:00).
const backdated = (month: number, day: number) => new Date(YEAR, month, day);

type W = { uuid: string; name: string; date: Date };
const w = (uuid: string, date: Date): W => ({ uuid, name: uuid.toUpperCase(), date });

// Annual ranking by number of unique days (enough for these tests).
function annualRankingOf(workouts: W[]) {
  const days: Record<string, Set<string>> = {};
  workouts.forEach((t) => {
    (days[t.uuid] = days[t.uuid] || new Set()).add(t.date.toDateString());
  });
  const rows = Object.entries(days)
    .map(([uuid, set]) => ({ uuid, total: set.size }))
    .sort((a, b) => b.total - a.total);
  return rows.map((r, i) => ({ ...r, rank: i > 0 && rows[i - 1].total === r.total ? i : i + 1 }));
}

function retro(workouts: W[], extra: Record<string, any> = {}) {
  return computeRetro(workouts, {
    year: YEAR,
    until: new Date(YEAR, 11, 31, 23, 59, 59, 999),
    names: {},
    monthlyRankings: [],
    annualRanking: annualRankingOf(workouts),
    goals: {},
    defaultGoal: 150,
    ...extra,
  });
}

describe('check-in time', () => {
  it('treats a date-only workout (00:00:00) as having no time, not as midnight', () => {
    expect(hasCheckInTime(backdated(2, 3))).toBe(false);
    expect(checkInMinutes(backdated(2, 3))).toBeNull();
    expect(checkInMinutes(at(2, 3, 0, 1))).toBe(24 * 60 + 1);
  });

  it('sorts night check-ins after the evening ones', () => {
    expect(checkInMinutes(at(0, 1, 5, 0))).toBe(300);
    expect(checkInMinutes(at(0, 1, 23, 0))).toBe(1380);
    expect(checkInMinutes(at(0, 1, 0, 30))).toBe(1470);
  });

  it('maps check-in times to tribes', () => {
    expect(timeTribeFor(checkInMinutes(at(0, 1, 4, 59))).id).toBe('coruja');
    expect(timeTribeFor(checkInMinutes(at(0, 1, 5, 0))).id).toBe('amanhecer');
    expect(timeTribeFor(checkInMinutes(at(0, 1, 9, 0))).id).toBe('manha');
    expect(timeTribeFor(checkInMinutes(at(0, 1, 12, 30))).id).toBe('almoco');
    expect(timeTribeFor(checkInMinutes(at(0, 1, 15, 0))).id).toBe('tarde');
    expect(timeTribeFor(checkInMinutes(at(0, 1, 20, 59))).id).toBe('noite');
    expect(timeTribeFor(checkInMinutes(at(0, 1, 21, 0))).id).toBe('coruja');
  });
});

describe('computeRetro — a person', () => {
  // Mon 2 to Thu 5 March: 07:30, backdated, 23:30, 00:30.
  const ana = [
    w('ana', at(2, 2, 7, 30)),
    w('ana', backdated(2, 3)),
    w('ana', at(2, 4, 23, 30)),
    w('ana', at(2, 5, 0, 30)),
  ];

  it('counts backdated workouts wherever the date is enough', () => {
    const p = retro(ana).people.ana;
    expect(p.days).toBe(4);
    expect(p.streak.days).toBe(4);
    expect(p.bestMonth).toEqual({ month: 2, days: 4 });
    expect(p.activeWeeks).toBe(1);
    expect(p.firstDay).toEqual(new Date(YEAR, 2, 2));
  });

  it('leaves backdated workouts out of every time-of-day stat', () => {
    const p = retro(ana).people.ana;
    expect(p.timed).toBe(3);
    expect(p.earliest.minutes).toBe(7 * 60 + 30);
    expect(p.latest.minutes).toBe(24 * 60 + 30);
    expect(p.lateCheckIns).toBe(2); // 23:30 and 00:30 — not the backdated one
    expect(p.earlyCheckIns).toBe(0);
  });

  it('never makes an owl out of someone who only logged backdated workouts', () => {
    const workouts: W[] = [];
    for (let d = 1; d <= 20; d++) workouts.push(w('bia', backdated(0, d)));
    for (let d = 1; d <= 15; d++) workouts.push(w('bia', at(1, d, 6, 0)));
    const p = retro(workouts).people.bia;
    expect(p.tribe).toMatchObject({ id: 'amanhecer', byTime: true });
    expect(p.lateCheckIns).toBe(0);
    expect(p.earlyCheckIns).toBe(15);
    expect(p.typicalMinutes).toBe(360);
  });

  it('falls back to a weekday tribe with fewer than 15 timed check-ins', () => {
    expect(retro(ana).people.ana.tribe).toMatchObject({ id: 'diasuteis', byTime: false });
    // Sat 7 and Sun 8 March
    const weekend = [w('caio', at(2, 7, 9)), w('caio', at(2, 8, 9)), w('caio', at(2, 9, 9))];
    expect(retro(weekend).people.caio.tribe).toMatchObject({ id: 'fimdesemana', byTime: false });
  });

  it('builds the bestiary from the first active month and finds the top animal', () => {
    const workouts: W[] = [];
    for (let d = 1; d <= 3; d++) workouts.push(w('dani', at(9, d, 8))); // Oct: 3 (Coelho)
    for (let d = 1; d <= 12; d++) workouts.push(w('dani', at(10, d, 8))); // Nov: 12 (Lobo)
    const p = retro(workouts).people.dani;
    expect(p.bestiary.map((b: any) => [b.month, b.animal.name])).toEqual([
      [9, 'Coelho'], [10, 'Lobo'], [11, 'Ovo'],
    ]);
    expect(p.topAnimal).toMatchObject({ month: 10, days: 12 });
    expect(p.topAnimal.animal.name).toBe('Lobo');
  });

  it('dates the goal on the workout that reached it', () => {
    const workouts = [1, 2, 3, 4].map((d) => w('ana', at(0, d, 8)));
    expect(retro(workouts, { goals: { ana: 3 } }).people.ana.goal)
      .toEqual({ value: 3, reachedOn: new Date(YEAR, 0, 3) });
    expect(retro(workouts).people.ana.goal.reachedOn).toBeNull(); // default 150
  });
});

describe('computeRetro — workout partner', () => {
  it('counts the days both checked in less than 1h apart (timed only)', () => {
    const workouts = [
      w('ana', at(0, 5, 19, 0)), w('bia', at(0, 5, 19, 45)),
      w('ana', at(0, 6, 19, 0)), w('bia', at(0, 6, 20, 0)),
      w('ana', at(0, 7, 7, 0)), w('bia', at(0, 7, 7, 10)),
      w('ana', at(0, 8, 19, 0)), w('bia', at(0, 8, 20, 30)), // 1h30 apart
      w('ana', backdated(0, 9)), w('bia', backdated(0, 9)), // no time
    ];
    const r = retro(workouts);
    expect(r.people.ana.partner).toMatchObject({ uuid: 'bia', days: 3 });
    expect(r.people.bia.partner).toMatchObject({ uuid: 'ana', days: 3 });
    expect(r.group.awards.duo).toEqual({ value: 3, names: ['ANA', 'BIA'] });
  });

  it('needs at least 3 such days', () => {
    const workouts = [
      w('ana', at(0, 5, 19, 0)), w('bia', at(0, 5, 19, 0)),
      w('ana', at(0, 6, 19, 0)), w('bia', at(0, 6, 19, 0)),
    ];
    expect(retro(workouts).people.ana.partner).toBeNull();
  });
});

describe('computeRetro — rival', () => {
  // Everyone trains in Jan–Mar so they all have a retro; the monthly rankings
  // below decide the rivals.
  const workouts = ['a', 'b', 'c', 'd'].flatMap((u) => [0, 1, 2].map((m) => w(u, at(m, 1, 8))));
  const month = (m: number, ranks: Record<string, number>) =>
    ({ month: m, ranking: Object.entries(ranks).map(([uuid, rank]) => ({ uuid, rank })) });
  const monthlyRankings = [
    month(0, { a: 1, b: 2, c: 3, d: 4 }),
    month(1, { a: 1, c: 2, b: 3, d: 4 }),
    month(2, { a: 1, b: 2, d: 3, c: 4 }),
  ];
  const annualRanking = [
    { uuid: 'a', rank: 1, total: 3 }, { uuid: 'b', rank: 2, total: 3 },
    { uuid: 'c', rank: 3, total: 3 }, { uuid: 'd', rank: 4, total: 3 },
  ];

  it('is whoever was at most 1 position away in the most months, with the duel score', () => {
    const rival = retro(workouts, { monthlyRankings, annualRanking }).people.a.rival;
    expect(rival).toMatchObject({ uuid: 'b', kind: 'close', close: 2, ahead: 3, behind: 0, tied: 0 });
  });

  it('breaks ties by the average gap, then by the annual ranking', () => {
    // d is close to b and to c in 2 months each, with the same average gap;
    // c is closer in the annual ranking.
    const rival = retro(workouts, { monthlyRankings, annualRanking }).people.d.rival;
    expect(rival).toMatchObject({ uuid: 'c', close: 2 });
  });

  it('counts people right after a tie as 1 position away (1, 1, 3 → 1, 1, 2)', () => {
    const tied = [month(0, { a: 1, b: 1, c: 3, d: 4 })];
    const rival = retro(workouts, { monthlyRankings: tied, annualRanking }).people.c.rival;
    expect(rival).toMatchObject({ kind: 'close', close: 1 });
    expect(['a', 'b', 'd']).toContain(rival.uuid);
  });

  it('gives everyone a rival: without a shared month, the closest in the annual ranking', () => {
    const r = retro(workouts, { monthlyRankings: [], annualRanking });
    ['a', 'b', 'c', 'd'].forEach((u) => expect(r.people[u].rival).not.toBeNull());
    expect(r.people.c.rival).toMatchObject({ uuid: 'b', kind: 'annual', myAnnualRank: 3, theirAnnualRank: 2 });
  });

  it('has no rival for someone who trained alone all year', () => {
    expect(retro([w('solo', at(0, 1, 8))]).people.solo.rival).toBeNull();
  });

  it('crowns the pair glued together for the most months', () => {
    const duel = retro(workouts, { monthlyRankings, annualRanking }).group.awards.duel;
    expect(duel.value).toBe(2);
  });
});

describe('formatRetroPerson', () => {
  // 30 people; "low" is last in the year, "top" first.
  function crowd() {
    const workouts: W[] = [];
    for (let i = 0; i < 30; i++) {
      for (let d = 0; d <= 30 - i; d++) workouts.push(w(`p${i}`, at(0, 1 + d, 19)));
    }
    return workouts;
  }

  it('celebrates the top of the ranking and the goal', () => {
    const r = retro(crowd(), { goals: { p0: 20 } });
    const text = formatRetroPerson(r.people.p0, YEAR, false);
    expect(text).toContain('🎁 *Retro 2026 — P0*');
    expect(text).toContain('🥇 1º lugar no ranking do ano — top 4% do grupo');
    expect(text).toContain('🎯 *Meta de 20 treinos batida em 20/01!* 🏆');
    expect(text).toContain('⚔️ *Seu rival: P1*');
    expect(text).toContain('Bora pra 2027');
  });

  it('shows everyone their annual position, with the "top X%" only in the top half', () => {
    const r = retro(crowd());
    expect(formatRetroPerson(r.people.p14, YEAR, false))
      .toContain('• 15º lugar no ranking do ano — top 50% do grupo\n');
    expect(formatRetroPerson(r.people.p29, YEAR, false))
      .toContain('• 30º lugar no ranking do ano\n');
  });

  it('leaves out a missed goal', () => {
    const text = formatRetroPerson(retro(crowd()).people.p29, YEAR, false);
    expect(text).not.toContain('🎯');
  });

  it('says how many check-ins have a time when some were backdated', () => {
    const workouts: W[] = [];
    for (let d = 1; d <= 15; d++) workouts.push(w('ana', at(0, d, 12, 10)));
    workouts.push(w('ana', backdated(0, 20)));
    const text = formatRetroPerson(retro(workouts).people.ana, YEAR, false);
    expect(text).toContain('🍽️ Tribo do Almoço');
    expect(text).toContain('por volta das 12h');
    expect(text).toContain('Horário do check-in em 15 dos 16 treinos (os retroativos não têm horário)');
  });

  it('marks an admin preview', () => {
    const text = formatRetroPerson(retro(crowd()).people.p0, YEAR, true);
    expect(text.startsWith('🔒 _Prévia só pra admins')).toBe(true);
  });
});

describe('formatRetroGroup', () => {
  it('lists everyone under their highest animal, one message per animal from the top', () => {
    const workouts: W[] = [];
    for (let d = 1; d <= 30; d++) workouts.push(w('ana', at(4, d, 8))); // May: 🐉
    for (let d = 1; d <= 29; d++) workouts.push(w('ana', at(6, d, 8))); // July: 🐉 again
    for (let d = 1; d <= 16; d++) workouts.push(w('bia', at(2, d, 8))); // March: 🐆
    for (let d = 1; d <= 16; d++) workouts.push(w('dani', at(3, d, 8))); // April: 🐆
    workouts.push(w('caio', at(0, 1, 8))); // January: 🐔

    const messages = splitReply(formatRetroGroup(retro(workouts).group, YEAR, false));
    const start = messages.findIndex((m: string) => m.startsWith('🐾'));
    expect(messages.slice(start, start + 3)).toEqual([
      '🐾 *Bestiário do grupo*\n' +
        '_O bicho mais alto de cada um em 2026, de cima pra baixo_\n\n' +
        '🐉 *Os Dragões* (29+ treinos no mês)\n' +
        '_lendário, fora da curva_\n' +
        '• ANA — 30 treinos em maio (🐉 em 2 meses)',
      '🐆 *As Onças* (15 a 17 treinos no mês)\n' +
        '_predador ágil_\n' +
        '• BIA — 16 treinos em março\n' +
        '• DANI — 16 treinos em abril',
      '🐔 *Os Frangos* (1 treino no mês)\n' +
        '_tá começando!_\n' +
        '• CAIO — 1 treino em janeiro',
    ]);
    expect(messages[start + 3].startsWith('🙌 Valeu, galera!')).toBe(true);
    expect(messages.join('\n')).not.toContain('🔒');
  });

  it('keeps the legendary animal secret until someone earns it', () => {
    const few = [1, 2, 3].map((d) => w('ana', at(0, d, 8)));
    const messages = splitReply(formatRetroGroup(retro(few).group, YEAR, false));
    const start = messages.findIndex((m: string) => m.startsWith('🐾'));
    expect(messages.slice(start, start + 2)).toEqual([
      '🐾 *Bestiário do grupo*\n' +
        '_O bicho mais alto de cada um em 2026, de cima pra baixo_\n\n' +
        '🔒 Tem um bicho lendário no topo do bestiário que ninguém desbloqueou em 2026... 👀',
      '🐰 *Os Coelhos* (3 a 4 treinos no mês)\n_ligou o foguinho_\n• ANA — 3 treinos em janeiro',
    ]);
    expect(messages.join('\n')).not.toContain('Dragão');
  });

  it('shows the group numbers, podium, tribes and awards', () => {
    const workouts = [
      w('ana', at(0, 5, 6, 0)), w('ana', at(0, 6, 6, 0)), w('ana', at(0, 7, 6, 0)),
      w('ana', at(0, 8, 6, 0)), w('ana', at(0, 9, 6, 0)),
      w('bia', at(0, 5, 22, 0)),
    ];
    const text = formatRetroGroup(retro(workouts).group, YEAR, false);
    expect(text).toContain('• 2 atletas e 6 treinos');
    expect(text).toContain('• Dia mais movimentado: 05/01 (2 pessoas treinaram)');
    expect(text).toContain('🥇 ANA — 5 treinos');
    expect(text).toContain('💼 Tribo dos Dias Úteis: 2');
    expect(text).toContain('🔥 Maior sequência: ANA (5 dias seguidos)');
    expect(text).toContain('🌅 Madrugador do ano: ANA (5 check-ins antes das 7h)');
    expect(text).not.toContain('Coruja do ano'); // bia has only 1
  });
});
