import { ActivitiesController } from './activity.controller';

describe('ActivitiesController basic-auth staffCode/orgId', () => {
  const makeCtrl = () => {
    const service: any = {
      createOne: jest.fn(async (d: any) => d),
      updateOne: jest.fn(async (_id: any, d: any) => d),
    };
    return { service, ctrl: new ActivitiesController(service as any) };
  };

  it('POST basic auth: orgId/staffCode from body go to handler', async () => {
    const { ctrl, service } = makeCtrl();
    const req: any = { user: { appId: 'app', orgId: 'hdr', userId: '' } };
    await ctrl.createOne({ orgId: 'org1', staffCode: 'NV01' } as any, req);
    const [data, handler] = service.createOne.mock.calls[0];
    expect(handler.orgId).toBe('org1');
    expect(handler.staffCode).toBe('NV01');
    expect(data.orgId).toBeUndefined();
  });

  it('POST basic auth: no body orgId keeps header orgId', async () => {
    const { ctrl, service } = makeCtrl();
    const req: any = { user: { appId: 'app', orgId: 'hdr', userId: '' } };
    await ctrl.createOne({ staffCode: '' } as any, req);
    expect(service.createOne.mock.calls[0][1].orgId).toBe('hdr');
  });

  it('POST jwt: body orgId/staffCode ignored', async () => {
    const { ctrl, service } = makeCtrl();
    const req: any = {
      user: { appId: '', orgId: 'tokOrg', userId: 'u', staffCode: 'TOK' },
    };
    await ctrl.createOne({ orgId: 'evil', staffCode: 'EVIL' } as any, req);
    const handler = service.createOne.mock.calls[0][1];
    expect(handler.orgId).toBe('tokOrg');
    expect(handler.staffCode).toBe('TOK');
  });

  it('PATCH: staffCode kept for basic auth, dropped for jwt', async () => {
    const a = makeCtrl();
    await a.ctrl.updateOne(
      'x',
      { staffCode: 'NV02' } as any,
      { user: { appId: 'app' } } as any,
    );
    expect(a.service.updateOne.mock.calls[0][1].staffCode).toBe('NV02');
    const b = makeCtrl();
    await b.ctrl.updateOne(
      'x',
      { staffCode: 'NV02' } as any,
      { user: { appId: '' } } as any,
    );
    expect('staffCode' in b.service.updateOne.mock.calls[0][1]).toBe(false);
  });
});
