import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from 'src/common/guards/auth/auth.guard';
import { RolesGuard } from 'src/common/guards/auth/roles.guard';
import {
  ServiceInfo,
  ControllerInfo,
} from 'src/common/decorators/service-info';
import { DataHandlerService } from './data-handler.service';
import { CronOrAuthGuard } from './cron-or-auth.guard';
import { DataHandler } from 'src/common/modules/base/entity/data.class';
import { Services } from 'src/common/enums/services';
import { Resources } from 'src/common/enums/resources';

@ServiceInfo(Services.LCM)
@ControllerInfo(Resources.LCM_DataHandler)
@Controller(Resources.LCM_DataHandler)
export class DataHandlerController {
  constructor(private readonly dataHandlerService: DataHandlerService) {}

  // Starts the job in the background and returns at once (202). Protected: X-Cron-Key (env CRON_INTERNAL_KEY) or an authenticated user.
  // Optional query: dryRun=true (compute and log only, no writes), limit=N (only the first N customers).
  @Post('/process-customer-data')
  @HttpCode(202)
  @UseGuards(CronOrAuthGuard)
  async processCustomerData(@Query() query, @Req() req): Promise<any> {
    const handler = req.user || new DataHandler();
    return await this.dataHandlerService.startProcessCustomerData(handler, {
      dryRun: query?.dryRun === 'true',
      limit: parseInt(query?.limit || '0', 10) || 0,
    });
  }

  @Post('/query-contacts')
  @UseGuards(AuthGuard, RolesGuard)
  async findContacts(@Query() query, @Req() req): Promise<any[]> {
    const handler = req.user || new DataHandler();
    console.log(query);

    return await this.dataHandlerService.queryContacts(query, handler);
  }
}
