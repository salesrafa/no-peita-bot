import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MESSAGE_BREAK, splitReply, typingDelayMs } from '../../src/core/messageParts';
import { core } from '../helpers/gasCore';

describe('splitReply', () => {
  it('keeps a reply without the break as a single, untouched message', () => {
    expect(splitReply('  ✅ Treino registrado com sucesso!\n')).toEqual(['  ✅ Treino registrado com sucesso!\n']);
  });

  it('splits on the break, trimming each part and dropping empty ones', () => {
    const text = `🎁 Retro\n${MESSAGE_BREAK}\n📅 Calendário\n${MESSAGE_BREAK}\n\n${MESSAGE_BREAK}\n🙌 Valeu`;
    expect(splitReply(text)).toEqual(['🎁 Retro', '📅 Calendário', '🙌 Valeu']);
  });

  it('uses the same break as Apps Script', () => {
    expect(core.MESSAGE_BREAK).toBe(MESSAGE_BREAK);
    expect(core.joinMessages(['a', 'b'])).toBe(`a\n${MESSAGE_BREAK}\nb`);
    expect(splitReply(core.joinMessages(['a', 'b']))).toEqual(['a', 'b']);
    // and the file the bot reads is the one deployed with it
    const src = fs.readFileSync(path.join(process.cwd(), 'apps-script', 'core', 'format.js'), 'utf8');
    expect(src).toContain(`const MESSAGE_BREAK = "${MESSAGE_BREAK}";`);
  });
});

describe('typingDelayMs', () => {
  it('grows with the message length, within bounds', () => {
    expect(typingDelayMs('')).toBe(1200);
    expect(typingDelayMs('x'.repeat(100))).toBe(2000);
    expect(typingDelayMs('x'.repeat(1000))).toBe(3500);
  });
});
