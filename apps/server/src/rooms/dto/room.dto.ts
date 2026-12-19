import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { GameType, ROOM_NAME_MAX, ROOM_NAME_MIN, SnakesLevelId } from '@ludo-game/shared-types';

export class CreateRoomBodyDto {
  @IsString()
  @MinLength(ROOM_NAME_MIN, { message: 'Enter a name between 2 and 24 characters' })
  @MaxLength(ROOM_NAME_MAX, { message: 'Enter a name between 2 and 24 characters' })
  name!: string;

  @IsIn([GameType.LUDO, GameType.SNAKES])
  gameType!: GameType.LUDO | GameType.SNAKES;

  @IsOptional()
  @IsIn([SnakesLevelId.CLASSIC, SnakesLevelId.EASY, SnakesLevelId.HARD])
  snakesLevelId?: SnakesLevelId;
}

export class JoinRoomBodyDto {
  @IsOptional()
  @IsString()
  @MinLength(ROOM_NAME_MIN, { message: 'Enter a name between 2 and 24 characters' })
  @MaxLength(ROOM_NAME_MAX, { message: 'Enter a name between 2 and 24 characters' })
  name?: string;
}
