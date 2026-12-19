import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import {
  AdminMatchPayload,
  AdminSetBroadcastPayload,
  ClientToServerEvents,
  JoinMatchPayload,
  MarriageDiscardPayload,
  MarriageDrawPayload,
  MarriageEnsureMaalPayload,
  MarriageExtendMeldPayload,
  MarriageJoinMeldsPayload,
  MarriageOpenPayload,
  MarriageRemoveMeldCardPayload,
  MarriageAddMeldPayload,
  MarriageReorderPayload,
  MarriageShowPayload,
  MovePiecePayload,
  ReconnectMatchPayload,
  RollDicePayload,
  ServerToClientEvents,
  UserRole,
  GuestSessionDto,
} from '@ludo-game/shared-types';
import { AuthService } from '../auth/auth.service';
import { MatchesService } from '../matches/matches.service';
import { BroadcastService } from '../broadcast/broadcast.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PresenceService } from '../users/presence.service';
import { SessionUser } from '../common/types';
import { ADMIN_ROOM, BROADCAST_ROOM, matchRoom } from '../common/rooms';
import { GameEngineError } from '@ludo-game/shared-types';
import { GuestService } from '../rooms/guest.service';
import { RoomsService } from '../rooms/rooms.service';

type ArenaSocket = Socket<ClientToServerEvents, ServerToClientEvents> & {
  data: { user?: SessionUser; guest?: GuestSessionDto; matchId?: string };
};

@WebSocketGateway({
  cors: { origin: true, credentials: true },
})
export class GameGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server<ClientToServerEvents, ServerToClientEvents>;

  constructor(
    private readonly auth: AuthService,
    private readonly matches: MatchesService,
    private readonly broadcast: BroadcastService,
    private readonly realtime: RealtimeService,
    private readonly presence: PresenceService,
    private readonly rooms: RoomsService,
    private readonly guests: GuestService
  ) {}

  afterInit(server: Server<ClientToServerEvents, ServerToClientEvents>): void {
    this.realtime.setServer(server);
  }

  handleConnection(client: ArenaSocket): void {
    this.identify(client);
    const user = client.data.user;
    if (!user) {
      return;
    }
    this.presence.add(user.id, client.id);
    this.emitPresence();
  }

  async handleDisconnect(client: ArenaSocket): Promise<void> {
    const user = client.data.user;
    const matchId = client.data.matchId;
    const playerId = this.playerId(client);
    if (user) {
      this.presence.remove(user.id, client.id);
      this.emitPresence();
    }
    if (playerId && matchId) {
      if (await this.rooms.isRoom(matchId)) {
        await this.rooms.setConnected(matchId, playerId, false);
      } else if (user) {
        await this.matches.setConnected(matchId, user.id, false);
      }
    }
  }

  @SubscribeMessage('join-match')
  async joinMatch(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: JoinMatchPayload
  ): Promise<void> {
    this.identify(client);
    if (await this.rooms.isRoom(payload.matchId)) {
      await this.joinRoom(client, payload.matchId);
      return;
    }
    const user = client.data.user;
    const isAdmin = user?.role === UserRole.ADMIN;
    let detail = await this.matches.getDetail(payload.matchId, user?.id ?? null, {
      revealAll: isAdmin,
    });
    const isPlayer = !!user && detail.players.some((player) => player.userId === user.id);
    if (!isPlayer && !isAdmin && !this.broadcast.canSpectate(payload.matchId)) {
      client.emit('match-error', {
        matchId: payload.matchId,
        code: 'SPECTATOR_LOCKED',
        message: 'Spectators can only watch the live broadcast',
      });
      return;
    }
    if (!isPlayer && !isAdmin) {
      detail = await this.matches.getDetail(payload.matchId, null, { revealAll: true });
    }
    if (client.data.matchId && client.data.matchId !== payload.matchId) {
      client.leave(matchRoom(client.data.matchId));
    }
    client.join(matchRoom(payload.matchId));
    client.data.matchId = payload.matchId;
    if (isPlayer && user) {
      await this.matches.setConnected(payload.matchId, user.id, true);
    }
    if (detail.gameState) {
      client.emit('match-state', { matchId: payload.matchId, state: detail.gameState });
    }
  }

  @SubscribeMessage('leave-match')
  async leaveMatch(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: JoinMatchPayload
  ): Promise<void> {
    this.identify(client);
    const user = client.data.user;
    const playerId = this.playerId(client);
    client.leave(matchRoom(payload.matchId));
    if (client.data.matchId === payload.matchId) {
      client.data.matchId = undefined;
    }
    if (payload.matchId && playerId && (await this.rooms.isRoom(payload.matchId))) {
      await this.rooms.setConnected(payload.matchId, playerId, false);
      return;
    }
    if (user && payload.matchId) {
      await this.matches.setConnected(payload.matchId, user.id, false);
    }
  }

  @SubscribeMessage('reconnect-match')
  async reconnect(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: ReconnectMatchPayload
  ): Promise<void> {
    await this.joinMatch(client, payload);
  }

  @SubscribeMessage('roll-dice')
  async rollDice(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: RollDicePayload
  ): Promise<void> {
    try {
      this.identify(client);
      if (await this.rooms.isRoom(payload.matchId)) {
        await this.rooms.rollDice(payload.matchId, this.requirePlayerId(client));
        return;
      }
      const user = this.requireUser(client);
      await this.matches.rollDice(payload.matchId, user.id);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('move-piece')
  async movePiece(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MovePiecePayload
  ): Promise<void> {
    try {
      this.identify(client);
      if (await this.rooms.isRoom(payload.matchId)) {
        await this.rooms.movePiece(payload.matchId, this.requirePlayerId(client), payload.pieceId);
        return;
      }
      const user = this.requireUser(client);
      await this.matches.movePiece(payload.matchId, user.id, payload.pieceId);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-draw')
  async marriageDraw(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageDrawPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageDraw(payload.matchId, user.id, payload.source);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-discard')
  async marriageDiscard(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageDiscardPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageDiscard(payload.matchId, user.id, payload.cardId);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-open')
  async marriageOpen(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageOpenPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageOpen(payload.matchId, user.id, payload.melds);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-show')
  async marriageShow(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageShowPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageShow(payload.matchId, user.id, payload.discardCardId);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-reorder')
  async marriageReorder(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageReorderPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageReorder(payload.matchId, user.id, {
        freeCardIds: payload.freeCardIds,
        holdCardIds: payload.holdCardIds,
        maalSequences: payload.maalSequences,
      });
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-ensure-maal')
  async marriageEnsureMaal(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageEnsureMaalPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageEnsureMaal(payload.matchId, user.id);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-extend-meld')
  async marriageExtendMeld(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageExtendMeldPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageExtendMeld(
        payload.matchId,
        user.id,
        payload.cardId,
        payload.meldIndex
      );
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-join-melds')
  async marriageJoinMelds(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageJoinMeldsPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageJoinMelds(
        payload.matchId,
        user.id,
        payload.meldIndexA,
        payload.meldIndexB
      );
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-remove-meld-card')
  async marriageRemoveMeldCard(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageRemoveMeldCardPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageRemoveMeldCard(
        payload.matchId,
        user.id,
        payload.meldIndex,
        payload.cardId
      );
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('marriage-add-meld')
  async marriageAddMeld(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: MarriageAddMeldPayload
  ): Promise<void> {
    const user = this.requireUser(client);
    try {
      await this.matches.marriageAddMeld(payload.matchId, user.id, payload.cardIds);
    } catch (error) {
      this.emitError(client, payload.matchId, error);
    }
  }

  @SubscribeMessage('admin-subscribe')
  async adminSubscribe(@ConnectedSocket() client: ArenaSocket): Promise<void> {
    this.requireAdmin(client);
    client.join(ADMIN_ROOM);
    const matches = await this.matches.list({});
    client.emit('matches-updated', {
      matches,
      broadcastMatchId: this.broadcast.currentMatchId(),
    });
    client.emit('broadcast-view-changed', { view3d: this.broadcast.currentView3d() });
    client.emit('broadcast-match-changed', this.broadcast.settingsPayload());
    client.emit('presence-updated', { onlineUserIds: this.presence.ids() });
  }

  @SubscribeMessage('join-broadcast')
  async joinBroadcast(@ConnectedSocket() client: ArenaSocket): Promise<void> {
    client.join(BROADCAST_ROOM);
    const payload = this.broadcast.settingsPayload();
    client.emit('broadcast-match-changed', payload);
    client.emit('broadcast-view-changed', { view3d: payload.view3d });
    if (payload.matchId) {
      const detail = await this.matches.getDetail(payload.matchId, null, { revealAll: true });
      if (detail.gameState) {
        client.emit('match-state', { matchId: payload.matchId, state: detail.gameState });
      }
    }
  }

  @SubscribeMessage('leave-broadcast')
  leaveBroadcast(@ConnectedSocket() client: ArenaSocket): void {
    client.leave(BROADCAST_ROOM);
  }

  @SubscribeMessage('admin-start-match')
  async adminStart(@ConnectedSocket() client: ArenaSocket, @MessageBody() payload: AdminMatchPayload): Promise<void> {
    this.requireAdmin(client);
    await this.matches.start(payload.matchId);
  }

  @SubscribeMessage('admin-pause-match')
  async adminPause(@ConnectedSocket() client: ArenaSocket, @MessageBody() payload: AdminMatchPayload): Promise<void> {
    this.requireAdmin(client);
    await this.matches.pause(payload.matchId);
  }

  @SubscribeMessage('admin-resume-match')
  async adminResume(@ConnectedSocket() client: ArenaSocket, @MessageBody() payload: AdminMatchPayload): Promise<void> {
    this.requireAdmin(client);
    await this.matches.resume(payload.matchId);
  }

  @SubscribeMessage('admin-restart-match')
  async adminRestart(@ConnectedSocket() client: ArenaSocket, @MessageBody() payload: AdminMatchPayload): Promise<void> {
    this.requireAdmin(client);
    await this.matches.restart(payload.matchId);
  }

  @SubscribeMessage('admin-cancel-match')
  async adminCancel(@ConnectedSocket() client: ArenaSocket, @MessageBody() payload: AdminMatchPayload): Promise<void> {
    this.requireAdmin(client);
    await this.matches.cancel(payload.matchId);
  }

  @SubscribeMessage('admin-set-broadcast-match')
  async adminBroadcast(
    @ConnectedSocket() client: ArenaSocket,
    @MessageBody() payload: AdminSetBroadcastPayload
  ): Promise<void> {
    this.requireAdmin(client);
    await this.broadcast.setMatch(payload.matchId);
    await this.matches.publishAdmin();
    if (!payload.matchId) {
      return;
    }
    const detail = await this.matches.getDetail(payload.matchId, null, { revealAll: true });
    if (detail.gameState) {
      this.realtime.emitToBroadcast('match-state', {
        matchId: payload.matchId,
        state: detail.gameState,
      });
    }
  }

  private async joinRoom(client: ArenaSocket, roomId: string): Promise<void> {
    const playerId = this.playerId(client);
    if (!playerId) {
      client.emit('match-error', {
        matchId: roomId,
        code: 'UNAUTHENTICATED',
        message: 'Join the room with a name first',
      });
      return;
    }
    const detail = await this.rooms.getDetailById(roomId, playerId);
    if (!detail.seated) {
      client.emit('match-error', {
        matchId: roomId,
        code: 'NOT_SEATED',
        message: 'You are not in this room',
      });
      return;
    }
    if (client.data.matchId && client.data.matchId !== roomId) {
      client.leave(matchRoom(client.data.matchId));
    }
    client.join(matchRoom(roomId));
    client.data.matchId = roomId;
    await this.rooms.setConnected(roomId, playerId, true);
    const fresh = await this.rooms.getDetailById(roomId, playerId);
    client.emit('player-ready', {
      matchId: roomId,
      playerId,
      ready: true,
      players: fresh.players.map((player) => ({
        userId: player.id,
        name: player.name,
        color: player.color,
        ready: player.ready,
      })),
    });
    if (fresh.gameState) {
      client.emit('match-state', { matchId: roomId, state: fresh.gameState });
    }
  }

  private identify(client: ArenaSocket): void {
    const cookies = parseCookies(cookieHeader(client));
    const user = this.auth.verifyToken(cookies[this.auth.cookieName]);
    const guest = this.guests.verifyGuest(cookies[this.guests.cookieName]);
    if (guest) {
      client.data.guest = guest;
    } else {
      delete client.data.guest;
    }
    if (user) {
      client.data.user = user;
    } else {
      delete client.data.user;
    }
  }

  private playerId(client: ArenaSocket): string | null {
    return client.data.user?.id ?? client.data.guest?.id ?? null;
  }

  private requirePlayerId(client: ArenaSocket): string {
    this.identify(client);
    const id = this.playerId(client);
    if (!id) {
      throw new Error('UNAUTHENTICATED');
    }
    return id;
  }

  private requireUser(client: ArenaSocket): SessionUser {
    this.identify(client);
    if (!client.data.user) {
      throw new Error('UNAUTHENTICATED');
    }
    return client.data.user;
  }

  private requireAdmin(client: ArenaSocket): SessionUser {
    const user = this.requireUser(client);
    if (user.role !== UserRole.ADMIN) {
      client.emit('match-error', { code: 'FORBIDDEN', message: 'Admin only' });
      throw new Error('FORBIDDEN');
    }
    return user;
  }

  private emitPresence(): void {
    this.realtime.emitToAdmin('presence-updated', { onlineUserIds: this.presence.ids() });
  }

  private emitError(client: ArenaSocket, matchId: string, error: unknown): void {
    if (error instanceof GameEngineError) {
      client.emit('match-error', { matchId, code: error.code, message: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : 'Unexpected error';
    client.emit('match-error', { matchId, code: 'MATCH_ERROR', message });
  }
}

function cookieHeader(client: ArenaSocket): string | undefined {
  const handshake = client.handshake.headers.cookie;
  if (handshake) {
    return handshake;
  }
  const requestCookie = client.request?.headers?.cookie;
  return typeof requestCookie === 'string' ? requestCookie : undefined;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) {
    return cookies;
  }
  for (const part of header.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (!rawKey) {
      continue;
    }
    cookies[rawKey] = decodeURIComponent(rest.join('='));
  }
  return cookies;
}
