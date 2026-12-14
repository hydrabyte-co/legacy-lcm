import { Exclude, Expose } from 'class-transformer';
import {
  IsString,
  MaxLength,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsDate,
  IsNumber,
  IsEnum,
  IsObject,
  IsDateString,
} from 'class-validator';
import {
  UpdateOneData,
  UpdateOneResult,
} from '../../../common/modules/base/dto/update-one.dto';
import { ActivityTypeCode } from '../enum/activity.enum';

export class UpdateActivityData extends UpdateOneData {
  @IsObject()
  reference: {
    [key: string]: any;
  } = {};

  @IsString()
  @IsNotEmpty()
  @MaxLength(48)
  resultCode = '';

  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  resultParentCode = '';

  @IsString()
  @IsNotEmpty()
  note = '';

  @IsDateString()
  @IsOptional()
  ptpDate;

  @IsNumber()
  @IsOptional()
  ptpAmount = 0;

  // Only honored when authenticated with basic auth (see ActivitiesController)
  @IsString()
  @IsOptional()
  @MaxLength(48)
  staffCode?: string;
}
export class UpdateActivityResult extends UpdateOneResult {
  @Expose()
  staffCode = '';

  @Expose()
  contractCode = '';

  @Expose()
  customerCode = '';

  @Expose()
  type = ActivityTypeCode.Call;

  @Expose()
  contactInfo = {};

  @Expose()
  reference = {};

  @Expose()
  resultCode = '';

  @Expose()
  resultParentCode = '';

  @Expose()
  note = '';

  @Expose()
  ptpDate;

  @Expose()
  ptpAmount;

  @Expose()
  performAt;
}
