import { describe, it, expect } from 'vitest';
import { loadShell } from '../helpers/gasShell';
import { splitReply } from '../../src/core/messageParts';

const JANUARY_2027 = new Date(2027, 0, 15, 10, 0, 0);
const DECEMBER_2026 = new Date(2026, 11, 18, 10, 0, 0);

const USERS = [
  ['id_whatsapp', 'nome', 'data', 'role', 'numero', 'uuid'],
  ['111@c.us', 'Ana', new Date(2026, 0, 1), '', '5511111', 'uuid-ana'],
  ['222@c.us', 'Bia', new Date(2026, 0, 1), '', '5522222', 'uuid-bia'],
  ['333@c.us', 'Caio', new Date(2026, 0, 1), 'admin', '5533333', 'uuid-caio'],
  ['444@c.us', 'Dani', new Date(2026, 0, 1), '', '5544444', 'uuid-dani'],
];

// Every month of 2026: Ana trains 6 days at 07:00, Bia 5 at 07:30, Caio 2 at
// 19:00. Ana also backdates one extra day each month. Dani never trains.
function workouts(): any[][] {
  const rows: any[][] = [['uuid', 'nome', 'data', 'msgId']];
  for (let m = 0; m < 12; m++) {
    for (let d = 1; d <= 6; d++) rows.push(['uuid-ana', 'Ana', new Date(2026, m, d, 7, 0), '']);
    rows.push(['uuid-ana', 'Ana', new Date(2026, m, 20), '']); // /retroativo: no time
    for (let d = 1; d <= 5; d++) rows.push(['uuid-bia', 'Bia', new Date(2026, m, d, 7, 30), '']);
    for (let d = 1; d <= 2; d++) rows.push(['uuid-caio', 'Caio', new Date(2026, m, d, 19, 0), '']);
  }
  return rows;
}

const GOALS = [['uuid', 'ano', 'meta'], ['uuid-ana', 2026, 80]];

function shell(now: Date) {
  return loadShell({ usuarios: USERS, treinos: workouts(), metas: GOALS }, { now });
}

describe('/retro in January', () => {
  it("shows last year's retro of whoever asked", () => {
    const env = shell(JANUARY_2027);
    const text = env.post({ Body: '/retro', From: '111@c.us' });

    expect(text).toContain('🎁 *Retro 2026 — Ana*');
    expect(text).not.toContain('Prévia');
    expect(text).toContain('• 84 dias de treino');
    expect(text).toContain('🥇 1º lugar no ranking do ano');
    expect(text).toContain('🌅 Tribo do Amanhecer');
    expect(text).toContain('Horário do check-in em 72 dos 84 treinos');
    expect(text).toContain('🤝 *Parceiro de treino: Bia*');
    expect(text).toContain('⚔️ *Seu rival: Bia*');
    expect(text).toContain('Vocês ficaram colados no ranking em 12 meses');
    expect(text).toContain('Placar mês a mês: você na frente 12x, Bia 0x.');
    expect(text).toContain('🎯 *Meta de 80 treinos batida em');
  });

  it('comes as one message per section ("stories")', () => {
    const env = shell(JANUARY_2027);
    const mine = splitReply(env.post({ Body: '/retro', From: '111@c.us' }));
    expect(mine.map((m) => m.split('\n')[0])).toEqual([
      '🎁 *Retro 2026 — Ana*',
      '📅 *Calendário*',
      '🐾 *Seu bestiário*',
      '🕐 *Sua tribo: 🌅 Tribo do Amanhecer*',
      '🤝 *Parceiro de treino: Bia*',
      '⚔️ *Seu rival: Bia*',
      '🎯 *Meta de 80 treinos batida em 03/12!* 🏆',
      '🙌 Valeu por fazer parte do No Peita em 2026! Bora pra 2027 💪',
    ]);

    const group = splitReply(env.post({ Body: '/retro grupo', From: '111@c.us' }));
    expect(group.map((m) => m.split('\n')[0])).toEqual([
      '🎁 *Retro 2026 — No Peita*',
      '🏆 *Pódio do ano*',
      '🕐 *Tribos*',
      '🎖️ *Prêmios*',
      '🐾 *Bestiário do grupo*',
      '🦊 *As Raposas* (7 a 8 treinos no mês)',
      '🐶 *Os Cachorros* (5 a 6 treinos no mês)',
      '🐢 *As Tartarugas* (2 treinos no mês)',
      '🙌 Valeu, galera! Bora pra 2027 💪',
    ]);
  });

  it('gives the last of the ranking a rival too', () => {
    const env = shell(JANUARY_2027);
    const text = env.post({ Body: '/retro', From: '333@c.us' });
    expect(text).toContain('⚔️ *Seu rival: Bia*');
    expect(text).toContain('• 🥉 3º lugar no ranking do ano\n');
  });

  it("shows the group's retro, also to someone who isn't registered", () => {
    const env = shell(JANUARY_2027);
    const text = env.post({ Body: '/retro grupo', From: '999@c.us' });

    expect(text).toContain('🎁 *Retro 2026 — No Peita*');
    expect(text).toContain('• 3 atletas e 168 treinos');
    expect(text).toContain('🥇 Ana — 84 treinos');
    expect(text).toContain('🤝 Dupla do ano: Ana & Bia');
    expect(text).toContain('• Ana — 7 treinos em janeiro (🦊 em 12 meses)');
    expect(text).not.toContain('Dani'); // never trained
  });

  it('accepts the year and "grupo" in any order', () => {
    const env = shell(JANUARY_2027);
    expect(env.post({ Body: '/retro 2026 grupo', From: '111@c.us' })).toContain('Retro 2026 — No Peita');
    expect(env.post({ Body: '/retro grupo 2026', From: '111@c.us' })).toContain('Retro 2026 — No Peita');
  });

  it('reads each sheet once', () => {
    const env = shell(JANUARY_2027);
    env.post({ Body: '/retro', From: '111@c.us' });
    const { calls } = env.perfLogs()[0];

    expect(calls.readWorkouts).toBe(1);
    expect(calls['treinos-AB']).toBe(1);
    expect(calls.getIdentityMaps).toBe(1);
    expect(calls.getUuidToNameMap).toBe(1);
    expect(calls.metas).toBe(1);
    expect(calls.getUserByIdentifier).toBe(2); // 1 is logMessage's, as in every command
  });

  it('answers someone with no workouts that year', () => {
    const env = shell(JANUARY_2027);
    expect(env.post({ Body: '/retro', From: '444@c.us' })).toContain('Não achei treinos seus em 2026');
  });

  it('asks to register first', () => {
    const env = shell(JANUARY_2027);
    expect(env.post({ Body: '/retro', From: '999@c.us' })).toContain('/cadastro');
  });

  it('points older years to /wrapped and refuses future ones', () => {
    const env = shell(JANUARY_2027);
    expect(env.post({ Body: '/retro 2025', From: '111@c.us' })).toContain('use /wrapped 2025');
    expect(env.post({ Body: '/retro 2028', From: '111@c.us' })).toContain('ainda nem começou');
  });
});

describe('/retro before the year is over', () => {
  it('teases the launch to everyone but admins', () => {
    const env = shell(DECEMBER_2026);
    expect(env.post({ Body: '/retro', From: '111@c.us' }))
      .toBe('🎁 A Retro 2026 sai em janeiro de 2027! Até lá, bora treinar 💪');
    expect(env.post({ Body: '/retro grupo', From: '111@c.us' })).toContain('sai em janeiro de 2027');
  });

  it('shows admins a preview with the data so far', () => {
    const env = shell(DECEMBER_2026);
    const text = env.post({ Body: '/retro', From: '333@c.us' });
    expect(text.startsWith('🔒 _Prévia só pra admins: 2026 ainda não acabou._')).toBe(true);
    expect(text).toContain('🎁 *Retro 2026 — Caio*');
    expect(env.post({ Body: '/retro grupo', From: '333@c.us' })).toContain('🔒 _Prévia');
  });
});
