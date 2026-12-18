import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('axios', () => ({ default: { post: vi.fn() } }));
import axios from 'axios';
import { handleMessage, postToBackend, deliverStory } from '../../src/services/scriptApi';
import { MESSAGE_BREAK } from '../../src/core/messageParts';

const post = axios.post as unknown as ReturnType<typeof vi.fn>;

function fakeMsg(over: Partial<any> = {}): any {
  return {
    id: { _serialized: 'MSG-1' },
    from: '111@c.us',
    body: '/pontuar',
    hasQuotedMsg: false,
    getQuotedMessage: vi.fn(),
    reply: vi.fn(),
    ...over,
  };
}

describe('handleMessage', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: '✅ Treino registrado com sucesso!' });
  });

  it('forwards Body/From/MsgId and replies with the Apps Script response', async () => {
    const msg = fakeMsg();
    const client: any = { sendMessage: vi.fn() };
    await handleMessage(msg, client);

    expect(post).toHaveBeenCalledTimes(1);
    const params = post.mock.calls[0][1] as URLSearchParams;
    expect(params.get('Body')).toBe('/pontuar');
    expect(params.get('From')).toBe('whatsapp:+111');
    expect(params.get('MsgId')).toBe('MSG-1');
    expect(params.get('QuotedMsgId')).toBeNull();

    // delivered via msg.reply (reliable), not client.sendMessage(msg.from)
    expect(msg.reply).toHaveBeenCalledWith('✅ Treino registrado com sucesso!');
  });

  it('does not report a processing error when the command succeeded but delivery fails', async () => {
    // The exact reported bug: /pontuar saved the workout (post resolved) but the
    // reply throws — the user must NOT get "Ocorreu um erro" (they'd retry and
    // duplicate the workout).
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const msg = fakeMsg({ reply: vi.fn().mockRejectedValue(new Error('send failed')) });
    const client: any = { sendMessage: vi.fn() };
    await handleMessage(msg, client);

    expect(msg.reply).toHaveBeenCalledTimes(1);
    expect(msg.reply).toHaveBeenCalledWith('✅ Treino registrado com sucesso!');
    expect(msg.reply).not.toHaveBeenCalledWith('⚠️ Ocorreu um erro ao processar seu comando.');

    errSpy.mockRestore();
  });

  it('forwards QuotedMsgId when the message is a reply', async () => {
    const client: any = { sendMessage: vi.fn() };
    const msg = fakeMsg({
      body: '/apagar',
      hasQuotedMsg: true,
      getQuotedMessage: vi.fn().mockResolvedValue({ id: { _serialized: 'QUOTED-9' } }),
    });
    await handleMessage(msg, client);

    const params = post.mock.calls[0][1] as URLSearchParams;
    expect(params.get('QuotedMsgId')).toBe('QUOTED-9');
  });

  it('replies with an error message when the call throws', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    post.mockRejectedValueOnce(new Error('boom'));
    const msg = fakeMsg();
    const client: any = { sendMessage: vi.fn() };
    await handleMessage(msg, client);

    expect(msg.reply).toHaveBeenCalledWith('⚠️ Ocorreu um erro ao processar seu comando.');
    expect(errSpy).toHaveBeenCalled();

    errSpy.mockRestore();
  });
});

describe('replies in several messages ("stories")', () => {
  const story = ['🎁 Retro', '📅 Calendário', '🙌 Valeu'].join(`\n${MESSAGE_BREAK}\n`);

  function fakeChat() {
    return { sendStateTyping: vi.fn().mockResolvedValue(undefined), clearState: vi.fn().mockResolvedValue(undefined) };
  }

  beforeEach(() => {
    post.mockReset();
  });

  it('sends each part as its own reply, in order, typing before all but the first', async () => {
    const chat = fakeChat();
    const msg = fakeMsg({ body: '/retro', getChat: vi.fn().mockResolvedValue(chat) });
    const sleep = vi.fn().mockResolvedValue(undefined);

    await deliverStory(msg, ['🎁 Retro', '📅 Calendário', '🙌 Valeu'], sleep);

    expect(msg.reply.mock.calls.map((c: any[]) => c[0])).toEqual(['🎁 Retro', '📅 Calendário', '🙌 Valeu']);
    expect(chat.sendStateTyping).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(chat.clearState).toHaveBeenCalledTimes(1);
  });

  it('still delivers everything when "typing" is unavailable', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const msg = fakeMsg({ getChat: vi.fn().mockRejectedValue(new Error('no chat')) });

    await deliverStory(msg, ['a', 'b'], vi.fn().mockResolvedValue(undefined));

    expect(msg.reply).toHaveBeenCalledTimes(2);
    errSpy.mockRestore();
  });

  it('keeps going after a part fails to deliver, without an error message', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reply = vi.fn().mockRejectedValueOnce(new Error('send failed')).mockResolvedValue(undefined);
    const msg = fakeMsg({ reply, getChat: vi.fn().mockResolvedValue(fakeChat()) });

    await deliverStory(msg, ['a', 'b', 'c'], vi.fn().mockResolvedValue(undefined));

    expect(reply.mock.calls.map((c: any[]) => c[0])).toEqual(['a', 'b', 'c']);
    expect(reply).not.toHaveBeenCalledWith('⚠️ Ocorreu um erro ao processar seu comando.');
    errSpy.mockRestore();
  });

  it('handleMessage turns a reply with breaks into a story', async () => {
    vi.useFakeTimers();
    try {
      post.mockResolvedValue({ data: story });
      const msg = fakeMsg({ body: '/retro', getChat: vi.fn().mockResolvedValue(fakeChat()) });

      const done = handleMessage(msg, { sendMessage: vi.fn() } as any);
      await vi.runAllTimersAsync();
      await done;

      expect(msg.reply.mock.calls.map((c: any[]) => c[0])).toEqual(['🎁 Retro', '📅 Calendário', '🙌 Valeu']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('postToBackend (retry on 404 only)', () => {
  const params = new URLSearchParams();

  beforeEach(() => {
    post.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('retries a transient 404 and then succeeds', async () => {
    post.mockRejectedValueOnce({ response: { status: 404 } });
    post.mockResolvedValueOnce({ data: 'ok' });

    const res = await postToBackend(params, 3, 0);

    expect(res).toEqual({ data: 'ok' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('gives up after the max attempts on a persistent 404', async () => {
    post.mockRejectedValue({ response: { status: 404 } });

    await expect(postToBackend(params, 3, 0)).rejects.toMatchObject({ response: { status: 404 } });
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('does NOT retry a timeout (it may have executed — avoids duplicates)', async () => {
    post.mockRejectedValue({ code: 'ETIMEDOUT', message: 'timeout of 20000ms exceeded' });

    await expect(postToBackend(params, 3, 0)).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('does NOT retry non-404 HTTP errors', async () => {
    post.mockRejectedValue({ response: { status: 500 } });

    await expect(postToBackend(params, 3, 0)).rejects.toMatchObject({ response: { status: 500 } });
    expect(post).toHaveBeenCalledTimes(1);
  });
});
