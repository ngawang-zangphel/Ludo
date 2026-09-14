import { Injectable, inject, signal } from '@angular/core';
import {
  BroadcastMatchChangedPayload,
  BroadcastViewChangedPayload,
  MatchListPayload,
  MatchSummaryDto,
  PresenceUpdatedPayload,
  ServerToClientEvents,
} from '@ludo-game/shared-types';
import { SocketService } from '../socket/socket.service';

@Injectable({ providedIn: 'root' })
export class AdminRealtimeService {
  private readonly sockets = inject(SocketService);
  private matchesHandler: ServerToClientEvents['matches-updated'] | null = null;
  private presenceHandler: ServerToClientEvents['presence-updated'] | null = null;
  private viewHandler: ServerToClientEvents['broadcast-view-changed'] | null = null;
  private broadcastHandler: ServerToClientEvents['broadcast-match-changed'] | null = null;

  readonly matches = signal<MatchSummaryDto[]>([]);
  readonly broadcastMatchId = signal<string | null>(null);
  readonly broadcastView3d = signal(false);
  readonly lockSpectators = signal(true);
  readonly onlineUserIds = signal<string[]>([]);

  subscribe(): void {
    this.subscribePresence();
    if (this.matchesHandler) {
      return;
    }
    const socket = this.sockets.connect();
    this.matchesHandler = (payload: MatchListPayload) => {
      this.matches.set(payload.matches);
      this.broadcastMatchId.set(payload.broadcastMatchId);
    };
    socket.on('matches-updated', this.matchesHandler);
    if (!this.viewHandler) {
      this.viewHandler = (payload: BroadcastViewChangedPayload) => {
        this.broadcastView3d.set(payload.view3d);
      };
      socket.on('broadcast-view-changed', this.viewHandler);
    }
    if (!this.broadcastHandler) {
      this.broadcastHandler = (payload: BroadcastMatchChangedPayload) => {
        this.broadcastMatchId.set(payload.matchId);
        if (payload.view3d !== undefined) {
          this.broadcastView3d.set(payload.view3d);
        }
        if (payload.lockSpectators !== undefined) {
          this.lockSpectators.set(payload.lockSpectators);
        }
      };
      socket.on('broadcast-match-changed', this.broadcastHandler);
    }
    socket.emit('admin-subscribe');
  }

  subscribePresence(): void {
    const socket = this.sockets.connect();
    if (!this.presenceHandler) {
      this.presenceHandler = (payload: PresenceUpdatedPayload) => {
        this.onlineUserIds.set(payload.onlineUserIds);
      };
      socket.on('presence-updated', this.presenceHandler);
    }
    socket.emit('admin-subscribe');
  }

  unsubscribe(): void {
    if (this.matchesHandler) {
      this.sockets.client.off('matches-updated', this.matchesHandler);
      this.matchesHandler = null;
    }
    if (this.viewHandler) {
      this.sockets.client.off('broadcast-view-changed', this.viewHandler);
      this.viewHandler = null;
    }
    if (this.broadcastHandler) {
      this.sockets.client.off('broadcast-match-changed', this.broadcastHandler);
      this.broadcastHandler = null;
    }
  }

  unsubscribePresence(): void {
    if (this.presenceHandler) {
      this.sockets.client.off('presence-updated', this.presenceHandler);
      this.presenceHandler = null;
    }
  }
}
