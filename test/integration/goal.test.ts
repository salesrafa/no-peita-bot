import { describe, it, expect } from 'vitest';
import { loadShell } from '../helpers/gasShell';

const USERS = [
  ['id_whatsapp', 'nome', 'data', 'role', 'numero', 'uuid'],
  ['111@c.us', 'Ana', new Date(2026, 0, 1), '', '5511111', 'uuid-ana'],
];

// Ana trains on `count` consecutive days of 2026 from Jan 1, plus today if
// `today` is given.
function workouts(count: number, today?: Date): any[][] {
  const rows: any[][] = [['uuid', 'nome', 'data', 'msgId']];
  for (let i = 0; i < count; i++) {
    rows.push(['uuid-ana', 'Ana', new Date(2026, 0, 1 + i, 7, 0), '']);
  }
  if (today) rows.push(['uuid-ana', 'Ana', new Date(today.getTime() - 60_000), '']);
  return rows;
}

function goal(now: Date, meta: number, count: number, trainedToday = false): string {
  const env = loadShell(
    {
      usuarios: USERS,
      treinos: workouts(count, trainedToday ? now : undefined),
      metas: [['uuid', 'ano', 'meta'], ['uuid-ana', 2026, meta]],
    },
    { now },
  );
  return env.post({ Body: '/meta', From: '111@c.us' });
}

const DEC_23 = new Date(2026, 11, 23, 19, 42, 0); // 9 days left, today included

describe('/meta pace near the end of the year', () => {
  it('says the goal is out of reach instead of asking for more than 7/week', () => {
    const text = goal(DEC_23, 183, 142, true); // 143 with today

    expect(text).toContain('👟 143 / 183 treinos');
    expect(text).toContain('📅 Faltam 9 dias');
    expect(text).toContain(
      '📉 Não dá mais pra bater a meta: faltam 40 treinos e só sobram 8 dias depois de hoje. ' +
        'Treinando todo dia você fecha em 151. Bora! 💪',
    );
    expect(text).not.toContain('/semana');
  });

  it('counts today when the person has not trained yet', () => {
    const text = goal(DEC_23, 183, 143);
    expect(text).toContain('faltam 40 treinos e só sobram 9 dias. Treinando todo dia você fecha em 152.');
  });

  it('asks for every day when that is exactly what is left', () => {
    expect(goal(DEC_23, 152, 143)).toContain(
      '🔥 Faltam 9 treinos e sobram 9 dias: só treinando todo dia até 31/12!',
    );
    expect(goal(DEC_23, 151, 142, true)).toContain(
      '🔥 Faltam 8 treinos e sobram 8 dias depois de hoje: só treinando todo dia até 31/12!',
    );
  });

  it('talks in days, not weeks, in the last two weeks', () => {
    const text = goal(DEC_23, 150, 143, true); // 144 with today, 6 to go
    expect(text).toContain('📉 No ritmo atual fecha em ~147. Faltam 6 treinos nos 8 dias que sobram depois de hoje.');
    expect(text).not.toContain('/semana');
    expect(goal(DEC_23, 11, 9, true)).toContain('📉 No ritmo atual fecha em ~10. Falta 1 treino nos 8 dias que sobram depois de hoje.');
  });

  it('closes the year on Dec 31 once today is trained', () => {
    const text = goal(new Date(2026, 11, 31, 20, 0, 0), 183, 149, true);
    expect(text).toContain('📅 Falta 1 dia\n');
    expect(text).toContain('📉 Não deu pra bater a meta em 2026: você fecha o ano com 150. Bora pra 2027! 💪');
  });

  it('calls for the last workout on Dec 31', () => {
    expect(goal(new Date(2026, 11, 31, 8, 0, 0), 183, 182)).toContain(
      '🔥 Falta 1 treino e hoje é o último dia: bora fechar a meta! 💪',
    );
  });

  it('still celebrates a goal that was hit', () => {
    expect(goal(DEC_23, 100, 143, true)).toContain('🏆 Meta batida!');
  });
});

describe('/meta pace earlier in the year', () => {
  const JUL_1 = new Date(2026, 6, 1, 10, 0, 0); // 184 days left, today included

  it('keeps the weekly target, which never passes 7', () => {
    const text = goal(JUL_1, 200, 60);
    expect(text).toContain('📅 Faltam 184 dias');
    expect(text).toContain('Faltam 140 treinos — ~6/semana pra alcançar.');
    // One a day for the rest of the year is "every day", not "~7/semana".
    expect(goal(JUL_1, 244, 60)).toContain('🔥 Faltam 184 treinos e sobram 184 dias: só treinando todo dia até 31/12!');
    expect(goal(JUL_1, 243, 60)).toContain('Faltam 183 treinos — ~7/semana pra alcançar.');
    expect(goal(JUL_1, 245, 60)).toContain('📉 Não dá mais pra bater a meta: faltam 185 treinos e só sobram 184 dias.');
  });

  it('says it will be hit when the current pace gets there', () => {
    const text = goal(JUL_1, 150, 120);
    expect(text).toContain('📈 No ritmo atual você fecha o ano em ~');
    expect(text).toContain('vai bater! 🎉');
  });
});
