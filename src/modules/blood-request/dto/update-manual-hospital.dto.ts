import { IsString, Length } from 'class-validator';

export class UpdateManualHospitalDto {
  @IsString()
  @Length(2, 160)
  hospitalName!: string;
}
