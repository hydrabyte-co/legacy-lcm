import { redactForLog } from 'src/common/utils/log-redact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const FormData = require('form-data');
import writeXlsxFile from 'write-excel-file/node';
import * as fs from 'fs';
import * as path from 'path';
import axios, { AxiosRequestConfig } from 'axios';
import { ObjectId } from 'mongodb';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MongoRepository } from 'typeorm';
import { ExportData } from './entity/export-data.entity';
import { BaseService } from 'src/common/modules/base/base.service';
import { DataHandler } from 'src/common/modules/base/entity/data.class';
import { CreateExportDataData } from './dto/create.dto';
import {
  ExportData_FromDocuments,
  ExportData_OutputFileType,
  ExportData_Status,
} from './enum/export-data.enum';
import { readSheetNames } from 'read-excel-file/node';
import readXlsxFile from 'read-excel-file/node';
import { getTypeOf } from 'src/common/utils/object-helper';
import { Customer } from '../customer/entity/customer.entity';
import { replaceRegexPatternFromString } from 'src/common/utils/string-helper';
import { Contract } from '../contract/entity/contract.entity';
import { Transaction } from '../transaction/entity/transaction.entity';
import { Reference } from '../reference/entity/reference.entity';
import { Investigation } from '../investigation/entity/investigation.entity';
import { Activity } from '../activity/entity/activity.entity';
import { downloadFile } from 'src/common/utils/web-helper';
import { Services } from 'src/common/enums/services';
import { ClientProxy } from '@nestjs/microservices';
import { CustomerStatus } from '../customer/enum/customer.enum';
import { ContractStatus } from '../contract/enum/contract.enum';
import { ActivityTypeCode, RelationCode } from '../activity/enum/activity.enum';
import {
  activityTypes,
  investigationTypes,
  relations,
} from 'src/constants/service';
import {
  FindManyFilter,
  FindAllResult,
} from 'src/common/modules/base/dto/find-many.dto';
import {
  ActivitiesToExcelSchema,
  CustomersToExcelSchema,
  OutboundCallsToExcelSchema,
} from './constant/export-data.constant';
import { Roles } from 'src/common/enums/roles';

@Injectable()
export class ExportDataService extends BaseService<ExportData> {
  private _customersRepo: MongoRepository<Customer>;
  private _contractsRepo: MongoRepository<Contract>;
  private _transactionsRepo: MongoRepository<Transaction>;
  private _referencesRepo: MongoRepository<Reference>;
  private _investigationsRepo: MongoRepository<Investigation>;
  private _activitiesRepo: MongoRepository<Activity>;
  constructor(
    @InjectRepository(ExportData)
    private readonly exportDatasRepository: MongoRepository<ExportData>,
    @InjectRepository(Customer)
    private readonly customersRepository: MongoRepository<Customer>,
    @InjectRepository(Contract)
    private readonly contractsRepository: MongoRepository<Contract>,
    @InjectRepository(Transaction)
    private readonly transactionsRepository: MongoRepository<Transaction>,
    @InjectRepository(Reference)
    private readonly referencesRepository: MongoRepository<Reference>,
    @InjectRepository(Investigation)
    private readonly investigationsRepository: MongoRepository<Investigation>,
    @InjectRepository(Activity)
    private readonly activitiesRepository: MongoRepository<Activity>,
    @Inject(Services.LCM) private client: ClientProxy,
  ) {
    super(exportDatasRepository);
    this._customersRepo = customersRepository;
    this._contractsRepo = contractsRepository;
    this._transactionsRepo = transactionsRepository;
    this._referencesRepo = referencesRepository;
    this._investigationsRepo = investigationsRepository;
    this._activitiesRepo = activitiesRepository;
  }

  async findManyWithPaging(
    filter: FindManyFilter,
    handler: DataHandler,
  ): Promise<FindAllResult<ExportData>> {
    filter.order = { createdAt: -1 };
    if (
      handler.roles.indexOf(Roles.OrganizationOwner) >= 0 ||
      handler.roles.indexOf(Roles.OrganizationAdmin) >= 0
    ) {
      filter.where = {};
    } else {
      filter.where['createdBy.userId'] = handler.userId;
    }
    return await super.findManyWithPaging(filter, handler);
  }

  async createOne(
    data: CreateExportDataData,
    handler: DataHandler,
  ): Promise<any> {
    const exportData = new ExportData();
    exportData.note = data.note;
    exportData.datasources = data.datasources;
    exportData.outputFileType = data.outputFileType;
    exportData.status = ExportData_Status.Todo;
    console.log(``);
    console.log(``);
    console.log(`Create new Export Data request`, redactForLog(exportData));

    const createResult = await super.createOne(exportData, handler);
    console.log(`Emit data`, {
      exportDataId: createResult.id,
      userId: handler.userId,
    });
    const emitResult = await this.client.emit(
      'process-export-data',
      JSON.stringify({ exportDataId: createResult.id.toString(), handler }),
    );
    console.log(`-- Emit result`, emitResult);
    const subscriberResult = await emitResult.subscribe();
    console.log(`-- Subcriber result`, subscriberResult);
    return createResult;
  }

  /*   async updateOne(
    id: ObjectId,
    data: UpdateExportDataData,
    handler: DataHandler,
  ): Promise<any> {
    const currentExportData: ExportData = await super.findOne(id, handler);
    if (data.settings) {
      if (getTypeOf(data.settings.sheets) === 'array') {
        if (data.settings.sheets.length > 0) {
          for (let i = 0; i < data.settings.sheets.length; i++) {
            const sheet = data.settings.sheets[i];
            const foundSheet = currentExportData.info.sheets.find(
              (s) => s.name === sheet.name,
            );
            const isValidRule =
              ExportData_ExportRule.CloseAll === sheet.rule ||
              ExportData_ExportRule.ReplaceAll === sheet.rule ||
              ExportData_ExportRule.DeleteAll === sheet.rule;
            const isValidToTable =
              ExportData_ToTable.Activity === sheet.toTable ||
              ExportData_ToTable.Contract === sheet.toTable ||
              ExportData_ToTable.Customer === sheet.toTable ||
              ExportData_ToTable.Investigation === sheet.toTable ||
              ExportData_ToTable.Reference === sheet.toTable ||
              ExportData_ToTable.Transaction === sheet.toTable;

            if (foundSheet === undefined) {
              throw new BadRequestException({
                message: `Sheet '${sheet.name}' is not found in file!`,
              });
            }

            if (isValidRule === false) {
              throw new BadRequestException({
                message: `Export rule '${sheet.rule}' is not valid for sheet '${sheet.name}'!`,
              });
            }

            if (isValidToTable === false) {
              throw new BadRequestException({
                message: `To table '${sheet.toTable}' is not valid for sheet '${sheet.name}'!`,
              });
            }
          }
        }
      }
    }
    return super.updateOne(id, data, handler);
  } */

  async requestProcess(id: string, handler: DataHandler): Promise<any> {
    const updateResult = await super.updateOne(
      id,
      { status: ExportData_Status.Queued },
      handler,
    );

    console.log(``);
    console.log(``);
    console.log(`Request to process Export Data Id '${id}'`);
    if (updateResult) {
      const emitResult = await this.client.emit(
        'process-export-data',
        JSON.stringify({ exportDataId: id, handler }),
      );
      console.log(`-- Emit result`, emitResult);
      const subscriberResult = await emitResult.subscribe();
      console.log(`-- Subcriber result`, subscriberResult);
    }

    return updateResult;
  }

  async handleProcessExportData(data: {
    exportDataId: string;
    handler: DataHandler;
  }): Promise<any> {
    console.log(``);
    console.log(``);
    console.log(`Process Export Data request`);
    console.log(`-- Received data from message queue`, {
      exportDataId: data.exportDataId,
      userId: data.handler && data.handler.userId,
    });
    let objectId;
    let processExportDataResult;
    try {
      objectId = ObjectId.createFromHexString(data.exportDataId);
    } catch (error) {}
    if (objectId) {
      const exportData = await this.exportDatasRepository.findOneBy(
        //data.exportDataId,
        { _id: objectId },
      );
      const schemas = [];
      const sheets = [];
      const dataArray = [];

      console.log(
        `-- Export Data Request`,
        JSON.stringify(exportData, null, ' '),
      );
      if (exportData) {
        exportData.results = [];
        const updateExportDataResult = await this.exportDatasRepository.update(
          exportData.id,
          { status: ExportData_Status.InProgress },
        );

        for (let i = 0; i < exportData.datasources.length; i++) {
          const datasource = exportData.datasources[i];
          console.log(`---- Datasource`, JSON.stringify(datasource, null, ' '));
          switch (datasource.name) {
            case ExportData_FromDocuments.Customers: {
              const filter: any = {
                where: {
                  callStaffCode: '_',
                  status: 'active',
                },
                select: [
                  'code',
                  'partnerCode',
                  'callStaffCode',
                  'fieldStaffCode',
                  'priority',
                  'fullname',
                  'temporaryAddress',
                  'lastPTPActivity.ptpAmount',
                  'lastPTPActivity.ptpDate',
                  'status',
                  'contractCodes',
                ],
              };
              console.log(
                `---- Condition is ${Roles.OrganizationOwner} or ${Roles.OrganizationAdmin}`,
                data.handler.roles,
                `index of ${
                  Roles.OrganizationOwner
                } is ${data.handler.roles.indexOf(
                  Roles.OrganizationOwner,
                )}, index of ${
                  Roles.OrganizationAdmin
                } is ${data.handler.roles.indexOf(Roles.OrganizationAdmin)}`,
                data.handler.roles.indexOf(Roles.OrganizationOwner) >= 0 ||
                  data.handler.roles.indexOf(Roles.OrganizationAdmin) >= 0,
              );
              if (
                data.handler.roles.indexOf(Roles.OrganizationOwner) >= 0 ||
                data.handler.roles.indexOf(Roles.OrganizationAdmin) >= 0
              ) {
                filter.where = {
                  status: 'active',
                };
              }
              if (data.handler.roles.indexOf(Roles.OrganizationAgent) >= 0) {
                filter.where = {
                  callStaffCode: data.handler.staffCode || '_',
                  status: 'active',
                };
              }
              console.log(`------ Filter`, JSON.stringify(filter, null, ' '));
              const customers = await this.customersRepository.find(filter);
              console.log(`------ Customers`, customers.length);
              exportData.results.push({
                name: datasource.name,
                count: customers.length,
              });

              dataArray.push(customers);
              schemas.push(CustomersToExcelSchema);
              sheets.push(datasource.name);
              break;
            }
            case ExportData_FromDocuments.Activities: {
              const filter: any = {
                where: {
                  staffCode: '_',
                },
              };
              if (
                data.handler.roles.indexOf(Roles.OrganizationOwner) >= 0 ||
                data.handler.roles.indexOf(Roles.OrganizationAdmin) >= 0
              ) {
                if (datasource.where.from && datasource.where.to) {
                  const fromDate = new Date(datasource.where.from);
                  const toDate = new Date(datasource.where.to);
                  if (fromDate.getFullYear() < 2000 || toDate.getFullYear() < 2000) {
                    throw new Error(
                      `Invalid date range: from=${datasource.where.from}, to=${datasource.where.to}`,
                    );
                  }
                  filter.where = {
                    $and: [
                      { performAt: { $gte: fromDate } },
                      { performAt: { $lte: toDate } },
                    ],
                  };
                }
              }
              if (data.handler.roles.indexOf(Roles.OrganizationAgent) >= 0) {
                filter.where = {
                  staffCode: data.handler.staffCode || '_',
                };
              }
              console.log(`------ Filter`, JSON.stringify(filter, null, ' '));
              const activities = await this.activitiesRepository.find(filter);
              console.log(`------ Activities`, activities.length);
              exportData.results.push({
                name: datasource.name,
                count: activities.length,
              });

              dataArray.push(activities);
              schemas.push(ActivitiesToExcelSchema);
              sheets.push(datasource.name);
              break;
            }
            case ExportData_FromDocuments.ATCOutboundCalls:
            case ExportData_FromDocuments.MCOutboundCalls:
            case ExportData_FromDocuments.AnsweredOutboundCalls:
            case ExportData_FromDocuments.OutboundCalls: {
              const from = datasource.where?.from || '';
              const to = datasource.where?.to || '';
              let apiURL = `${process.env.VOICE_API_ROOT_URL}/calls?direction=outbound&from=${from}&to=${to}&pageSize=200000`;
              if (
                datasource.name ===
                ExportData_FromDocuments.AnsweredOutboundCalls
              ) {
                apiURL = `${process.env.VOICE_API_ROOT_URL}/calls?direction=outbound&from=${from}&to=${to}&result=answered&pageSize=200000`;
              }
              if (
                datasource.name === ExportData_FromDocuments.ATCOutboundCalls
              ) {
                apiURL = `${process.env.VOICE_API_ROOT_URL}/calls?direction=outbound&campaignId=all&from=${from}&to=${to}&pageSize=200000`;
              }
              if (
                datasource.name === ExportData_FromDocuments.MCOutboundCalls
              ) {
                apiURL = `${process.env.VOICE_API_ROOT_URL}/calls?direction=outbound&campaignId=null&from=${from}&to=${to}&pageSize=200000`;
              }

              const config: AxiosRequestConfig = {
                method: 'get',
                maxBodyLength: Infinity,
                url: apiURL,
                headers: {
                  Authorization: data.handler.accessToken,
                },
              };
              console.log(`------ Call Axios config`, config);
              const getCallsResult = await axios(config)
                .then(function (response) {
                  return {
                    error: undefined,
                    data: response.data,
                  };
                })
                .catch(function (error) {
                  console.log(error);
                  return {
                    error: {
                      code: '',
                      message: error.messaage,
                    },
                    data: undefined,
                  };
                });

              if (getCallsResult.data) {
                if (getCallsResult.data.data) {
                  const calls = getCallsResult.data.data;
                  console.log(`------ Calls`, calls.length);
                  dataArray.push(calls);
                  schemas.push(OutboundCallsToExcelSchema);
                  sheets.push(datasource.name);
                }
              }
              break;
            }

            case ExportData_FromDocuments.InboundCalls: {
              const from = datasource.where?.from || '';
              const to = datasource.where?.to || '';
              const apiURL = `${process.env.VOICE_API_ROOT_URL}/calls?direction=inbound&from=${from}&to=${to}&pageSize=90000`;
              const config: AxiosRequestConfig = {
                method: 'get',
                maxBodyLength: Infinity,
                url: apiURL,
                headers: {
                  Authorization: data.handler.accessToken,
                },
              };
              console.log(`------ Call Axios config`, config);
              const getCallsResult = await axios(config)
                .then(function (response) {
                  return {
                    error: undefined,
                    data: response.data,
                  };
                })
                .catch(function (error) {
                  console.log(error);
                  return {
                    error: {
                      code: '',
                      message: error.messaage,
                    },
                    data: undefined,
                  };
                });

              if (getCallsResult.data) {
                if (getCallsResult.data.data) {
                  const calls = getCallsResult.data.data;
                  console.log(`------ Calls`, calls.length);
                  dataArray.push(calls);
                  schemas.push(OutboundCallsToExcelSchema);
                  sheets.push(datasource.name);
                }
              }
              break;
            }
            default:
              break;
          }
        }

        let outFilePath = `./data/${exportData.id}`;
        switch (exportData.outputFileType) {
          case ExportData_OutputFileType.Excel: {
            outFilePath += '.xlsx';
            console.log(
              `---- outFilePath`,
              JSON.stringify(outFilePath, null, ' '),
            );
            // console.log(`---- Excel Schemas`, JSON.stringify(schemas, null, ' '));
            // console.log(`---- Excel sheets`, JSON.stringify(sheets, null, ' '));
            let writeFileResult;
            try {
              writeFileResult = await writeXlsxFile(dataArray, {
                schema: schemas,
                sheets: sheets,
                filePath: outFilePath,
              });
            } catch (error) {
              console.log(
                `---- Write Excel file ${outFilePath} error`,
                JSON.stringify(error, null, ' '),
              );
            }

            console.log(
              `---- Write Excel file ${outFilePath}`,
              JSON.stringify(writeFileResult, null, ' '),
            );
            break;
          }
          case ExportData_OutputFileType.CSV: {
            break;
          }
          default:
            break;
        }

        const formData = new FormData();
        formData.append('file', fs.createReadStream(outFilePath));
        formData.append('note', exportData.note);
        formData.append('tags', '["export-data"]');

        const config: AxiosRequestConfig = {
          method: 'post',
          maxBodyLength: Infinity,
          url: `${process.env.STORAGE_API_ROOT_URL}/files`,
          headers: {
            Authorization: data.handler.accessToken,
            ...formData.getHeaders(),
          },
          data: formData,
        };
        // console.log(`---- Axios config`, JSON.stringify(config, null, ' '));

        const uploadFileResult = await axios(config)
          .then(function (response) {
            return {
              error: undefined,
              data: response.data,
            };
          })
          .catch(function (error) {
            console.log(error);
            return {
              error: {
                code: '',
                message: error.messaage,
              },
              data: undefined,
            };
          });

        console.log(
          `---- Upload file result`,
          JSON.stringify(uploadFileResult, null, ' '),
        );

        if (uploadFileResult.data) {
          exportData.fileId = uploadFileResult.data.id.toString();
        }

        processExportDataResult = await this.exportDatasRepository.update(
          exportData.id,
          {
            fileId: exportData.fileId,
            status: ExportData_Status.Done,
            results: exportData.results,
          },
        );
      }
    }
    return processExportDataResult;
  }
}
