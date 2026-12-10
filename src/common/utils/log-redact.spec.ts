import { redactForLog, redactString } from './log-redact';
import { logData } from './log-helper';

describe('redactForLog (CR-0002)', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';

  it('redacts accessToken and similar keys but keeps other fields', () => {
    const r = redactForLog({
      exportDataId: 'x',
      handler: {
        userId: 'u1',
        orgId: 'o1',
        accessToken: `bearer ${jwt}`,
        roles: ['org.admin'],
      },
      headers: { authorization: 'Bearer abc.def', 'x-cron-key': 'k' },
      password: 'p',
    });
    expect(r.handler.accessToken).toBe('[REDACTED]');
    expect(r.handler.userId).toBe('u1');
    expect(r.handler.roles).toEqual(['org.admin']);
    expect(r.headers.authorization).toBe('[REDACTED]');
    expect(r.headers['x-cron-key']).toBe('[REDACTED]');
    expect(r.password).toBe('[REDACTED]');
  });
  it('masks JWT / Bearer strings anywhere and leaves normal text', () => {
    expect(redactString(`call with Bearer ${jwt} done`)).not.toContain('eyJ');
    expect(redactString(`x ${jwt} y`)).toBe('x [REDACTED] y');
    expect(redactString('plain customer text')).toBe('plain customer text');
  });
  it('handles arrays, circular refs, dates and does not mutate the input', () => {
    const d = new Date();
    const a: any = { list: [{ accessToken: 't' }], when: d };
    a.self = a;
    const r = redactForLog(a);
    expect(r.list[0].accessToken).toBe('[REDACTED]');
    expect(r.when).toBe(d);
    expect(r.self).toBe('[Circular]');
    expect(a.list[0].accessToken).toBe('t');
  });
  it('logData never prints a JWT in params', () => {
    process.env.LOGGER = '1';
    const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    logData('*', 'info', 'test', {
      handler: { accessToken: `bearer ${jwt}` },
      note: jwt,
    });
    const printed = spy.mock.calls.map((c) => c.join(' ')).join('\n');
    spy.mockRestore();
    delete process.env.LOGGER;
    expect(printed).not.toContain('eyJ');
    expect(printed).toContain('REDACTED');
  });
});
