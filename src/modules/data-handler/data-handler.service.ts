import { ObjectId } from 'mongodb';
import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MongoRepository } from 'typeorm';
import { BaseService } from 'src/common/modules/base/base.service';
import { DataHandler } from 'src/common/modules/base/entity/data.class';
import { Activity } from '../activity/entity/activity.entity';
import { Customer } from '../customer/entity/customer.entity';
import { Result } from '../result/entity/result.entity';
import { Contract } from '../contract/entity/contract.entity';
import {
  FindManyFilter,
  FindAllResult,
} from 'src/common/modules/base/dto/find-many.dto';
import { Transaction } from '../transaction/entity/transaction.entity';
import { Reference } from '../reference/entity/reference.entity';
import { Investigation } from '../investigation/entity/investigation.entity';

@Injectable()
export class DataHandlerService {
  constructor(
    @InjectRepository(Customer)
    private readonly customersRepository: MongoRepository<Customer>,
    @InjectRepository(Contract)
    private readonly contractsRepository: MongoRepository<Contract>,
    @InjectRepository(Activity)
    private readonly activitiesRepository: MongoRepository<Activity>,
    @InjectRepository(Transaction)
    private readonly transactionsRepository: MongoRepository<Transaction>,
    @InjectRepository(Reference)
    private readonly referencesRepository: MongoRepository<Reference>,
    @InjectRepository(Investigation)
    private readonly investigationsRepository: MongoRepository<Investigation>,
  ) {}

  private static running = false;

  // Starts the customer-data job in the background (one run at a time per process) and returns immediately.
  async startProcessCustomerData(
    handler: DataHandler,
    options: { dryRun: boolean; limit: number },
  ): Promise<any> {
    if (DataHandlerService.running) {
      return { status: 'already-running' };
    }
    DataHandlerService.running = true;
    const runId = new Date().toISOString();
    this.processCustomerData(handler, options, runId)
      .catch((err) =>
        console.log(`[customer-job ${runId}] FAILED: ${err && err.message}`),
      )
      .finally(() => {
        DataHandlerService.running = false;
      });
    return { status: 'started', runId, ...options };
  }

  // Streams active customers with a cursor and processes them in chunks (no full load into memory).
  // Env (optional): CUSTOMER_JOB_CHUNK (default 200), CUSTOMER_JOB_MAX_RSS_MB (default 700; the job stops gracefully above it).
  async processCustomerData(
    handler: DataHandler,
    options: { dryRun: boolean; limit: number } = { dryRun: false, limit: 0 },
    runId = new Date().toISOString(),
  ): Promise<any> {
    const started = Date.now();
    const chunkSize = parseInt(process.env.CUSTOMER_JOB_CHUNK || '200', 10);
    const maxRssMb = parseInt(process.env.CUSTOMER_JOB_MAX_RSS_MB || '700', 10);
    const tag = `[customer-job ${runId}]`;
    const now = new Date();
    const fdom = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
    const total = await this.customersRepository.count({
      status: 'active',
    } as any);
    const target = options.limit > 0 ? Math.min(options.limit, total) : total;
    console.log(
      `${tag} start total=${total} target=${target} chunk=${chunkSize} dryRun=${options.dryRun}`,
    );
    const cursor = this.customersRepository
      .createCursor({ status: 'active' } as any)
      .project({
        code: 1,
        callStaffCode: 1,
        lastActivity: 1,
        lastPaidDate: 1,
      })
      .sort({ _id: 1 })
      .batchSize(chunkSize);
    const summary: any = {
      processed: 0,
      updated: 0,
      errors: 0,
      aborted: '',
    };
    let chunk: any[] = [];
    let chunkNo = 0;
    const flush = async () => {
      if (chunk.length === 0) {
        return;
      }
      chunkNo++;
      const docs = chunk;
      chunk = [];
      try {
        summary.updated += await this.processChunk(docs, fdom, options.dryRun);
      } catch (err) {
        summary.errors++;
        console.log(`${tag} chunk ${chunkNo} FAILED: ${err && err.message}`);
      }
      summary.processed += docs.length;
      const rssMb = Math.round(process.memoryUsage().rss / 1048576);
      console.log(
        `${tag} chunk=${chunkNo} processed=${
          summary.processed
        }/${target} updated=${summary.updated} errors=${
          summary.errors
        } rssMB=${rssMb} elapsedS=${Math.round((Date.now() - started) / 1000)}`,
      );
      if (rssMb > maxRssMb) {
        summary.aborted = `rss ${rssMb}MB > ${maxRssMb}MB`;
      } else if (summary.errors >= 10) {
        summary.aborted = 'too many chunk errors';
      }
      await new Promise((resolve) => setImmediate(resolve));
    };
    try {
      while (!summary.aborted && summary.processed + chunk.length < target) {
        const doc = await cursor.next();
        if (!doc) {
          break;
        }
        chunk.push(doc);
        if (chunk.length >= chunkSize) {
          await flush();
        }
      }
      if (!summary.aborted) {
        await flush();
      }
    } finally {
      await cursor.close();
    }
    summary.elapsedS = Math.round((Date.now() - started) / 1000);
    console.log(`${tag} DONE ${JSON.stringify(summary)}`);
    return summary;
  }

  private async processChunk(
    docs: any[],
    fdom: Date,
    dryRun: boolean,
  ): Promise<number> {
    const codes = docs.map((d) => d.code).filter((c) => !!c);
    const contracts: Contract[] = await this.contractsRepository.find({
      where: { customerCode: { $in: codes }, status: 'active' } as any,
    });
    const activities: Activity[] = await this.activitiesRepository.find({
      where: { customerCode: { $in: codes }, performAt: { $gt: fdom } } as any,
    });
    const contractsBy = new Map<string, Contract[]>();
    for (const c of contracts) {
      const list = contractsBy.get(c.customerCode) || [];
      list.push(c);
      contractsBy.set(c.customerCode, list);
    }
    const activitiesBy = new Map<string, Activity[]>();
    for (const a of activities) {
      const list = activitiesBy.get(a.customerCode) || [];
      list.push(a);
      activitiesBy.set(a.customerCode, list);
    }
    const ops: any[] = [];
    for (const doc of docs) {
      const newData = this.buildCustomerData(
        doc,
        contractsBy.get(doc.code) || [],
        activitiesBy.get(doc.code) || [],
      );
      ops.push({
        updateOne: { filter: { _id: doc._id }, update: { $set: newData } },
      });
    }
    if (dryRun || ops.length === 0) {
      return 0;
    }
    const result: any = await this.customersRepository.bulkWrite(ops, {
      ordered: false,
    });
    return (result && (result.modifiedCount ?? result.nModified)) || 0;
  }

  // Pure function: computes the derived fields of one customer from its active contracts and this month's activities.
  buildCustomerData(
    customer: any,
    contracts: Contract[],
    activities: Activity[],
  ): any {
    const newData: any = {
      acim: activities.length,
      tpaim: 0,
      tpafpim: 0,
      rcim: [],
      tbim: 0,
      lovdd: 0,
      contractCodes: [],
      sols: [],
    };
    let bestPaid: Date | null = customer.lastPaidDate
      ? new Date(customer.lastPaidDate)
      : null;
    for (const contract of contracts) {
      if (contract.lastPaymentDate) {
        const paid = new Date(contract.lastPaymentDate);
        if (!bestPaid || paid.getTime() > bestPaid.getTime()) {
          bestPaid = paid;
          newData.lastPaidDate = contract.lastPaymentDate;
          newData.lastPaidAmount = contract.lastPaymentAmount;
        }
      }
      if (contract.totalPaymentAmount) {
        newData.tpaim += contract.totalPaymentAmount;
      }
      if (contract.totalPaymentAmountFromPartner) {
        newData.tpafpim += contract.totalPaymentAmountFromPartner;
      }
      if (contract.totalBalance) {
        newData.tbim += contract.totalBalance;
      }
      if (contract.ovdDays && contract.ovdDays > newData.lovdd) {
        newData.lovdd = contract.ovdDays;
      }
      if (newData.contractCodes.indexOf(contract.code) < 0) {
        newData.contractCodes.push(contract.code);
      }
      if (newData.sols.indexOf(contract.statusOfLoan) < 0) {
        newData.sols.push(contract.statusOfLoan);
      }
    }
    let newest: Activity | null = null;
    for (const activity of activities) {
      if (
        activity.resultCode &&
        newData.rcim.indexOf(activity.resultCode) < 0
      ) {
        newData.rcim.push(activity.resultCode);
      }
      if (
        !newest ||
        new Date(activity.performAt).getTime() >
          new Date(newest.performAt).getTime()
      ) {
        newest = activity;
      }
    }
    // lastActivity: set when missing (undefined or null) or when this month's newest activity is more recent.
    const current = customer.lastActivity;
    if (
      newest &&
      (!current ||
        !current.performAt ||
        new Date(newest.performAt).getTime() >
          new Date(current.performAt).getTime())
    ) {
      newData.lastActivity = {
        id: newest.id,
        resultCode: newest.resultCode,
        resultParentCode: newest.resultParentCode,
        ptpAmount: newest.ptpAmount,
        ptpDate: newest.ptpDate,
        performAt: newest.performAt,
      };
    }
    return newData;
  }

  async queryContacts(query: any, handler: DataHandler): Promise<any[]> {
    const contacts: {
      customer: {
        id: string;
        code: string;
        fullname: string;
        phonenumber: string;
      };
      type: string;
      fullname: string;
      phonenumber: string;
    }[] = [];
    if (query.phone) {
      const phoneRegex = /^0[1-9][0-9]+$/;
      if (phoneRegex.test(query.phone)) {
        const customers = await this.customersRepository.find({
          where: {
            $or: [{ mobileNumber: query.phone }, { officeNumber: query.phone }],
          },
        });
        if (customers && customers.length > 0) {
          for (let i = 0; i < customers.length; i++) {
            const customer = customers[i];
            contacts.push({
              customer: {
                id: customer.id.toString(),
                code: customer.code,
                fullname: customer.fullname,
                phonenumber: customer.mobileNumber,
              },
              type: 'customer',
              fullname: customer.fullname,
              phonenumber: query.phone,
            });
          }
        }
        const references = await this.referencesRepository.find({
          where: {
            mobileNumber: query.phone,
          },
        });
        if (references && references.length > 0) {
          for (let i = 0; i < references.length; i++) {
            const reference = references[i];
            const customer = await this.customersRepository.findOneBy({
              code: reference.customerCode,
            });
            if (customer) {
              contacts.push({
                customer: {
                  id: customer.id.toString(),
                  code: customer.code,
                  fullname: customer.fullname,
                  phonenumber: customer.mobileNumber,
                },
                type: reference.relationCode,
                fullname: reference.fullname,
                phonenumber: query.phone,
              });
            }
          }
        }
        const investigations = await this.investigationsRepository.find({
          where: {
            typeCode: 'phone-number',
            value: query.phone,
          },
        });
        if (investigations && investigations.length > 0) {
          for (let i = 0; i < investigations.length; i++) {
            const investigation = investigations[i];
            const customer = await this.customersRepository.findOneBy({
              code: investigation.customerCode,
            });
            if (customer) {
              contacts.push({
                customer: {
                  id: customer.id.toString(),
                  code: customer.code,
                  fullname: customer.fullname,
                  phonenumber: customer.mobileNumber,
                },
                type: 'investigation',
                fullname: investigation.note,
                phonenumber: query.phone,
              });
            }
          }
        }
      }
    }

    return contacts;
  }
}
