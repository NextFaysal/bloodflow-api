import { IsEnum } from 'class-validator';

export enum GroupJoinReviewAction {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

export class ReviewGroupJoinRequestDto {
  @IsEnum(GroupJoinReviewAction)
  action!: GroupJoinReviewAction;
}
