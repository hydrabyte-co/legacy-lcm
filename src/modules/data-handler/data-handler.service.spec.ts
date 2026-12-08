import { DataHandlerService } from './data-handler.service';
import { CronOrAuthGuard } from './cron-or-auth.guard';
import { Reflector } from '@nestjs/core';

describe('DataHandlerService.buildCustomerData (CR-0013)', () => {
  const svc = new DataHandlerService(
    null as any,
    null as any,
    null as any,
    null as any,
    null as any,
    null as any,
  );
  const d = (s: string) => new Date(s);

  it('derives contractCodes, sols, balances, rcim, acim', () => {
    const r = svc.buildCustomerData(
      { code: 'C1' },
      [
        {
          code: 'H1',
          statusOfLoan: 'WO',
          totalBalance: 10,
          totalPaymentAmount: 5,
          ovdDays: 30,
        },
        { code: 'H2', statusOfLoan: 'NON_WO', totalBalance: 7, ovdDays: 90 },
        { code: 'H1', statusOfLoan: 'WO' },
      ] as any,
      [
        { resultCode: 'KNM', performAt: d('2026-12-02'), id: 'a1' },
        { resultCode: 'ATC', performAt: d('2026-12-05'), id: 'a2' },
        { resultCode: 'KNM', performAt: d('2026-12-03'), id: 'a3' },
      ] as any,
    );
    expect(r.contractCodes).toEqual(['H1', 'H2']);
    expect(r.sols).toEqual(['WO', 'NON_WO']);
    expect(r.tbim).toBe(17);
    expect(r.tpaim).toBe(5);
    expect(r.lovdd).toBe(90);
    expect(r.acim).toBe(3);
    expect(r.rcim.sort()).toEqual(['ATC', 'KNM']);
    expect(r.lastActivity.id).toBe('a2'); // newest by performAt, not last in list
  });

  it('sets lastActivity when it is null, keeps it when existing one is newer', () => {
    const acts = [
      { resultCode: 'ATC', performAt: d('2026-12-05'), id: 'n' },
    ] as any;
    expect(
      svc.buildCustomerData({ lastActivity: null }, [], acts).lastActivity.id,
    ).toBe('n');
    expect(
      svc.buildCustomerData({ lastActivity: undefined }, [], acts).lastActivity
        .id,
    ).toBe('n');
    expect(
      svc.buildCustomerData(
        { lastActivity: { performAt: d('2026-12-07') } },
        [],
        acts,
      ).lastActivity,
    ).toBeUndefined();
    expect(
      svc.buildCustomerData(
        { lastActivity: { performAt: d('2026-12-01') } },
        [],
        acts,
      ).lastActivity.id,
    ).toBe('n');
  });

  it('lastPaidDate: takes the latest contract payment only if newer than the customer value', () => {
    const cs = [
      { code: 'H1', lastPaymentDate: d('2026-11-01'), lastPaymentAmount: 1 },
      { code: 'H2', lastPaymentDate: d('2026-12-01'), lastPaymentAmount: 2 },
    ] as any;
    const a = svc.buildCustomerData({}, cs, []);
    expect(a.lastPaidAmount).toBe(2);
    expect(
      svc.buildCustomerData({ lastPaidDate: d('2026-12-02') }, cs, [])
        .lastPaidDate,
    ).toBeUndefined();
  });
});

describe('CronOrAuthGuard', () => {
  const ctx = (headers: any) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) } as any);
  afterEach(() => delete process.env.CRON_INTERNAL_KEY);

  it('accepts the internal key', async () => {
    process.env.CRON_INTERNAL_KEY = 'k'.repeat(24);
    const g = new CronOrAuthGuard(new Reflector());
    await expect(
      g.canActivate(ctx({ 'x-cron-key': 'k'.repeat(24) })),
    ).resolves.toBe(true);
  });
  it('rejects a wrong key and a key when env is unset (falls back to JWT, which fails without a token)', async () => {
    const g = new CronOrAuthGuard(new Reflector());
    await expect(
      g.canActivate(ctx({ 'x-cron-key': 'x'.repeat(24) })),
    ).rejects.toBeDefined();
    process.env.CRON_INTERNAL_KEY = 'k'.repeat(24);
    await expect(
      g.canActivate(ctx({ 'x-cron-key': 'wrong' })),
    ).rejects.toBeDefined();
  });
});
