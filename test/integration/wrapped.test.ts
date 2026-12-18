import { describe, it, expect } from 'vitest';
import { loadShell } from '../helpers/gasShell';

// A fully finished year, so every month counts toward champions/medals no
// matter when the suite runs.
const YEAR = new Date().getFullYear() - 1;

const USERS = [
  ['id_whatsapp', 'nome', 'data', 'role', 'numero', 'uuid'],
  ['111@c.us', 'Ana', new Date(YEAR, 0, 1), '', '5511111', 'uuid-ana'],
  ['222@c.us', 'Bia', new Date(YEAR, 0, 1), '', '5522222', 'uuid-bia'],
  ['333@c.us', 'Caio', new Date(YEAR, 0, 1), '', '5533333', 'uuid-caio'],
];

// Every month: Ana trains 3 days, Bia 2, Caio 1 — except in March, when Bia
// trains 4 days and takes the gold.
function workouts(): any[][] {
  const rows: any[][] = [['uuid', 'nome', 'data', 'msgId']];
  const add = (uuid: string, name: string, month: number, days: number) => {
    for (let d = 1; d <= days; d++) rows.push([uuid, name, new Date(YEAR, month, d, 8), '']);
  };
  for (let m = 0; m < 12; m++) {
    add('uuid-ana', 'Ana', m, 3);
    add('uuid-bia', 'Bia', m, m === 2 ? 4 : 2);
    add('uuid-caio', 'Caio', m, 1);
  }
  return rows;
}

describe('/wrapped', () => {
  it('lists the champions of each month and the medal table', () => {
    const env = loadShell({ usuarios: USERS, treinos: workouts() });
    const text = env.post({ Body: `/wrapped ${YEAR}`, From: '111@c.us' });

    expect(text).toContain(`📦 *Wrapped ${YEAR}*`);
    expect(text).toContain('🗓️ *Janeiro*\n🥇 Ana\n🥈 Bia\n🥉 Caio');
    expect(text).toContain('🗓️ *Março*\n🥇 Bia\n🥈 Ana\n🥉 Caio');
    expect(text).toContain('🗓️ *Dezembro*\n🥇 Ana\n🥈 Bia\n🥉 Caio');
    expect(text).toContain('1 - *Ana*  🥇 11  🥈 1  🥉 0');
    expect(text).toContain('2 - *Bia*  🥇 1  🥈 11  🥉 0');
    expect(text).toContain('3 - *Caio*  🥇 0  🥈 0  🥉 12');
  });

  // It used to re-read every sheet once per month, twice (champions + medals):
  // ~90 full-sheet reads in December, which pushed it past the bot's 20s
  // timeout ("Ocorreu um erro ao processar seu comando").
  it('reads the ranking sheets once, not once per month', () => {
    const env = loadShell({ usuarios: USERS, treinos: workouts() });
    env.post({ Body: `/wrapped ${YEAR}`, From: '111@c.us' });
    const { calls } = env.perfLogs()[0];

    expect(calls.readWorkouts).toBe(1);
    expect(calls['treinos-AB']).toBe(1);
    expect(calls.getIdentityMaps).toBe(1);
    expect(calls.getUuidToNameMap).toBe(1);
  });

  it('does not read the ranking sheets for a year with no finished month', () => {
    const env = loadShell({ usuarios: USERS, treinos: workouts() });
    const text = env.post({ Body: `/wrapped ${YEAR + 2}`, From: '111@c.us' });
    const { calls } = env.perfLogs()[0];

    expect(text).toContain('Nenhum dado encontrado');
    expect(calls.readWorkouts).toBeUndefined();
  });
});

describe('/rankingolimpiada', () => {
  it('reads the ranking sheets once and keeps the same medal table', () => {
    const env = loadShell({ usuarios: USERS, treinos: workouts() });
    const text = env.post({ Body: `/rankingolimpiada ${YEAR}`, From: '111@c.us' });
    const { calls } = env.perfLogs()[0];

    expect(text).toContain('Ana');
    expect(text).toMatch(/Ana[^\n]*🥇 11/);
    expect(calls.readWorkouts).toBe(1);
  });
});
