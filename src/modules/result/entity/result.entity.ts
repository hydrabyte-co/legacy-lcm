import { Entity, Column, Index } from 'typeorm';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  MaxLength,
  IsDate,
  IsNumber,
} from 'class-validator';
import { Base } from '../../../common/modules/base/entity/base.entity';
import { Resources } from 'src/common/enums/resources';

@Entity(Resources.LCM_Results)
// Same code may exist under different parents (e.g. CSO under CTR and KTT).
// Unique index {owner.orgId, parentCode, code} (uq_org_parent_code) is created manually
// in MongoDB (synchronize=false; a nested-path @Index breaks TypeORM metadata): see CR-20261222.
export class Result extends Base {
  @Column()
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  code = '';

  @Column()
  @IsString()
  @MaxLength(24)
  parentCode = '';

  @Column()
  @IsNumber()
  index = 0;

  @Column()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name = '';

  @Column()
  @IsString()
  @IsNotEmpty()
  note = '';

  @Column()
  @IsBoolean()
  @IsNotEmpty()
  isActive = false;

  @Column()
  @IsBoolean()
  @IsNotEmpty()
  isSelectable = true;
}
