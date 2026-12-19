import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import {
  BroadcastStateDto,
  BulkMatchAction,
  BulkMatchActionResultDto,
  BulkUserCreateResultDto,
  ImportPlayersResultDto,
  MatchDetailDto,
  MatchResultDto,
  MatchStatus,
  MatchSummaryDto,
  ParticipantDto,
  SnakesBoardLayout,
  SnakesCustomBoardDto,
  CreateRoomDto,
  JoinRoomDto,
  RoomDetailDto,
  SnakesLevelId,
  TournamentDto,
  TournamentSnakesRulesUpdateDto,
  TournamentStatus,
  UserDto,
} from '@ludo-game/shared-types';
import { firstValueFrom } from 'rxjs';
import { httpErrorMessage } from '../../shared/format';

export interface MatchNeighbors {
  previousId: string | null;
  nextId: string | null;
  index: number;
  total: number;
}

@Injectable({ providedIn: 'root' })
export class ArenaApiService {
  private readonly http = inject(HttpClient);

  myMatches(): Promise<MatchSummaryDto[]> {
    return firstValueFrom(this.http.get<MatchSummaryDto[]>('/api/matches/mine'));
  }

  matches(filters: { tournamentId?: string; status?: MatchStatus } = {}): Promise<MatchSummaryDto[]> {
    let params = new HttpParams();
    if (filters.tournamentId) {
      params = params.set('tournamentId', filters.tournamentId);
    }
    if (filters.status) {
      params = params.set('status', filters.status);
    }
    return firstValueFrom(this.http.get<MatchSummaryDto[]>('/api/matches', { params }));
  }

  match(id: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.get<MatchDetailDto>(`/api/matches/${id}`));
  }

  neighbors(id: string): Promise<MatchNeighbors> {
    return firstValueFrom(this.http.get<MatchNeighbors>(`/api/matches/${id}/neighbors`));
  }

  result(id: string): Promise<MatchResultDto> {
    return firstValueFrom(this.http.get<MatchResultDto>(`/api/matches/${id}/result`));
  }

  createMatch(body: {
    tournamentId: string;
    round?: string;
    roundNumber?: number;
    matchNumber?: number;
    playerUserIds?: string[];
    random?: boolean;
  }): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>('/api/matches', body));
  }

  createMatchGroups(body: {
    tournamentId: string;
    round?: string;
    roundNumber?: number;
  }): Promise<MatchDetailDto[]> {
    return firstValueFrom(this.http.post<MatchDetailDto[]>('/api/matches/groups', body));
  }

  createEmptyMatches(body: {
    tournamentId: string;
    count: number;
    round?: string;
    roundNumber?: number;
  }): Promise<MatchDetailDto[]> {
    return firstValueFrom(this.http.post<MatchDetailDto[]>('/api/matches/empty', body));
  }

  updateMatch(matchId: string, body: { groupName?: string }): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.patch<MatchDetailDto>(`/api/matches/${matchId}`, body));
  }

  addPlayer(matchId: string, userId: string): Promise<MatchDetailDto> {
    return firstValueFrom(
      this.http.post<MatchDetailDto>(`/api/matches/${matchId}/players`, { userId })
    );
  }

  assignPlayers(matchId: string, playerUserIds: string[]): Promise<MatchDetailDto> {
    return firstValueFrom(
      this.http.post<MatchDetailDto>(`/api/matches/${matchId}/assign`, { playerUserIds })
    );
  }

  assignRandom(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/assign-random`, {}));
  }

  start(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/start`, {}));
  }

  markReady(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/ready`, {}));
  }

  async bulkMatches(action: BulkMatchAction, matchIds: string[]): Promise<BulkMatchActionResultDto> {
    try {
      return await firstValueFrom(
        this.http.post<BulkMatchActionResultDto>('/api/matches/bulk', { action, matchIds })
      );
    } catch (error) {
      if (!this.isMissingRoute(error)) {
        throw error;
      }
      return this.bulkMatchesOneByOne(action, matchIds);
    }
  }

  private async bulkMatchesOneByOne(
    action: BulkMatchAction,
    matchIds: string[]
  ): Promise<BulkMatchActionResultDto> {
    const ok: string[] = [];
    const failed: BulkMatchActionResultDto['failed'] = [];
    for (const matchId of matchIds) {
      try {
        if (action === 'ready') {
          await this.markReady(matchId);
        } else if (action === 'start') {
          await this.start(matchId);
        } else if (action === 'cancel') {
          await this.cancel(matchId);
        } else {
          await this.deleteMatch(matchId);
        }
        ok.push(matchId);
      } catch (error) {
        failed.push({ matchId, reason: httpErrorMessage(error) });
      }
    }
    return { ok, failed };
  }

  removePlayer(matchId: string, userId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.delete<MatchDetailDto>(`/api/matches/${matchId}/players/${userId}`));
  }

  pause(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/pause`, {}));
  }

  resume(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/resume`, {}));
  }

  restart(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/restart`, {}));
  }

  cancel(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.post<MatchDetailDto>(`/api/matches/${matchId}/cancel`, {}));
  }

  deleteMatch(matchId: string): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`/api/matches/${matchId}`));
  }

  broadcast(matchId: string): Promise<{ matchId: string | null }> {
    return firstValueFrom(
      this.http.post<{ matchId: string | null }>(`/api/matches/${matchId}/broadcast`, {})
    );
  }

  stopBroadcast(): Promise<{ matchId: null }> {
    return firstValueFrom(this.http.delete<{ matchId: null }>('/api/broadcast'));
  }

  currentBroadcast(): Promise<BroadcastStateDto> {
    return firstValueFrom(this.http.get<BroadcastStateDto>('/api/broadcast'));
  }

  setBroadcastView(view3d: boolean): Promise<{ view3d: boolean }> {
    return firstValueFrom(this.http.patch<{ view3d: boolean }>('/api/broadcast/view', { view3d }));
  }

  setBroadcastLock(lockSpectators: boolean): Promise<{ lockSpectators: boolean }> {
    return firstValueFrom(
      this.http.patch<{ lockSpectators: boolean }>('/api/broadcast/lock', { lockSpectators })
    );
  }

  watchBroadcastMatch(matchId: string): Promise<MatchDetailDto> {
    return firstValueFrom(this.http.get<MatchDetailDto>(`/api/broadcast/watch/${matchId}`));
  }

  tournaments(): Promise<TournamentDto[]> {
    return firstValueFrom(this.http.get<TournamentDto[]>('/api/tournaments'));
  }

  tournament(id: string): Promise<TournamentDto> {
    return firstValueFrom(this.http.get<TournamentDto>(`/api/tournaments/${id}`));
  }

  createTournament(
    name: string,
    rounds?: Array<{ name: string; number: number }>,
    gameType?: string,
    snakesLevelId?: string,
    snakesLayout?: { snakes: Array<{ from: number; to: number }>; ladders: Array<{ from: number; to: number }> },
    marriageDeckCount?: number,
    snakesWinnerCap?: number
  ): Promise<TournamentDto> {
    return firstValueFrom(
      this.http.post<TournamentDto>('/api/tournaments', {
        name,
        rounds,
        gameType,
        snakesLevelId,
        snakesLayout,
        marriageDeckCount,
        snakesWinnerCap,
      })
    );
  }

  setTournamentStatus(id: string, status: TournamentStatus): Promise<TournamentDto> {
    return firstValueFrom(
      this.http.patch<TournamentDto>(`/api/tournaments/${id}/status`, { status })
    );
  }

  renameTournament(id: string, name: string): Promise<TournamentDto> {
    return firstValueFrom(
      this.http.patch<TournamentDto>(`/api/tournaments/${id}/name`, { name })
    );
  }

  duplicateTournament(id: string): Promise<TournamentDto> {
    return firstValueFrom(this.http.post<TournamentDto>(`/api/tournaments/${id}/duplicate`, {}));
  }

  updateTournamentSnakesRules(
    id: string,
    body: {
      snakesLevelId?: SnakesLevelId;
      snakesLayout?: SnakesBoardLayout;
      winnerCap?: number;
    }
  ): Promise<TournamentSnakesRulesUpdateDto> {
    return firstValueFrom(
      this.http.patch<TournamentSnakesRulesUpdateDto>(`/api/tournaments/${id}/snakes-rules`, body)
    );
  }

  deleteTournament(id: string): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`/api/tournaments/${id}`));
  }

  snakesBoards(): Promise<SnakesCustomBoardDto[]> {
    return firstValueFrom(this.http.get<SnakesCustomBoardDto[]>('/api/snakes-boards'));
  }

  createSnakesBoard(name: string, layout: SnakesBoardLayout): Promise<SnakesCustomBoardDto> {
    return firstValueFrom(
      this.http.post<SnakesCustomBoardDto>('/api/snakes-boards', { name, layout })
    );
  }

  updateSnakesBoard(
    id: string,
    name: string,
    layout: SnakesBoardLayout
  ): Promise<SnakesCustomBoardDto> {
    return firstValueFrom(
      this.http.patch<SnakesCustomBoardDto>(`/api/snakes-boards/${id}`, { name, layout })
    );
  }

  deleteSnakesBoard(id: string): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`/api/snakes-boards/${id}`));
  }

  participants(tournamentId: string): Promise<ParticipantDto[]> {
    return firstValueFrom(
      this.http.get<ParticipantDto[]>(`/api/tournaments/${tournamentId}/participants`)
    );
  }

  register(tournamentId: string, userId: string): Promise<ParticipantDto> {
    return firstValueFrom(
      this.http.post<ParticipantDto>(`/api/tournaments/${tournamentId}/participants`, { userId })
    );
  }

  advance(tournamentId: string, roundNumber: number): Promise<{ ok: true }> {
    return firstValueFrom(
      this.http.post<{ ok: true }>(`/api/tournaments/${tournamentId}/rounds/${roundNumber}/advance`, {})
    );
  }

  importPlayers(
    tournamentId: string,
    body: { userIds: string[]; seat?: boolean; roundNumber?: number }
  ): Promise<ImportPlayersResultDto> {
    return firstValueFrom(
      this.http.post<ImportPlayersResultDto>(`/api/tournaments/${tournamentId}/import-players`, body)
    );
  }

  users(): Promise<UserDto[]> {
    return firstValueFrom(this.http.get<UserDto[]>('/api/users'));
  }

  createUser(body: {
    email: string;
    name: string;
    password: string;
    role?: string;
  }): Promise<UserDto> {
    return firstValueFrom(this.http.post<UserDto>('/api/users', body));
  }

  async createUsersBulk(body: {
    password: string;
    role?: string;
    users: Array<{ name: string; email: string }>;
  }): Promise<BulkUserCreateResultDto> {
    try {
      return await firstValueFrom(this.http.post<BulkUserCreateResultDto>('/api/users/bulk', body));
    } catch (error) {
      if (!this.isMissingRoute(error)) {
        throw error;
      }
      return this.createUsersOneByOne(body);
    }
  }

  private async createUsersOneByOne(body: {
    password: string;
    role?: string;
    users: Array<{ name: string; email: string }>;
  }): Promise<BulkUserCreateResultDto> {
    const created: UserDto[] = [];
    const failed: BulkUserCreateResultDto['failed'] = [];
    for (const [index, row] of body.users.entries()) {
      try {
        created.push(
          await this.createUser({
            name: row.name,
            email: row.email,
            password: body.password,
            role: body.role,
          })
        );
      } catch (error) {
        failed.push({
          row: index + 2,
          name: row.name,
          email: row.email,
          reason: httpErrorMessage(error),
        });
      }
    }
    return { created, failed };
  }

  private isMissingRoute(error: unknown): boolean {
    return error instanceof HttpErrorResponse && (error.status === 404 || error.status === 405);
  }

  updateUser(
    id: string,
    body: { email?: string; name?: string; password?: string; role?: string }
  ): Promise<UserDto> {
    return firstValueFrom(this.http.patch<UserDto>(`/api/users/${id}`, body));
  }

  deleteUser(id: string): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`/api/users/${id}`));
  }

  createRoom(body: CreateRoomDto): Promise<RoomDetailDto> {
    return firstValueFrom(this.http.post<RoomDetailDto>('/api/rooms', body));
  }

  roomByCode(code: string): Promise<RoomDetailDto> {
    return firstValueFrom(this.http.get<RoomDetailDto>(`/api/rooms/code/${encodeURIComponent(code)}`));
  }

  joinRoom(code: string, body: JoinRoomDto = {}): Promise<RoomDetailDto> {
    return firstValueFrom(
      this.http.post<RoomDetailDto>(`/api/rooms/code/${encodeURIComponent(code)}/join`, body)
    );
  }

  startRoom(code: string): Promise<RoomDetailDto> {
    return firstValueFrom(
      this.http.post<RoomDetailDto>(`/api/rooms/code/${encodeURIComponent(code)}/start`, {})
    );
  }

  leaveRoom(code: string): Promise<RoomDetailDto> {
    return firstValueFrom(
      this.http.post<RoomDetailDto>(`/api/rooms/code/${encodeURIComponent(code)}/leave`, {})
    );
  }
}
