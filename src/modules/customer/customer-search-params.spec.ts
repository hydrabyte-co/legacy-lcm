import { BadRequestException } from '@nestjs/common';
import { CustomerService } from './customer.service';

describe('CustomerService.applyContractAndActivityParams (CR-0014)', () => {
  const run = (where: any) => {
    CustomerService.applyContractAndActivityParams(where);
    return where;
  };

  it('maps contractCode to contractCodes and removes the parameter', () => {
    expect(run({ contractCode: 'HD-1' })).toEqual({ contractCodes: 'HD-1' });
  });
  it('maps lastActivityResultCode to lastActivity.resultCode', () => {
    expect(run({ lastActivityResultCode: 'KNM' })).toEqual({
      'lastActivity.resultCode': 'KNM',
    });
  });
  it('accepts several values (comma or repeated) as $in', () => {
    expect(run({ contractCode: 'A, B' })).toEqual({
      contractCodes: { $in: ['A', 'B'] },
    });
    expect(run({ lastActivityResultCode: ['KNM', 'ATC'] })).toEqual({
      'lastActivity.resultCode': { $in: ['KNM', 'ATC'] },
    });
  });
  it('ignores empty values', () => {
    expect(run({ contractCode: ' , ' })).toEqual({});
  });
  it('rejects objects (NoSQL injection such as contractCode[$ne]=x)', () => {
    expect(() => run({ contractCode: { $ne: 'x' } })).toThrow(
      BadRequestException,
    );
    expect(() => run({ lastActivityResultCode: [{ $gt: '' }] })).toThrow(
      BadRequestException,
    );
  });
  it('leaves old parameters untouched (backward compatible)', () => {
    const w = { query: 'abc', resultCode: 'KNM', status: 'active' };
    expect(run({ ...w })).toEqual(w);
  });
});
