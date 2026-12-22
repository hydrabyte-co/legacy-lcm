import { ActivityService } from './activity.service';

describe('ActivityService.createOne result lookup (same code under several parents)', () => {
  const results = [
    { code: 'CSO', parentCode: 'CTR', isDeleted: false },
    { code: 'CSO', parentCode: 'KTT', isDeleted: false },
    { code: 'GDN', parentCode: 'NPTP', isDeleted: false },
  ];
  const make = () => {
    const activitiesRepo: any = { findOne: jest.fn(async () => null) };
    const contractsRepo: any = {
      findOne: jest.fn(async () => ({ isDeleted: false, customerCode: 'C1' })),
    };
    const resultsRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        results.find(
          (r) =>
            r.code === where.code &&
            (where.parentCode === undefined || r.parentCode === where.parentCode),
        ) || null,
      ),
    };
    const customersRepo: any = { findOne: jest.fn(async () => null) };
    const svc: any = new ActivityService(
      activitiesRepo,
      contractsRepo,
      resultsRepo,
      customersRepo,
    );
    jest
      .spyOn(Object.getPrototypeOf(ActivityService.prototype), 'createOne')
      .mockImplementation(async (d: any) => d);
    return svc as ActivityService;
  };
  const body = (code: string, parent: string): any => ({
    customerCode: 'C1',
    contractCode: 'HD1',
    resultCode: code,
    resultParentCode: parent,
    contactInfo: { phoneNumber: '0900' },
  });
  const handler: any = { staffCode: 'NV01' };

  it('accepts CSO under CTR and under KTT', async () => {
    const svc = make();
    await expect(svc.createOne(body('CSO', 'CTR'), handler)).resolves.toBeTruthy();
    await expect(svc.createOne(body('CSO', 'KTT'), handler)).resolves.toBeTruthy();
  });

  it('rejects CSO under a parent that does not own it', async () => {
    const svc = make();
    await expect(svc.createOne(body('CSO', 'PTP'), handler)).rejects.toThrow(
      /not matched/,
    );
  });

  it('rejects unknown code', async () => {
    const svc = make();
    await expect(svc.createOne(body('ZZZ', 'CTR'), handler)).rejects.toThrow(
      /not existed/,
    );
  });
});
