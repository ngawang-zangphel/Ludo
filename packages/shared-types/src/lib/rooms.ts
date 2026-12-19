import { GameState } from './game-state';
import { GameType, MatchStatus } from './enums';
import { SnakesLevelId } from './snakes-layout';

export const ROOM_CODE_LENGTH = 6;
export const ROOM_NAME_MIN = 2;
export const ROOM_NAME_MAX = 24;
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

export interface GuestSessionDto {
  id: string;
  name: string;
  guest: boolean;
}

export interface RoomPlayerDto {
  id: string;
  name: string;
  color: string;
  ready: boolean;
  host: boolean;
}

export interface RoomDetailDto {
  id: string;
  code: string;
  gameType: GameType.LUDO | GameType.SNAKES;
  status: MatchStatus;
  hostPlayerId: string;
  players: RoomPlayerDto[];
  maxPlayers: number;
  snakesLevelId: SnakesLevelId | null;
  gameState: GameState | null;
  you: GuestSessionDto | null;
  seated: boolean;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface CreateRoomDto {
  name: string;
  gameType: GameType.LUDO | GameType.SNAKES;
  snakesLevelId?: SnakesLevelId;
}

export interface JoinRoomDto {
  name?: string;
}
