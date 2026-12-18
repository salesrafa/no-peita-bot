import { describe, it, expect } from 'vitest';
import { loadShell } from '../helpers/gasShell';

const DISABLED = '🚫 Esse comando foi desativado.';
const FROM = '111@c.us';

// A registered user and a match tomorrow, so the bolão commands would do real
// work if they were still reachable.
function setup(options = {}) {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  const tomorrowStr = `${pad(tomorrow.getDate())}/${pad(tomorrow.getMonth() + 1)}/${tomorrow.getFullYear()}`;

  return loadShell({
    usuarios: [
      ['id_whatsapp', 'nome', 'data', 'role', 'numero', 'uuid'],
      [FROM, 'Rafa', new Date(), 'admin', '5511999', 'uuid-rafa'],
    ],
    treinos: [
      ['uuid', 'nome', 'data', 'msgId'],
      ['uuid-rafa', 'Rafa', now, 'm1'],
    ],
    jogos: [
      ['id', 'fase', 'mandante', 'visitante', 'data', 'hora', 'gols_mandante', 'gols_visitante', 'status'],
      [1, 'Grupos', 'BRA', 'SUI', tomorrowStr, '13:00', '', '', 'agendado'],
    ],
  }, options);
}

describe('disabled commands', () => {
  it('disables /anografico and every bolão command', () => {
    const env = setup();
    expect([...env.app.DISABLED_COMMANDS].sort()).toEqual([
      '/anografico', '/bolao', '/bolao-regras', '/importarjogos', '/jogos',
      '/meuspalpites', '/palpite', '/reapurar', '/resultado', '/sincronizar',
    ]);
  });

  it.each([
    '/anografico', '/anografico 2025', '/jogos', '/palpite BRAxSUI 2x1', '/meuspalpites',
    '/bolao', '/bolao-regras', '/resultado BRAxSUI 2x1', '/sincronizar', '/reapurar',
    '/importarjogos', '/PALPITE BRAxSUI 2x1',
  ])('%s answers that the command is disabled', (body) => {
    expect(setup().post({ Body: body, From: FROM })).toBe(DISABLED);
  });

  it('never reaches the handler', () => {
    const env = setup();
    env.post({ Body: '/palpite BRAxSUI 2x1', From: FROM });
    expect(env.rowsOf('palpites')).toHaveLength(0);
  });

  it('keeps the other commands working', () => {
    const out = setup().post({ Body: '/rankingano', From: FROM });
    expect(out).toContain('Rafa');
  });

  it('drops them from /ajuda', () => {
    const out = setup().post({ Body: '/ajuda', From: FROM });
    expect(out).not.toContain('/anografico');
    expect(out).not.toContain('Bolão');
    expect(out).not.toContain('/palpite');
    expect(out).toContain('/rankingano');
  });

  it('can be re-enabled in tests, since the handlers are still there', () => {
    const env = setup({ enableDisabledCommands: true });
    const out = env.post({ Body: '/palpite BRAxSUI 2x1', From: FROM });
    expect(out).toContain('Palpite registrado');
  });
});
