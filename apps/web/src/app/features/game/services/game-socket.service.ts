import { Injectable, computed, inject, signal } from '@angular/core';
import {
  BoardCoordinate,
  BroadcastMatchChangedPayload,
  BroadcastViewChangedPayload,
  DiceRolledPayload,
  GameState,
  isLudoState,
  isMarriageState,
  isSnakesState,
  MarriageGameState,
  MatchErrorPayload,
  MatchFinishedPayload,
  MatchPlayerDto,
  MatchStatePayload,
  MatchStatus,
  MatchStatusPayload,
  PieceMovedPayload,
  PieceMoveAnimation,
  PlayerReadyPayload,
  TurnPhase,
} from '@ludo-game/shared-types';
import {
  getPieceCoordinate,
  getSnakesSquareCoordinate,
  marriageCanShow,
  marriageReadyToSeeMaal,
  marriageSuggestOpen,
  validateMaalMelds,
} from '@ludo-game/game-engine';
import { SocketService } from '../../../core/socket/socket.service';
import { AuthService } from '../../../core/auth/auth.service';
import { DiceUiState } from '../models/dice';
import { PlaceCelebration, celebrationFromEvents } from '../models/celebration';
import {
  MARRIAGE_DEAL_CARD_MS,
  DICE_REVEAL_MS,
  DICE_TUMBLE_MS,
  MATCH_START_COUNTDOWN_FROM,
  MATCH_START_COUNTDOWN_TICK_MS,
  PIECE_STEP_MS,
} from '../models/motion';
import { formatGameEvents } from '../../../shared/format';

export type GameAttachMode = 'player' | 'spectator' | 'broadcast';

interface HudHold {
  currentPlayerId: string;
  turnPhase: TurnPhase;
  turnNumber: number;
  lastEvent: string | null;
}

/** Progressive deal reveal for Marriage start animation. */
export interface MarriageDealProgress {
  /** How many hand cards are visible for each player id. */
  revealedByPlayerId: Record<string, number>;
  /** Player currently receiving a flying card, if any. */
  flyingToPlayerId: string | null;
  /** When false, discard stays face-down / empty in the UI. */
  showDiscard: boolean;
  /** Extra cards still shown on the stock pile during the deal. */
  stockBonus: number;
}

@Injectable()
export class GameSocketService {
  private readonly sockets = inject(SocketService);
  private readonly auth = inject(AuthService);
  private unsubs: Array<() => void> = [];
  private mode: GameAttachMode = 'player';
  private joinedBroadcastRoom = false;
  private introGeneration = 0;
  private maalEnsureRequestedFor: string | null = null;

  readonly matchId = signal<string | null>(null);
  readonly broadcastView3d = signal(false);
  readonly lockSpectators = signal(true);
  readonly state = signal<GameState | null>(null);
  readonly diceUi = signal<DiceUiState>('WAITING');
  readonly animating = signal(false);
  readonly movingPieceId = signal<string | null>(null);
  readonly hopTick = signal(0);
  readonly displayCoords = signal<Record<string, BoardCoordinate>>({});
  readonly errorMessage = signal<string | null>(null);
  readonly lastEvent = signal<string | null>(null);
  readonly celebration = signal<PlaceCelebration | null>(null);
  private errorClearTimer: ReturnType<typeof setTimeout> | null = null;
  private celebrationTimer: ReturnType<typeof setTimeout> | null = null;
  private diceRevealTimer: ReturnType<typeof setTimeout> | null = null;
  private rollStartedAt = 0;
  private diceResultAt = 0;
  /** Holds board coords while we wait for dice reveal before hops (online snakes auto-move). */
  private holdPieceDisplay = false;
  /** Freezes Now playing / turn card while the die tumbles and reveals. */
  private readonly hudHold = signal<HudHold | null>(null);
  private pendingStateWhileHeld: GameState | null = null;
  private pieceMoveChain: Promise<void> = Promise.resolve();
  readonly status = signal<MatchStatus | null>(null);
  readonly roster = signal<MatchPlayerDto[]>([]);
  readonly selectedCardId = signal<string | null>(null);
  /** 5…1 while the match-start countdown runs; null otherwise. */
  readonly startCountdown = signal<number | null>(null);
  /** True during countdown and Marriage deal animation. */
  readonly introBusy = signal(false);
  readonly marriageDeal = signal<MarriageDealProgress | null>(null);
  /** Seat id for this table: logged-in user, or a guest room player. */
  readonly viewerId = signal<string | null>(null);

  readonly currentPlayer = computed(() => {
    const match = this.state();
    return match?.players.find((player) => player.id === match.currentPlayerId) ?? null;
  });

  readonly me = computed(() => {
    const userId = this.currentViewerId();
    return this.state()?.players.find((player) => player.id === userId) ?? null;
  });

  readonly isMyTurn = computed(() => this.currentPlayer()?.id === this.currentViewerId());

  readonly canRoll = computed(() => {
    const match = this.state();
    if (match && isMarriageState(match)) {
      return false;
    }
    return (
      !!match &&
      match.status === MatchStatus.LIVE &&
      match.turnPhase === TurnPhase.WAITING_FOR_ROLL &&
      this.isMyTurn() &&
      !this.me()?.eliminated &&
      !this.animating() &&
      !this.introBusy() &&
      this.diceUi() !== 'ROLLING'
    );
  });

  readonly marriageCanOpen = computed(() => {
    const match = this.state();
    const userId = this.auth.user()?.id;
    if (!match || !userId || !isMarriageState(match) || !this.isMyTurn()) {
      return false;
    }
    const me = match.players.find((player) => player.id === userId);
    // Open only after three valid melds are parked in the maal sequences tray.
    if (
      !me ||
      !validateMaalMelds(
        (me.maalSequences ?? []).filter((ids) => ids.length > 0),
        me.hand,
        null
      )
    ) {
      return false;
    }
    return marriageSuggestOpen(match, userId) != null;
  });

  readonly marriageCanShowWin = computed(() => {
    const match = this.state();
    const userId = this.auth.user()?.id;
    if (!match || !userId || !isMarriageState(match) || !this.isMyTurn()) {
      return false;
    }
    return marriageCanShow(match, userId) != null;
  });

  readonly winner = computed(() => {
    const match = this.state();
    const winnerId = match?.rankings[0];
    return match?.players.find((player) => player.id === winnerId) ?? null;
  });

  readonly placements = computed(() => {
    const match = this.state();
    if (!match?.rankings.length) {
      return [] as Array<{ place: number; name: string }>;
    }
    return match.rankings
      .map((id, index) => {
        const player = match.players.find((entry) => entry.id === id);
        return player ? { place: index + 1, name: player.name } : null;
      })
      .filter((entry): entry is { place: number; name: string } => !!entry);
  });

  /** Table HUD state — seat/phase/turn frozen during dice tumble + reveal. */
  readonly tableState = computed(() => {
    const match = this.state();
    const hold = this.hudHold();
    if (!match || !hold) {
      return match;
    }
    return {
      ...match,
      currentPlayerId: hold.currentPlayerId,
      turnPhase: hold.turnPhase,
      turnNumber: hold.turnNumber,
    };
  });

  readonly tableLastEvent = computed(() => this.hudHold()?.lastEvent ?? this.lastEvent());

  attach(
    matchId: string | null,
    mode: GameAttachMode = 'player',
    options?: { followBroadcast?: boolean; viewerId?: string | null }
  ): void {
    this.detach();
    this.mode = mode;
    this.viewerId.set(options?.viewerId ?? this.auth.user()?.id ?? null);
    this.matchId.set(matchId);
    const socket = mode === 'player' ? this.sockets.reconnect() : this.sockets.connect();

    this.listen('match-state', (payload: MatchStatePayload) => {
      if (payload.matchId === this.matchId()) {
        this.applyState(payload.state);
      }
    });
    this.listen('match-state-updated', (payload: MatchStatePayload) => {
      if (payload.matchId !== this.matchId()) {
        return;
      }
      if (this.hudHold() || this.holdPieceDisplay) {
        this.pendingStateWhileHeld = payload.state;
        return;
      }
      this.applyState(payload.state);
    });
    this.listen('dice-rolled', (payload: DiceRolledPayload) => {
      if (payload.matchId !== this.matchId()) {
        return;
      }
      this.captureHud();
      // Snakes auto-moves on the next event — hold chips so a final-state update cannot snap them.
      if (isSnakesState(payload.state) && payload.validPieceIds.length > 0) {
        this.holdPieceDisplay = true;
      }
      this.applyState(payload.state);
      this.finishDiceRoll(payload.value);
    });
    this.listen('piece-moved', (payload: PieceMovedPayload) => {
      if (payload.matchId !== this.matchId()) {
        return;
      }
      // Must be synchronous: match-state-updated often arrives in the same tick and would
      // otherwise syncDisplay to the destination before hops run (chip flicker).
      this.holdPieceDisplay = true;
      void this.onPieceMoved(payload);
    });
    this.listen('match-error', (payload: MatchErrorPayload) => {
      this.holdPieceDisplay = false;
      this.pendingStateWhileHeld = null;
      this.releaseHud();
      this.clearDiceReveal();
      if (this.diceUi() === 'ROLLING') {
        this.diceUi.set('WAITING');
      }
      // Benign when client and server both fire auto-roll at the deadline.
      if (/already been rolled/i.test(payload.message)) {
        return;
      }
      this.flashError(payload.message);
    });
    this.listen('match-started', (payload: MatchStatusPayload) => {
      if (payload.matchId === this.matchId()) {
        this.status.set(payload.status);
        void this.runMatchStartIntro();
      }
    });
    this.listen('match-paused', (payload: MatchStatusPayload) => {
      if (payload.matchId === this.matchId()) {
        this.status.set(payload.status);
      }
    });
    this.listen('match-resumed', (payload: MatchStatusPayload) => {
      if (payload.matchId === this.matchId()) {
        this.status.set(payload.status);
      }
    });
    this.listen('match-finished', (payload: MatchFinishedPayload) => {
      if (payload.matchId === this.matchId()) {
        this.applyState(payload.state);
        this.status.set(payload.state.status);
      }
    });
    this.listen('player-ready', (payload: PlayerReadyPayload) => {
      if (payload.matchId === this.matchId()) {
        this.roster.set(payload.players);
      }
    });
    this.listen('broadcast-match-changed', (payload: BroadcastMatchChangedPayload) => {
      if (payload.lockSpectators !== undefined) {
        this.lockSpectators.set(payload.lockSpectators);
      }
      if (payload.view3d !== undefined) {
        this.broadcastView3d.set(payload.view3d);
      }
      if (this.mode !== 'broadcast') {
        return;
      }
      this.matchId.set(payload.matchId);
      if (!payload.matchId) {
        this.state.set(null);
        this.status.set(null);
      }
    });
    this.listen('broadcast-view-changed', (payload: BroadcastViewChangedPayload) => {
      if (this.mode === 'broadcast' || this.joinedBroadcastRoom) {
        this.broadcastView3d.set(payload.view3d);
      }
    });

    if (mode === 'broadcast') {
      socket.emit('join-broadcast');
      this.joinedBroadcastRoom = true;
    } else if (matchId) {
      socket.emit('join-match', { matchId });
      socket.emit('reconnect-match', { matchId });
    }
    if (options?.followBroadcast && mode !== 'broadcast') {
      socket.emit('join-broadcast');
      this.joinedBroadcastRoom = true;
    }
  }

  seed(state: GameState | null): void {
    if (state) {
      this.applyState(state);
    }
  }

  seedRoster(players: MatchPlayerDto[]): void {
    this.roster.set(players);
  }

  /** Show a short-lived error snackbar message. */
  flashError(message: string): void {
    this.errorMessage.set(message);
    if (this.errorClearTimer) {
      clearTimeout(this.errorClearTimer);
    }
    this.errorClearTimer = setTimeout(() => {
      this.errorMessage.set(null);
      this.errorClearTimer = null;
    }, 4000);
  }

  private flashCelebration(value: PlaceCelebration | null): void {
    this.celebration.set(value);
    if (this.celebrationTimer) {
      clearTimeout(this.celebrationTimer);
    }
    if (!value) {
      this.celebrationTimer = null;
      return;
    }
    this.celebrationTimer = setTimeout(() => {
      this.celebration.set(null);
      this.celebrationTimer = null;
    }, 3200);
  }

  detach(): void {
    const socket = this.sockets.client;
    const matchId = this.matchId();
    if (this.mode === 'broadcast' || this.joinedBroadcastRoom) {
      socket.emit('leave-broadcast');
      this.joinedBroadcastRoom = false;
    }
    if (this.mode !== 'broadcast' && matchId) {
      socket.emit('leave-match', { matchId });
    }
    for (const unsub of this.unsubs) {
      unsub();
    }
    this.unsubs = [];
    if (this.errorClearTimer) {
      clearTimeout(this.errorClearTimer);
      this.errorClearTimer = null;
    }
    if (this.celebrationTimer) {
      clearTimeout(this.celebrationTimer);
      this.celebrationTimer = null;
    }
    this.clearDiceReveal();
    this.diceUi.set('WAITING');
    this.celebration.set(null);
    this.holdPieceDisplay = false;
    this.pendingStateWhileHeld = null;
    this.releaseHud();
    this.pieceMoveChain = Promise.resolve();
    this.matchId.set(null);
    this.state.set(null);
    this.roster.set([]);
    this.errorMessage.set(null);
    this.selectedCardId.set(null);
    this.animating.set(false);
    this.movingPieceId.set(null);
    this.hopTick.set(0);
    this.introGeneration += 1;
    this.startCountdown.set(null);
    this.introBusy.set(false);
    this.marriageDeal.set(null);
    this.viewerId.set(null);
  }

  private currentViewerId(): string | null {
    return this.viewerId() ?? this.auth.user()?.id ?? null;
  }

  roll(): void {
    const matchId = this.matchId();
    if (!matchId || !this.canRoll()) {
      return;
    }
    this.errorMessage.set(null);
    this.captureHud();
    this.startDiceRoll();
    this.sockets.client.emit('roll-dice', { matchId });
  }

  private startDiceRoll(): void {
    this.clearDiceReveal();
    this.diceUi.set('ROLLING');
    this.rollStartedAt = Date.now();
    this.diceResultAt = 0;
  }

  private finishDiceRoll(value: number): void {
    if (this.diceUi() !== 'ROLLING') {
      this.startDiceRoll();
    }
    const wait = Math.max(0, DICE_TUMBLE_MS - (Date.now() - this.rollStartedAt));
    this.clearDiceReveal();
    this.diceRevealTimer = setTimeout(() => {
      this.diceRevealTimer = null;
      this.diceUi.set('RESULT');
      this.diceResultAt = Date.now();
      // Face pause — keep the turn card frozen. Unlock only when no auto-move is pending.
      this.diceRevealTimer = setTimeout(() => {
        this.diceRevealTimer = null;
        if (this.holdPieceDisplay) {
          return;
        }
        this.releaseHud();
        this.lastEvent.set(value != null ? `Rolled ${value}` : 'Dice rolled');
        this.diceUi.set('WAITING');
        const pending = this.pendingStateWhileHeld;
        this.pendingStateWhileHeld = null;
        if (pending) {
          this.applyState(pending);
        }
      }, DICE_REVEAL_MS);
    }, wait);
  }

  private clearDiceReveal(): void {
    if (this.diceRevealTimer != null) {
      clearTimeout(this.diceRevealTimer);
      this.diceRevealTimer = null;
    }
  }

  private captureHud(): void {
    if (this.hudHold()) {
      return;
    }
    const match = this.state();
    if (!match) {
      return;
    }
    this.hudHold.set({
      currentPlayerId: match.currentPlayerId,
      turnPhase: match.turnPhase,
      turnNumber: match.turnNumber,
      lastEvent: this.lastEvent(),
    });
  }

  private releaseHud(): void {
    this.hudHold.set(null);
  }

  move(pieceId: string): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || this.animating() || this.introBusy() || !this.isMyTurn() || !match.validPieceIds.includes(pieceId)) {
      return;
    }
    this.sockets.client.emit('move-piece', { matchId, pieceId });
  }

  selectCard(cardId: string | null): void {
    this.selectedCardId.set(cardId);
  }

  marriageDraw(source: 'stock' | 'discard'): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-draw', { matchId, source });
  }

  marriageDiscard(cardId: string): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-discard', { matchId, cardId });
    this.selectedCardId.set(null);
  }

  marriageOpen(): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-open', { matchId });
  }

  marriageShow(): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-show', { matchId });
    this.selectedCardId.set(null);
  }

  marriageReorder(layout: {
    freeCardIds: string[];
    holdCardIds: string[];
    maalSequences: string[][];
  }): void {
    const matchId = this.matchId();
    const match = this.state();
    const userId = this.auth.user()?.id;
    if (!matchId || !match || !userId || !isMarriageState(match)) {
      return;
    }
    const me = match.players.find((player) => player.id === userId);
    if (!me) {
      return;
    }
    const byId = new Map(me.hand.map((card) => [card.id, card]));
    const orderedIds = [
      ...layout.freeCardIds,
      ...layout.holdCardIds,
      ...layout.maalSequences.flat(),
    ];
    const hand = orderedIds
      .map((id) => byId.get(id))
      .filter((card): card is NonNullable<typeof card> => !!card);
    if (hand.length !== me.hand.length) {
      return;
    }
    this.state.set({
      ...match,
      players: match.players.map((player) =>
        player.id === userId
          ? {
              ...player,
              hand,
              holdCardIds: layout.holdCardIds,
              maalSequences: layout.maalSequences,
            }
          : player
      ),
    });
    this.sockets.client.emit('marriage-reorder', { matchId, ...layout });
    // Parking three pure opens should reveal maal (server confirms on reorder / ensure).
    if (layout.maalSequences.length === 3) {
      this.maalEnsureRequestedFor = null;
      const next = this.state();
      if (next) {
        this.maybeRequestMaalReveal(next);
      }
    }
  }

  marriageExtendMeld(cardId: string, meldIndex: number): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-extend-meld', { matchId, cardId, meldIndex });
    this.selectedCardId.set(null);
  }

  marriageJoinMelds(meldIndexA: number, meldIndexB: number): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-join-melds', { matchId, meldIndexA, meldIndexB });
  }

  marriageRemoveMeldCard(cardId: string, meldIndex: number): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-remove-meld-card', { matchId, cardId, meldIndex });
  }

  marriageAddMeld(cardIds: string[]): void {
    const matchId = this.matchId();
    const match = this.state();
    if (!matchId || !match || !isMarriageState(match) || !this.isMyTurn() || this.introBusy()) {
      return;
    }
    this.errorMessage.set(null);
    this.sockets.client.emit('marriage-add-meld', { matchId, cardIds });
  }

  private listen<T>(event: string, handler: (payload: T) => void): void {
    const socket = this.sockets.client;
    const wrapped = handler as (payload: unknown) => void;
    socket.on(event, wrapped);
    this.unsubs.push(() => socket.off(event, wrapped));
  }

  private async onPieceMoved(payload: PieceMovedPayload): Promise<void> {
    // Serialize moves and wait for dice tumble+reveal so the chip doesn't hop mid-roll.
    this.pieceMoveChain = this.pieceMoveChain
      .catch(() => undefined)
      .then(() => this.runPieceMoved(payload));
    await this.pieceMoveChain;
  }

  private async runPieceMoved(payload: PieceMovedPayload): Promise<void> {
    if (payload.matchId !== this.matchId()) {
      return;
    }
    this.holdPieceDisplay = true;
    try {
      await this.waitForDiceRevealComplete();
      if (payload.matchId !== this.matchId()) {
        return;
      }
      this.releaseHud();
      if (payload.animation) {
        // Ensure we start from the pre-move cell (never the final snapped position).
        this.displayCoords.update((current) => ({
          ...current,
          [payload.animation!.pieceId]: payload.animation!.from,
        }));
        await this.playAnimation(payload.animation);
      }
      this.pendingStateWhileHeld = null;
      this.applyState(payload.state);
      this.clearDiceReveal();
      this.diceUi.set('WAITING');
      this.lastEvent.set(formatGameEvents(payload.events.map((event) => event.type)));
      this.flashCelebration(celebrationFromEvents(payload.events, payload.state.players));
    } finally {
      this.holdPieceDisplay = false;
      const latest = this.state();
      if (latest && !this.animating()) {
        this.syncDisplay(latest);
      }
    }
  }

  /** Match local hot-seat: tumble fully, show face, then allow the piece to move. */
  private async waitForDiceRevealComplete(): Promise<void> {
    // If we never saw dice-rolled, still pause long enough that hops cannot beat the tumble.
    if (this.diceUi() !== 'ROLLING' && this.diceUi() !== 'RESULT') {
      if (!this.holdPieceDisplay || !this.rollStartedAt) {
        return;
      }
      const remaining = Math.max(0, DICE_TUMBLE_MS + DICE_REVEAL_MS - (Date.now() - this.rollStartedAt));
      if (remaining > 0) {
        await delay(remaining);
      }
      return;
    }
    if (this.diceUi() === 'ROLLING') {
      const tumbleLeft = Math.max(0, DICE_TUMBLE_MS - (Date.now() - this.rollStartedAt));
      await delay(tumbleLeft);
      if (this.diceUi() === 'ROLLING') {
        this.clearDiceReveal();
        this.diceUi.set('RESULT');
        this.diceResultAt = Date.now();
      }
    }
    if (this.diceUi() === 'RESULT') {
      const revealLeft = Math.max(0, DICE_REVEAL_MS - (Date.now() - this.diceResultAt));
      await delay(revealLeft);
    }
  }

  private applyState(state: GameState): void {
    const previous = this.state();
    this.state.set(state);
    this.status.set(state.status);
    if (previous) {
      const quit = state.players.find(
        (player) =>
          player.eliminated === true &&
          previous.players.find((entry) => entry.id === player.id)?.eliminated !== true
      );
      if (quit) {
        this.lastEvent.set(`${quit.name} quit`);
      }
    }
    if (this.introBusy() && isMarriageState(state) && !this.marriageDeal()) {
      const stockBonus =
        state.players.reduce((sum, player) => sum + player.hand.length, 0) + state.discard.length;
      this.marriageDeal.set({
        revealedByPlayerId: Object.fromEntries(state.players.map((player) => [player.id, 0])),
        flyingToPlayerId: null,
        showDiscard: false,
        stockBonus,
      });
    }
    if (!this.animating() && !this.holdPieceDisplay) {
      this.syncDisplay(state);
    }
    this.maybeRequestMaalReveal(state);
  }

  /** If you parked three opens and maal is still hidden, ask the server to cut/reveal it. */
  private maybeRequestMaalReveal(state: GameState): void {
    const matchId = this.matchId();
    const userId = this.auth.user()?.id;
    if (
      !matchId ||
      !userId ||
      this.introBusy() ||
      !isMarriageState(state) ||
      state.turnPhase !== TurnPhase.WAITING_FOR_DRAW ||
      state.currentPlayerId !== userId ||
      !!state.players.find((player) => player.id === userId)?.hasSeenMaal ||
      !marriageReadyToSeeMaal(state, userId)
    ) {
      if (!isMarriageState(state) || state.currentPlayerId !== userId) {
        this.maalEnsureRequestedFor = null;
      }
      return;
    }
    const key = `${matchId}:${state.version}:${userId}`;
    if (this.maalEnsureRequestedFor === key) {
      return;
    }
    this.maalEnsureRequestedFor = key;
    this.sockets.client.emit('marriage-ensure-maal', { matchId });
  }

  private async playAnimation(animation: PieceMoveAnimation): Promise<void> {
    this.animating.set(true);
    this.movingPieceId.set(animation.pieceId);
    try {
      for (const step of animation.steps) {
        this.hopTick.update((tick) => tick + 1);
        this.displayCoords.update((current) => ({ ...current, [animation.pieceId]: step }));
        await delay(PIECE_STEP_MS);
      }
    } finally {
      this.movingPieceId.set(null);
      this.animating.set(false);
    }
  }

  private async runMatchStartIntro(): Promise<void> {
    const generation = ++this.introGeneration;
    this.introBusy.set(true);
    this.marriageDeal.set(null);

    for (let n = MATCH_START_COUNTDOWN_FROM; n >= 1; n -= 1) {
      if (generation !== this.introGeneration) {
        return;
      }
      this.startCountdown.set(n);
      await delay(MATCH_START_COUNTDOWN_TICK_MS);
    }

    if (generation !== this.introGeneration) {
      return;
    }
    this.startCountdown.set(null);

    let state = this.state();
    for (let attempt = 0; attempt < 40 && !state; attempt += 1) {
      await delay(50);
      if (generation !== this.introGeneration) {
        return;
      }
      state = this.state();
    }

    if (generation !== this.introGeneration) {
      return;
    }

    if (state && isMarriageState(state)) {
      await this.runMarriageDealAnimation(state, generation);
    }

    if (generation === this.introGeneration) {
      this.marriageDeal.set(null);
      this.introBusy.set(false);
    }
  }

  private async runMarriageDealAnimation(
    state: MarriageGameState,
    generation: number
  ): Promise<void> {
    const handSize = state.rules.handSize;
    const players = state.players;
    const totalDealt = players.reduce((sum, player) => sum + player.hand.length, 0);
    const revealedByPlayerId: Record<string, number> = Object.fromEntries(
      players.map((player) => [player.id, 0])
    );

    this.marriageDeal.set({
      revealedByPlayerId: { ...revealedByPlayerId },
      flyingToPlayerId: null,
      showDiscard: false,
      stockBonus: totalDealt + state.discard.length,
    });

    for (let cardIndex = 0; cardIndex < handSize; cardIndex += 1) {
      for (const player of players) {
        if (generation !== this.introGeneration) {
          return;
        }
        if (cardIndex >= player.hand.length) {
          continue;
        }
        const stockBonus =
          totalDealt +
          state.discard.length -
          (Object.values(revealedByPlayerId).reduce((sum, n) => sum + n, 0) + 1);
        this.marriageDeal.set({
          revealedByPlayerId: { ...revealedByPlayerId },
          flyingToPlayerId: player.id,
          showDiscard: false,
          stockBonus: Math.max(0, stockBonus),
        });
        await delay(MARRIAGE_DEAL_CARD_MS);
        if (generation !== this.introGeneration) {
          return;
        }
        revealedByPlayerId[player.id] = cardIndex + 1;
        this.marriageDeal.set({
          revealedByPlayerId: { ...revealedByPlayerId },
          flyingToPlayerId: null,
          showDiscard: false,
          stockBonus: Math.max(
            0,
            totalDealt +
              state.discard.length -
              Object.values(revealedByPlayerId).reduce((sum, n) => sum + n, 0)
          ),
        });
      }
    }

    if (generation !== this.introGeneration) {
      return;
    }

    this.marriageDeal.set({
      revealedByPlayerId: { ...revealedByPlayerId },
      flyingToPlayerId: null,
      showDiscard: true,
      stockBonus: 0,
    });
    await delay(MARRIAGE_DEAL_CARD_MS * 2);
  }

  private syncDisplay(state: GameState): void {
    const coords: Record<string, BoardCoordinate> = {};
    if (isSnakesState(state)) {
      for (const player of state.players) {
        coords[player.tokenId] = getSnakesSquareCoordinate(player.position);
      }
    } else if (isLudoState(state)) {
      for (const player of state.players) {
        for (const piece of player.pieces) {
          coords[piece.id] = getPieceCoordinate(player.color, piece.state, piece.position);
        }
      }
    }
    this.displayCoords.set(coords);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
