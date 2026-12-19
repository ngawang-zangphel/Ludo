import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import {
  GameState,
  GameType,
  GuestSessionDto,
  isLudoState,
  isSnakesState,
  defaultSeatColors,
  LUDO_PLAYER_COLORS,
  MatchStatus,
  maxPlayersForGame,
  PLAYER_COLOR_ORDER,
  PlayerColor,
  resolveSnakesRules,
  ROOM_CODE_LENGTH,
  ROOM_TTL_MS,
  RoomDetailDto,
  RoomPlayerDto,
  SnakesGameState,
  SnakesLevelId,
  TurnPhase,
} from '@ludo-game/shared-types';
import {
  applyDiceRoll,
  applyMove,
  applySnakesDiceRoll,
  applySnakesMove,
  createMatchState,
  createSnakesMatchState,
  openRollWindow,
  removePlayerFromMatch,
  shouldRemoveAfterAutoTurns,
  withConsecutiveAutoTurns,
} from '@ludo-game/game-engine';
import { MatchCommandQueue } from '../matches/match-command-queue.service';
import { RealtimeService } from '../realtime/realtime.service';
import { logEvent } from '../common/logger';
import { CreateRoomBodyDto } from './dto/room.dto';
import { Room, RoomDocument, RoomPlayer } from './schemas/room.schema';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

@Injectable()
export class RoomsService implements OnModuleInit {
  private readonly autoRollTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    @InjectModel(Room.name) private readonly rooms: Model<RoomDocument>,
    private readonly queue: MatchCommandQueue,
    private readonly realtime: RealtimeService
  ) {}

  async onModuleInit(): Promise<void> {
    const live = await this.rooms.find({ status: MatchStatus.LIVE }).exec();
    for (const room of live) {
      if (!room.gameState) {
        continue;
      }
      const roomId = String(room._id);
      try {
        await this.enqueue(roomId, async () => {
          const fresh = await this.loadById(roomId);
          if (fresh.gameState) {
            await this.ensureAutoRollArmed(fresh);
          }
        });
      } catch {
        logEvent('Failed to restore room auto-roll timer', { roomId });
      }
    }
  }

  enqueue<T>(roomId: string, task: () => Promise<T>): Promise<T> {
    return this.queue.enqueue(roomId, task);
  }

  async isRoom(id: string): Promise<boolean> {
    if (!/^[a-fA-F0-9]{24}$/.test(id)) {
      return false;
    }
    return !!(await this.rooms.exists({ _id: id }).exec());
  }

  async create(actor: GuestSessionDto, dto: CreateRoomBodyDto): Promise<RoomDetailDto> {
    const gameType = dto.gameType;
    const snakesLevelId =
      gameType === GameType.SNAKES ? (dto.snakesLevelId ?? SnakesLevelId.CLASSIC) : null;
    const code = await this.allocateCode();
    const color = this.palette(gameType)[0];
    if (!color) {
      throw new BadRequestException('No seat color available');
    }
    const room = await this.rooms.create({
      code,
      gameType,
      status: MatchStatus.WAITING,
      hostPlayerId: actor.id,
      snakesLevelId,
      players: [{ id: actor.id, name: actor.name, color, ready: true }],
      gameState: null,
      startedAt: null,
      finishedAt: null,
      expiresAt: this.nextExpiry(),
    });
    logEvent('Room created', { roomId: String(room._id), code, gameType });
    return this.toDetail(room, actor);
  }

  async getByCode(code: string, actor: GuestSessionDto | null): Promise<RoomDetailDto> {
    const room = await this.loadByCode(code);
    return this.toDetail(room, actor);
  }

  async join(code: string, actor: GuestSessionDto): Promise<RoomDetailDto> {
    const existing = await this.loadByCode(code);
    return this.enqueue(String(existing._id), async () => {
      const room = await this.loadByCode(code);
      const seated = room.players.find((player) => player.id === actor.id);
      if (seated) {
        if (seated.name !== actor.name) {
          seated.name = actor.name;
          room.markModified('players');
        }
        this.touch(room);
        await room.save();
        return this.toDetail(room, actor);
      }
      if (room.status !== MatchStatus.WAITING && room.status !== MatchStatus.READY) {
        throw new BadRequestException('This room has already started');
      }
      const maxPlayers = maxPlayersForGame(room.gameType);
      if (room.players.length >= maxPlayers) {
        throw new BadRequestException(`This room is full (${maxPlayers} players)`);
      }
      const used = new Set(room.players.map((player) => player.color));
      const color = this.palette(room.gameType).find((item) => !used.has(item));
      if (!color) {
        throw new BadRequestException('No seat color left');
      }
      room.players.push({ id: actor.id, name: actor.name, color, ready: true });
      this.assignSeatColors(room);
      room.status = room.players.length >= 2 ? MatchStatus.READY : MatchStatus.WAITING;
      this.touch(room);
      await room.save();
      this.emitRoster(room);
      logEvent('Room joined', { roomId: String(room._id), code: room.code, playerId: actor.id });
      return this.toDetail(room, actor);
    });
  }

  async start(code: string, actor: GuestSessionDto): Promise<RoomDetailDto> {
    const existing = await this.loadByCode(code);
    return this.enqueue(String(existing._id), async () => {
      const room = await this.loadByCode(code);
      if (room.hostPlayerId !== actor.id) {
        throw new BadRequestException('Only the host can start this room');
      }
      if (room.status === MatchStatus.LIVE) {
        throw new BadRequestException('This room is already live');
      }
      if (room.status === MatchStatus.COMPLETED || room.status === MatchStatus.CANCELLED) {
        throw new BadRequestException('This room has already finished');
      }
      if (room.players.length < 2) {
        throw new BadRequestException('Need at least 2 players to start');
      }
      this.assignSeatColors(room);
      const roomId = String(room._id);
      const players = room.players.map((player) => ({
        id: player.id,
        userId: player.id,
        name: player.name,
        color: player.color as PlayerColor,
      }));
      let gameState: GameState;
      if (room.gameType === GameType.SNAKES) {
        gameState = createSnakesMatchState({
          matchId: roomId,
          initialConnected: true,
          rules: resolveSnakesRules({
            levelId: room.snakesLevelId ?? SnakesLevelId.CLASSIC,
            winnerCap: 1,
          }),
          players,
        });
      } else {
        gameState = createMatchState({
          matchId: roomId,
          initialConnected: true,
          players,
        });
      }
      room.gameState = gameState;
      room.status = MatchStatus.LIVE;
      room.startedAt = new Date();
      room.finishedAt = null;
      room.markModified('gameState');
      this.touch(room);
      await room.save();
      this.realtime.emitToMatch(roomId, 'match-started', {
        matchId: roomId,
        status: MatchStatus.LIVE,
      });
      this.realtime.emitToMatch(roomId, 'match-state', { matchId: roomId, state: gameState });
      this.scheduleAutoRoll(room);
      logEvent('Room started', { roomId, code: room.code });
      return this.toDetail(room, actor);
    });
  }

  async leave(code: string, actor: GuestSessionDto): Promise<RoomDetailDto> {
    const existing = await this.loadByCode(code);
    return this.enqueue(String(existing._id), async () => {
      const room = await this.loadByCode(code);
      const seated = room.players.some((player) => player.id === actor.id);
      if (!seated) {
        return this.toDetail(room, actor);
      }
      const roomId = String(room._id);
      if (!room.gameState || room.status === MatchStatus.WAITING || room.status === MatchStatus.READY) {
        room.players = room.players.filter((player) => player.id !== actor.id) as RoomPlayer[];
        this.assignSeatColors(room);
        if (room.players.length === 0) {
          room.status = MatchStatus.CANCELLED;
        } else {
          if (room.hostPlayerId === actor.id) {
            room.hostPlayerId = room.players[0]?.id ?? room.hostPlayerId;
          }
          room.status = room.players.length >= 2 ? MatchStatus.READY : MatchStatus.WAITING;
        }
        this.touch(room);
        await room.save();
        this.emitRoster(room);
        return this.toDetail(room, actor);
      }
      if (room.status === MatchStatus.LIVE && room.gameState) {
        await this.quitLiveUnlocked(room, actor.id);
        return this.toDetail(await this.loadById(roomId), actor);
      }
      await this.setConnectedUnlocked(room, actor.id, false);
      return this.toDetail(await this.loadById(roomId), actor);
    });
  }

  async getDetailById(roomId: string, actorId: string | null): Promise<RoomDetailDto> {
    const room = await this.loadById(roomId);
    const actor = actorId
      ? {
          id: actorId,
          name: room.players.find((player) => player.id === actorId)?.name ?? 'Player',
          guest: true,
        }
      : null;
    if (room.status === MatchStatus.LIVE && room.gameState) {
      await this.ensureAutoRollArmed(room);
      return this.toDetail(await this.loadById(roomId), actor);
    }
    return this.toDetail(room, actor);
  }

  async setConnected(roomId: string, playerId: string, connected: boolean): Promise<void> {
    await this.enqueue(roomId, async () => {
      const room = await this.loadById(roomId);
      await this.setConnectedUnlocked(room, playerId, connected);
    });
  }

  async rollDice(roomId: string, playerId: string, options?: { auto?: boolean }) {
    return this.enqueue(roomId, async () => {
      const room = await this.loadById(roomId);
      this.assertPlayer(room, playerId);
      if (!room.gameState || room.status !== MatchStatus.LIVE) {
        throw new BadRequestException('Room is not live');
      }
      const isAuto = options?.auto === true || this.isAutoDeadline(room.gameState);
      if (isSnakesState(room.gameState)) {
        return this.rollSnakesUnlocked(room, playerId, room.gameState, isAuto);
      }
      if (!isLudoState(room.gameState)) {
        throw new BadRequestException('Unknown game type');
      }
      const result = applyDiceRoll(room.gameState, playerId);
      let state = withConsecutiveAutoTurns(result.state, playerId, isAuto);
      await this.saveState(room, state);
      this.emit(roomId, 'dice-rolled', {
        matchId: roomId,
        playerId,
        value: state.dice.value ?? 0,
        validPieceIds: result.validPieceIds,
        state,
      });
      this.emit(roomId, 'match-state-updated', { matchId: roomId, state });

      const autoPieceId = isAuto ? result.validPieceIds[0] : undefined;
      if (autoPieceId && isLudoState(state) && state.turnPhase === TurnPhase.WAITING_FOR_MOVE) {
        const moved = applyMove(state, { playerId, pieceId: autoPieceId });
        state = moved.state;
        await this.saveState(room, state);
        this.emit(roomId, 'piece-moved', {
          matchId: roomId,
          playerId,
          pieceId: autoPieceId,
          state,
          events: moved.events,
          animation: moved.animation,
        });
        this.emit(roomId, 'match-state-updated', { matchId: roomId, state });
        this.emitFinishedIfNeeded(roomId, state);
      }

      state = await this.maybeRemoveIdlePlayer(room, playerId, state, isAuto);
      this.scheduleAutoRoll(room, state);
      return { ...result, state, validPieceIds: state.validPieceIds };
    });
  }

  async movePiece(roomId: string, playerId: string, pieceId: string) {
    return this.enqueue(roomId, async () => {
      const room = await this.loadById(roomId);
      this.assertPlayer(room, playerId);
      if (!room.gameState || room.status !== MatchStatus.LIVE) {
        throw new BadRequestException('Room is not live');
      }
      let result;
      if (isSnakesState(room.gameState)) {
        result = applySnakesMove(room.gameState, { playerId, pieceId });
      } else if (isLudoState(room.gameState)) {
        result = applyMove(room.gameState, { playerId, pieceId });
      } else {
        throw new BadRequestException('This game type does not support piece moves');
      }
      await this.saveState(room, result.state);
      this.emit(roomId, 'piece-moved', {
        matchId: roomId,
        playerId,
        pieceId,
        state: result.state,
        events: result.events,
        animation: result.animation,
      });
      this.emit(roomId, 'match-state-updated', { matchId: roomId, state: result.state });
      this.emitFinishedIfNeeded(roomId, result.state);
      this.scheduleAutoRoll(room, result.state);
      return result;
    });
  }

  private async rollSnakesUnlocked(
    room: RoomDocument,
    playerId: string,
    current: SnakesGameState,
    isAuto: boolean
  ) {
    const roomId = String(room._id);
    const rolled = applySnakesDiceRoll(current, playerId);
    let state = withConsecutiveAutoTurns(rolled.state, playerId, isAuto);
    await this.saveState(room, state);
    this.emit(roomId, 'dice-rolled', {
      matchId: roomId,
      playerId,
      value: state.dice.value ?? 0,
      validPieceIds: rolled.validPieceIds,
      state,
    });
    this.emit(roomId, 'match-state-updated', { matchId: roomId, state });

    const tokenId = rolled.validPieceIds[0];
    if (!tokenId) {
      state = await this.maybeRemoveIdlePlayer(room, playerId, state, isAuto);
      this.scheduleAutoRoll(room, state);
      return { ...rolled, state, validPieceIds: state.validPieceIds };
    }

    if (!isSnakesState(state)) {
      return { ...rolled, state, validPieceIds: rolled.validPieceIds };
    }
    const moved = applySnakesMove(state, { playerId, pieceId: tokenId });
    state = moved.state;
    await this.saveState(room, state);
    this.emit(roomId, 'piece-moved', {
      matchId: roomId,
      playerId,
      pieceId: tokenId,
      state,
      events: moved.events,
      animation: moved.animation,
    });
    this.emit(roomId, 'match-state-updated', { matchId: roomId, state });
    this.emitFinishedIfNeeded(roomId, state);
    state = await this.maybeRemoveIdlePlayer(room, playerId, state, isAuto);
    this.scheduleAutoRoll(room, state);
    return { ...moved, state };
  }

  private async maybeRemoveIdlePlayer<T extends GameState>(
    room: RoomDocument,
    playerId: string,
    state: T,
    isAuto: boolean
  ): Promise<T> {
    if (!isAuto || !shouldRemoveAfterAutoTurns(state, playerId)) {
      return state;
    }
    let result;
    try {
      result = removePlayerFromMatch(state, playerId);
    } catch {
      return state;
    }
    await this.saveState(room, result.state);
    const roomId = String(room._id);
    this.emit(roomId, 'match-state-updated', { matchId: roomId, state: result.state });
    this.emitFinishedIfNeeded(roomId, result.state);
    return result.state as T;
  }

  private async setConnectedUnlocked(
    room: RoomDocument,
    playerId: string,
    connected: boolean
  ): Promise<void> {
    if (!room.players.some((player) => player.id === playerId)) {
      return;
    }
    if (!room.gameState) {
      return;
    }
    const gameState = {
      ...room.gameState,
      players: room.gameState.players.map((player) =>
        player.id === playerId ? { ...player, connected } : player
      ),
      version: room.gameState.version + 1,
    } as GameState;
    await this.saveState(room, gameState);
    const armed = await this.ensureAutoRollArmed(room, gameState);
    const roomId = String(room._id);
    this.emit(roomId, connected ? 'player-connected' : 'player-disconnected', {
      matchId: roomId,
      playerId,
    });
    this.emit(roomId, 'match-state-updated', { matchId: roomId, state: armed });
  }

  private async ensureAutoRollArmed(room: RoomDocument, state?: GameState): Promise<GameState> {
    const current = state ?? room.gameState;
    if (!current || current.status !== MatchStatus.LIVE || current.turnPhase !== TurnPhase.WAITING_FOR_ROLL) {
      this.clearAutoRoll(String(room._id));
      return current as GameState;
    }
    const deadlineMs = current.rollDeadlineAt ? Date.parse(current.rollDeadlineAt) : Number.NaN;
    const missing = !current.rollDeadlineAt || Number.isNaN(deadlineMs);
    let next = current;
    if (missing) {
      next = openRollWindow({
        ...current,
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
      });
      await this.saveState(room, next);
    }
    this.scheduleAutoRoll(room, next);
    return next;
  }

  private scheduleAutoRoll(room: RoomDocument, state?: GameState): void {
    const roomId = String(room._id);
    this.clearAutoRoll(roomId);
    const current = state ?? room.gameState;
    if (
      !current ||
      current.status !== MatchStatus.LIVE ||
      current.turnPhase !== TurnPhase.WAITING_FOR_ROLL ||
      !current.rollDeadlineAt
    ) {
      return;
    }
    const delay = Date.parse(current.rollDeadlineAt) - Date.now();
    const playerId = current.currentPlayerId;
    const run = () => {
      this.autoRollTimers.delete(roomId);
      void this.rollDice(roomId, playerId, { auto: true }).catch(() => undefined);
    };
    if (delay <= 0) {
      run();
      return;
    }
    this.autoRollTimers.set(roomId, setTimeout(run, delay + 25));
  }

  private clearAutoRoll(roomId: string): void {
    const timer = this.autoRollTimers.get(roomId);
    if (timer) {
      clearTimeout(timer);
      this.autoRollTimers.delete(roomId);
    }
  }

  private async saveState(room: RoomDocument, state: GameState): Promise<void> {
    room.gameState = state;
    room.status = state.status;
    if (state.status === MatchStatus.COMPLETED) {
      room.finishedAt = room.finishedAt ?? new Date();
    }
    room.markModified('gameState');
    this.touch(room);
    await room.save();
  }

  private emitFinishedIfNeeded(roomId: string, state: GameState): void {
    if (state.status !== MatchStatus.COMPLETED) {
      return;
    }
    this.emit(roomId, 'match-finished', {
      matchId: roomId,
      rankings: state.rankings,
      state,
    });
  }

  private emitRoster(room: RoomDocument): void {
    const roomId = String(room._id);
    this.emit(roomId, 'player-ready', {
      matchId: roomId,
      playerId: room.hostPlayerId,
      ready: true,
      players: room.players.map((player) => this.toMatchPlayer(player, room)),
    });
  }

  private emit(
    roomId: string,
    event: Parameters<RealtimeService['emitToMatch']>[1],
    payload: unknown
  ): void {
    this.realtime.emitToMatch(roomId, event, payload);
  }

  private async loadById(roomId: string): Promise<RoomDocument> {
    const room = await this.rooms.findById(roomId).exec();
    if (!room) {
      throw new NotFoundException('Room not found');
    }
    return room;
  }

  private async loadByCode(code: string): Promise<RoomDocument> {
    const room = await this.rooms.findOne({ code: this.normalizeCode(code) }).exec();
    if (!room || room.status === MatchStatus.CANCELLED) {
      throw new NotFoundException('Room not found');
    }
    return room;
  }

  private async allocateCode(): Promise<string> {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const code = this.randomCode();
      const exists = await this.rooms.exists({ code }).exec();
      if (!exists) {
        return code;
      }
    }
    throw new BadRequestException('Could not allocate a room code');
  }

  private randomCode(): string {
    const bytes = randomBytes(ROOM_CODE_LENGTH);
    let code = '';
    for (const byte of bytes) {
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
    return code;
  }

  normalizeCode(code: string): string {
    return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private palette(gameType: GameType): PlayerColor[] {
    return gameType === GameType.SNAKES
      ? [...PLAYER_COLOR_ORDER]
      : [...LUDO_PLAYER_COLORS];
  }

  /** Two players sit opposite each other; 3+ fill the default seat order. */
  private assignSeatColors(room: RoomDocument): void {
    const colors =
      room.players.length >= 2
        ? defaultSeatColors(room.players.length)
        : this.palette(room.gameType);
    room.players.forEach((player, index) => {
      const color = colors[index];
      if (color) {
        player.color = color;
      }
    });
    room.markModified('players');
  }

  private async quitLiveUnlocked(room: RoomDocument, playerId: string): Promise<void> {
    const state = room.gameState;
    if (!state || state.status !== MatchStatus.LIVE) {
      await this.setConnectedUnlocked(room, playerId, false);
      return;
    }
    const seated = state.players.find((player) => player.id === playerId);
    if (!seated || seated.eliminated === true || seated.finishedPosition !== undefined) {
      await this.setConnectedUnlocked(room, playerId, false);
      return;
    }
    let result;
    try {
      result = removePlayerFromMatch(state, playerId);
    } catch {
      await this.setConnectedUnlocked(room, playerId, false);
      return;
    }
    await this.saveState(room, result.state);
    const roomId = String(room._id);
    this.emit(roomId, 'match-state-updated', { matchId: roomId, state: result.state });
    this.emitFinishedIfNeeded(roomId, result.state);
    this.scheduleAutoRoll(room, result.state);
    logEvent('Room player quit', { roomId, playerId, status: result.state.status });
  }

  private assertPlayer(room: RoomDocument, playerId: string): void {
    if (!room.players.some((player) => player.id === playerId)) {
      throw new BadRequestException('You are not in this room');
    }
  }

  private isAutoDeadline(state: GameState): boolean {
    if (!state.rollDeadlineAt) {
      return false;
    }
    const deadline = Date.parse(state.rollDeadlineAt);
    return Number.isFinite(deadline) && Date.now() >= deadline - 250;
  }

  private touch(room: RoomDocument): void {
    room.expiresAt = this.nextExpiry();
  }

  private nextExpiry(): Date {
    return new Date(Date.now() + ROOM_TTL_MS);
  }

  private toMatchPlayer(player: RoomPlayer, room: RoomDocument) {
    const seated = room.gameState?.players.find((entry) => entry.id === player.id);
    return {
      userId: player.id,
      name: player.name,
      color: player.color,
      ready: Boolean(player.ready),
      eliminated: seated?.eliminated === true,
      consecutiveAutoTurns: seated?.consecutiveAutoTurns ?? 0,
    };
  }

  private toDetail(room: RoomDocument, actor: GuestSessionDto | null): RoomDetailDto {
    const seated = !!actor && room.players.some((player) => player.id === actor.id);
    const players: RoomPlayerDto[] = room.players.map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      ready: Boolean(player.ready),
      host: player.id === room.hostPlayerId,
    }));
    return {
      id: String(room._id),
      code: room.code,
      gameType: room.gameType,
      status: (room.gameState?.status as MatchStatus | undefined) ?? room.status,
      hostPlayerId: room.hostPlayerId,
      players,
      maxPlayers: maxPlayersForGame(room.gameType),
      snakesLevelId: room.snakesLevelId,
      gameState: seated ? room.gameState : null,
      you: actor,
      seated,
      createdAt: room.createdAt?.toISOString() ?? new Date().toISOString(),
      updatedAt: room.updatedAt?.toISOString() ?? new Date().toISOString(),
      startedAt: room.startedAt ? room.startedAt.toISOString() : null,
      finishedAt: room.finishedAt ? room.finishedAt.toISOString() : null,
    };
  }
}
