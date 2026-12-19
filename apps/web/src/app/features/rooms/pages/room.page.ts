import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatchStatus, RoomDetailDto } from '@ludo-game/shared-types';
import { ArenaApiService } from '../../../core/api/arena-api.service';
import { GuestService } from '../../../core/auth/guest.service';
import { GameSocketService } from '../../game/services/game-socket.service';
import { GameTableComponent } from '../../game/components/game-table/game-table';
import { MatchStartOverlayComponent } from '../../game/components/match-start-overlay/match-start-overlay';
import { FinishCelebrationComponent } from '../../game/components/finish-celebration/finish-celebration';
import { StatusBadgeComponent } from '../../../shared/ui/status-badge';
import { gameTypeLabel, httpErrorMessage, placeLabel } from '../../../shared/format';

@Component({
  selector: 'ludo-room-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [GameSocketService],
  imports: [
    RouterLink,
    GameTableComponent,
    MatchStartOverlayComponent,
    FinishCelebrationComponent,
    StatusBadgeComponent,
  ],
  template: `
    <div [class.arena-fit]="!!game.state()" [class.lg:px-4]="!!game.state()" [class.min-h-screen]="!game.state()" [class.px-4]="!game.state()" [class.py-6]="!game.state()">
      <arena-match-start-overlay [countdown]="game.startCountdown()" [dealing]="false" />
      <div class="mx-auto w-full max-w-7xl" [class.arena-fit-toolbar]="!!game.state()">
        <div class="mb-1 flex flex-wrap items-center justify-between gap-1.5">
          <div class="min-w-0">
            <a routerLink="/friends" class="text-[0.6rem] uppercase tracking-[0.3em] text-arena-gold hover:underline">
              Play with friends
            </a>
            <h1 class="truncate font-display text-lg font-bold leading-tight text-white md:text-xl">
              Room {{ room()?.code || '' }}
            </h1>
            <p class="text-[0.7rem] text-arena-mist/70">
              {{ room() ? gameTypeLabel(room()!.gameType) : 'Friend room' }}
              · share code <span class="font-semibold tracking-[0.2em] text-arena-gold">{{ room()?.code }}</span>
            </p>
          </div>
          <div class="flex items-center gap-2">
            @if (status(); as current) {
              <ludo-status-badge [status]="current" />
            }
            <button
              type="button"
              class="rounded-full border border-arena-line px-3 py-1 text-xs text-arena-mist hover:border-arena-gold"
              (click)="copyCode()"
            >
              {{ copied() ? 'Copied' : 'Copy code' }}
            </button>
            <button
              type="button"
              class="rounded-full border border-piece-red/60 px-3 py-1 text-xs text-piece-red hover:border-piece-red"
              (click)="leave()"
            >
              Exit
            </button>
          </div>
        </div>
        @if (error()) {
          <p class="mb-1 text-sm text-piece-red">{{ error() }}</p>
        }
        @if (quitNotice(); as notice) {
          <p class="mb-1 text-sm text-arena-gold">{{ notice }}</p>
        }
      </div>

      <div class="arena-fit-stage">
        @if (game.state(); as state) {
          <ludo-game-table
            [state]="game.tableState() ?? state"
            [displayCoords]="game.displayCoords()"
            [interactive]="canPlay() && !game.animating()"
            [highlightValid]="canPlay()"
            [movingPieceId]="game.movingPieceId()"
            [hopTick]="game.hopTick()"
            [diceUi]="game.diceUi()"
            [canRoll]="game.canRoll()"
            [lastEvent]="game.tableLastEvent()"
            [errorMessage]="game.errorMessage()"
            (pieceSelect)="game.move($event)"
            (roll)="game.roll()"
          />
        } @else if (room(); as current) {
          <div class="mx-auto max-w-xl rounded-3xl border border-dashed border-arena-line p-8 text-center text-arena-mist/70">
            <p>Waiting for friends to join.</p>
            <p class="mt-3 font-display text-3xl tracking-[0.35em] text-arena-gold">{{ current.code }}</p>
            <button
              type="button"
              class="mt-3 rounded-full border border-arena-line px-4 py-1.5 text-xs text-arena-mist hover:border-arena-gold"
              (click)="copyCode()"
            >
              {{ copied() ? 'Copied' : 'Copy code' }}
            </button>
            <p class="mt-2 text-xs uppercase tracking-[0.2em] text-arena-gold">
              {{ current.players.length }}/{{ current.maxPlayers }} seated
            </p>
            <ul class="mt-4 space-y-2 text-left text-sm">
              @for (player of roster(); track player.id) {
                <li class="flex items-center justify-between rounded-2xl border border-arena-line px-4 py-2">
                  <span>
                    {{ player.name }}
                    @if (player.host) {
                      <span class="ml-2 text-[10px] uppercase tracking-[0.2em] text-arena-gold">Host</span>
                    }
                  </span>
                  <span class="text-arena-gold">Ready</span>
                </li>
              }
            </ul>
            @if (isHost()) {
              <button
                type="button"
                class="mt-6 rounded-full bg-arena-gold px-6 py-2 font-display text-sm font-semibold text-arena-ink disabled:opacity-50"
                [disabled]="current.players.length < 2 || starting()"
                (click)="start()"
              >
                {{ starting() ? 'Starting…' : 'Start game' }}
              </button>
            } @else {
              <p class="mt-6 text-xs uppercase tracking-[0.2em] text-arena-gold">Waiting for the host to start</p>
            }
            <button
              type="button"
              class="mt-3 block w-full text-sm text-arena-mist/60 hover:text-arena-gold"
              (click)="leave()"
            >
              Exit
            </button>
          </div>
        }
      </div>

      @if (game.errorMessage(); as err) {
        <div class="pointer-events-none fixed inset-x-0 bottom-8 z-[100] flex justify-center px-4">
          <div
            role="alert"
            class="pointer-events-auto max-w-md rounded-xl border border-piece-red/50 bg-[#1a1528] px-5 py-3 text-center text-sm text-white shadow-2xl"
          >
            {{ err }}
          </div>
        </div>
      }

      <arena-finish-celebration [celebration]="game.celebration()" />

      @if (status() === MatchStatus.COMPLETED && game.placements(); as places) {
        @if (places.length) {
          <div class="pointer-events-none fixed inset-x-0 bottom-8 flex justify-center px-4">
            <div class="max-w-md rounded-3xl border border-arena-gold/40 bg-arena-navy/95 px-6 py-4 shadow-2xl">
              <p class="text-center text-[10px] uppercase tracking-[0.28em] text-arena-gold/80">Standings</p>
              @if (quitNotice(); as notice) {
                <p class="mt-2 text-center text-sm text-arena-mist">{{ notice }}</p>
              }
              <ol class="mt-2 space-y-1">
                @for (place of places; track place.place) {
                  <li class="flex items-baseline justify-center gap-3 font-display text-lg text-white">
                    <span class="text-arena-gold">{{ placeLabel(place.place) }}</span>
                    <span>{{ place.name }}</span>
                  </li>
                }
              </ol>
            </div>
          </div>
        }
      }
    </div>
  `,
})
export class RoomPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ArenaApiService);
  private readonly guests = inject(GuestService);
  readonly game = inject(GameSocketService);

  readonly room = signal<RoomDetailDto | null>(null);
  readonly error = signal<string | null>(null);
  readonly starting = signal(false);
  readonly copied = signal(false);
  readonly MatchStatus = MatchStatus;
  readonly gameTypeLabel = gameTypeLabel;
  readonly placeLabel = placeLabel;
  private poll: ReturnType<typeof setInterval> | undefined;
  private copyTimer: ReturnType<typeof setTimeout> | undefined;

  readonly status = computed(() => this.game.status() ?? this.room()?.status ?? null);
  readonly canPlay = computed(
    () =>
      !!this.game.me() &&
      this.status() === MatchStatus.LIVE &&
      !this.game.me()?.eliminated &&
      !this.game.introBusy()
  );
  readonly isHost = computed(() => {
    const room = this.room();
    return !!room?.you && room.you.id === room.hostPlayerId;
  });
  readonly roster = computed(() => {
    const room = this.room();
    const live = this.game.roster();
    if (!room) {
      return [];
    }
    if (!live.length) {
      return room.players;
    }
    return room.players.map((player) => ({
      ...player,
      name: live.find((entry) => entry.userId === player.id)?.name ?? player.name,
    }));
  });
  readonly quitNotice = computed(() => {
    const state = this.game.state();
    if (!state) {
      return null;
    }
    const quitters = state.players.filter((player) => player.eliminated === true);
    if (!quitters.length) {
      return null;
    }
    const names = quitters.map((player) => player.name).join(', ');
    const winner =
      state.players.find((player) => player.eliminated !== true && player.finishedPosition === 1) ??
      state.players.find((player) => player.finishedPosition === 1);
    if (state.status === MatchStatus.COMPLETED && winner) {
      const youWon = winner.id === this.game.me()?.id || winner.id === this.room()?.you?.id;
      return youWon ? `${names} quit. You win.` : `${names} quit. ${winner.name} wins.`;
    }
    return `${names} quit.`;
  });

  async ngOnInit(): Promise<void> {
    const code = this.route.snapshot.paramMap.get('code');
    if (!code) {
      await this.router.navigate(['/join']);
      return;
    }
    try {
      const room = await this.api.roomByCode(code);
      if (!room.seated) {
        await this.router.navigate(['/join', room.code]);
        return;
      }
      this.guests.remember(room.you);
      this.room.set(room);
      this.game.attach(room.id, 'player', { viewerId: room.you?.id ?? null });
      this.game.seed(room.gameState);
      this.game.seedRoster(
        room.players.map((player) => ({
          userId: player.id,
          name: player.name,
          color: player.color,
          ready: player.ready,
        }))
      );
      this.poll = setInterval(() => void this.refresh(true), 4000);
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    }
  }

  ngOnDestroy(): void {
    if (this.poll) {
      clearInterval(this.poll);
    }
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
    }
    this.game.detach();
  }

  async start(): Promise<void> {
    const code = this.room()?.code;
    if (!code) {
      return;
    }
    this.starting.set(true);
    this.error.set(null);
    try {
      const room = await this.api.startRoom(code);
      this.room.set(room);
      this.game.seed(room.gameState);
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    } finally {
      this.starting.set(false);
    }
  }

  async leave(): Promise<void> {
    if (this.status() === MatchStatus.LIVE) {
      const confirmed = globalThis.confirm('Exit and quit this game?');
      if (!confirmed) {
        return;
      }
    }
    const code = this.room()?.code;
    if (code) {
      try {
        await this.api.leaveRoom(code);
      } catch {
        // Leave locally even if the room already closed.
      }
    }
    await this.router.navigate(['/friends']);
  }

  async copyCode(): Promise<void> {
    const code = this.room()?.code;
    if (!code) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      this.copied.set(true);
      this.copyTimer = setTimeout(() => this.copied.set(false), 1500);
    } catch {
      this.error.set('Could not copy the code');
    }
  }

  private async refresh(silent = false): Promise<void> {
    const code = this.room()?.code;
    if (!code) {
      return;
    }
    try {
      const room = await this.api.roomByCode(code);
      this.room.set(room);
      const current = this.game.state();
      if (room.gameState && (!current || room.gameState.version > current.version)) {
        this.game.seed(room.gameState);
      }
      this.game.seedRoster(
        room.players.map((player) => ({
          userId: player.id,
          name: player.name,
          color: player.color,
          ready: player.ready,
        }))
      );
    } catch (error) {
      if (!silent) {
        this.error.set(httpErrorMessage(error));
      }
    }
  }
}
