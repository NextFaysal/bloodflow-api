import { IsEnum } from 'class-validator';

export enum FriendResponseAction {
  ACCEPT = 'ACCEPT',
  DECLINE = 'DECLINE',
}

export class RespondFriendRequestDto {
  @IsEnum(FriendResponseAction)
  action!: FriendResponseAction;
}
