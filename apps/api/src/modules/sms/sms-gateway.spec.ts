import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { Logger } from '@nestjs/common';

import { SmsAccount, SmsGateway } from './sms-gateway';

const kavenegar: SmsAccount = {
  provider: 'kavenegar',
  token: 'secret-token',
  line: '30001234',
};
const smsir: SmsAccount = { ...kavenegar, provider: 'smsir' };
const two = [
  { mobile: '09120000001', body: 'یک' },
  { mobile: '09120000002', body: 'دو' },
];

describe('SmsGateway', () => {
  const gateway = new SmsGateway();
  const fetchMock = jest.fn<typeof fetch>();
  const realFetch = globalThis.fetch;
  let warn: jest.SpiedFunction<Logger['warn']>;

  const answers = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const kave = (status: number, entries: unknown = null) =>
    answers({ return: { status, message: '' }, entries }, status);
  const breaks = (code: string) =>
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', { cause: { code } }),
    );

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    warn.mockRestore();
  });

  it('sends each number its own text through Kavenegar', async () => {
    kave(200, [{ messageid: 11 }, { messageid: 12 }]);
    expect(await gateway.send(kavenegar, two)).toEqual([
      { status: 'sent', providerId: '11' },
      { status: 'sent', providerId: '12' },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://api.kavenegar.com/v1/secret-token/sms/sendarray.json',
    );
    const form = init!.body as URLSearchParams;
    expect(JSON.parse(form.get('receptor')!)).toEqual([
      '09120000001',
      '09120000002',
    ]);
    expect(JSON.parse(form.get('sender')!)).toEqual(['30001234', '30001234']);
    expect(JSON.parse(form.get('message')!)).toEqual(['یک', 'دو']);
  });

  it('sends through SMS.ir, telling apart a number it left out', async () => {
    answers({ status: 1, message: '', data: { messageIds: [21, null] } });
    expect(await gateway.send(smsir, two)).toEqual([
      { status: 'sent', providerId: '21' },
      { status: 'failed', failure: 'number' },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.sms.ir/v1/send/likeToLike');
    expect(init!.headers).toMatchObject({ 'x-api-key': 'secret-token' });
    expect(JSON.parse(init!.body as string)).toEqual({
      lineNumber: 30001234,
      messageTexts: ['یک', 'دو'],
      mobiles: ['09120000001', '09120000002'],
      sendDateTime: null,
    });
  });

  it.each([
    [403, 'credentials'],
    [418, 'credit'],
    [412, 'line'],
    [413, 'text'],
    [414, 'rejected'],
  ])(
    'reads Kavenegar’s %i as «%s», and nothing sent',
    async (code, failure) => {
      kave(code);
      expect(await gateway.send(kavenegar, two)).toEqual([
        { status: 'failed', failure },
        { status: 'failed', failure },
      ]);
    },
  );

  it('says a message was not sent only when that is sure', async () => {
    breaks('ENOTFOUND');
    expect((await gateway.send(smsir, two))[0]).toEqual({
      status: 'failed',
      failure: 'unreachable',
    });
    // Cut off after the request went, broken down, or a page that is not theirs.
    const unsure = { status: 'unknown', failure: 'no_answer' };
    breaks('ECONNRESET');
    expect((await gateway.send(smsir, two))[0]).toEqual(unsure);
    fetchMock.mockRejectedValue(new DOMException('timeout', 'TimeoutError'));
    expect((await gateway.send(smsir, two))[0]).toEqual(unsure);
    kave(500);
    expect((await gateway.send(kavenegar, two))[0]).toEqual(unsure);
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));
    expect((await gateway.send(kavenegar, two))[0]).toEqual(unsure);
  });

  it('takes SMS.ir’s message numbers as sent, whatever status comes with them', async () => {
    answers({ status: 200, message: '', data: { messageIds: [31, 32] } });
    expect(await gateway.send(smsir, two)).toEqual([
      { status: 'sent', providerId: '31' },
      { status: 'sent', providerId: '32' },
    ]);
    answers({ status: 104, message: '', data: null });
    expect((await gateway.send(smsir, two))[0]).toEqual({
      status: 'failed',
      failure: 'rejected',
    });
  });

  it('tries a token without sending anything', async () => {
    kave(200, { remaincredit: 1 });
    expect(await gateway.check(kavenegar)).toBeNull();
    // What each provider really answers to a token that is not one.
    kave(404);
    expect(await gateway.check(kavenegar)).toBe('credentials');
    answers({ data: null, status: 10, message: '' }, 401);
    expect(await gateway.check(smsir)).toBe('credentials');
    answers({ data: 1250, status: 1, message: '' });
    expect(await gateway.check(smsir)).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContainEqual(
      expect.stringContaining('send'),
    );
  });

  it('never logs the token, a number or a text', async () => {
    kave(418);
    await gateway.send(kavenegar, two);
    breaks('ECONNRESET');
    await gateway.send(kavenegar, two);
    const logged = JSON.stringify(warn.mock.calls);
    expect(warn).toHaveBeenCalled();
    expect(logged).not.toMatch(/secret-token|0912|یک/);
  });
});
