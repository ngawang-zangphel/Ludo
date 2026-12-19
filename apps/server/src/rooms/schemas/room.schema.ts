import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes } from 'mongoose';
import { GameState, GameType, MatchStatus, SnakesLevelId } from '@ludo-game/shared-types';

@Schema({ _id: false })
export class RoomPlayer {
  @Prop({ required: true })
  id!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ required: true })
  color!: string;

  @Prop({ default: true })
  ready!: boolean;
}

@Schema({ timestamps: true })
export class Room {
  @Prop({ required: true, unique: true, uppercase: true, trim: true })
  code!: string;

  @Prop({ type: String, enum: [GameType.LUDO, GameType.SNAKES], required: true })
  gameType!: GameType.LUDO | GameType.SNAKES;

  @Prop({ type: String, required: true, enum: MatchStatus, default: MatchStatus.WAITING })
  status!: MatchStatus;

  @Prop({ required: true })
  hostPlayerId!: string;

  @Prop({ type: [RoomPlayer], default: [] })
  players!: RoomPlayer[];

  @Prop({ type: String, default: null })
  snakesLevelId!: SnakesLevelId | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  gameState!: GameState | null;

  @Prop({ type: Date, default: null })
  startedAt!: Date | null;

  @Prop({ type: Date, default: null })
  finishedAt!: Date | null;

  @Prop({ type: Date, required: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type RoomDocument = HydratedDocument<Room>;
export const RoomSchema = SchemaFactory.createForClass(Room);

RoomSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
RoomSchema.index({ 'players.id': 1, status: 1 });
