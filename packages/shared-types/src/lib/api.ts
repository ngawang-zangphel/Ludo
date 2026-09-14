import {
  DisconnectRules,
  GameRules,
} from './rules';
import { GameState } from './game-state';
import {
  GameType,
  MatchStatus,
  ParticipantStatus,
  PlayerColor,
  TournamentStatus,
  UserRole,
} from './enums';
import { SnakesBoardLayout } from './snakes-layout';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  online?: boolean;
}

export interface BulkUserRowDto {
  name: string;
  email: string;
}

export interface BulkUserFailureDto {
  row: number;
  name: string;
  email: string;
  reason: string;
}

export interface BulkUserCreateResultDto {
  created: UserDto[];
  failed: BulkUserFailureDto[];
}

export interface SnakesCustomBoardDto {
  id: string;
  name: string;
  layout: SnakesBoardLayout;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponseDto {
  user: UserDto;
}

export interface TournamentRoundDto {
  name: string;
  number: number;
}

export interface TournamentDto {
  id: string;
  name: string;
  status: TournamentStatus;
  gameType: GameType;
  rules: GameRules;
  disconnectRules: DisconnectRules;
  rounds: TournamentRoundDto[];
  playerCount: number;
  tableCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ParticipantDto {
  id: string;
  tournamentId: string;
  userId: string;
  name: string;
  email: string;
  seed: number;
  status: ParticipantStatus;
  finalRank?: number;
}

export interface MatchPlayerDto {
  userId: string;
  name: string;
  /** Ludo/Snakes: PlayerColor. Marriage may use extended seat colors. */
  color: string;
  ready: boolean;
  eliminated?: boolean;
  consecutiveAutoTurns?: number;
}

export interface MatchSummaryDto {
  id: string;
  tournamentId: string;
  tournamentName: string;
  gameType: GameType;
  groupName: string | null;
  round: string;
  roundNumber: number;
  matchNumber: number;
  status: MatchStatus;
  players: MatchPlayerDto[];
  currentPlayerId: string | null;
  currentPlayerName: string | null;
  winnerIds: string[];
  winnerNames: string[];
  startedAt: string | null;
  finishedAt: string | null;
  durationSeconds: number | null;
  turnNumber: number;
  updatedAt: string;
}

export interface MatchDetailDto extends MatchSummaryDto {
  gameState: GameState | null;
}

export type BulkMatchAction = 'ready' | 'start' | 'cancel' | 'delete';

export interface BulkMatchFailureDto {
  matchId: string;
  reason: string;
}

export interface BulkMatchActionResultDto {
  ok: string[];
  failed: BulkMatchFailureDto[];
}

export interface TournamentSnakesRulesUpdateDto {
  tournament: TournamentDto;
  resetMatchIds: string[];
  failed: BulkMatchFailureDto[];
}

export interface ImportPlayersResultDto {
  registered: string[];
  alreadyRegistered: string[];
  seated: string[];
  leftover: Array<{ userId: string; name: string }>;
  matchIds: string[];
  failed: BulkMatchFailureDto[];
}

export interface MatchResultDto {
  id: string;
  matchId: string;
  tournamentId: string;
  rankings: Array<{ userId: string; name: string; place: number }>;
  finishedAt: string;
}

export interface BroadcastStateDto {
  matchId: string | null;
  match: MatchDetailDto | null;
  view3d: boolean;
  /** When true, public spectators can only watch the official broadcast match. */
  lockSpectators: boolean;
  /** Live/paused tables, only populated when lockSpectators is false. */
  liveMatches: MatchSummaryDto[];
}

export interface MatchListPayload {
  matches: MatchSummaryDto[];
  broadcastMatchId: string | null;
}
