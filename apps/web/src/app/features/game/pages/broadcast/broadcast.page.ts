import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  BroadcastStateDto,
  isMarriageState,
  isSnakesState,
  MarriageGameState,
  MatchStatus,
  MatchSummaryDto,
} from '@ludo-game/shared-types';
import { GameSocketService } from '../../services/game-socket.service';
import { ArenaApiService } from '../../../../core/api/arena-api.service';
import { GameTableComponent } from '../../components/game-table/game-table';
import { MarriageTableComponent } from '../../components/marriage-table/marriage-table';
import { MatchStartOverlayComponent } from '../../components/match-start-overlay/match-start-overlay';
import { FinishCelebrationComponent } from '../../components/finish-celebration/finish-celebration';
import { AuthService } from '../../../../core/auth/auth.service';
import { gameTypeLabel, httpErrorMessage, placeLabel, playerNames } from '../../../../shared/format';

@Component({
  selector: 'ludo-broadcast-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [GameSocketService],
  host: { class: 'broadcast-screen' },
  imports: [
    GameTableComponent,
    MarriageTableComponent,
    MatchStartOverlayComponent,
    FinishCelebrationComponent,
    RouterLink,
  ],
  template: `
    <div class="min-h-screen px-6 py-8">
      <arena-match-start-overlay
        [countdown]="game.startCountdown()"
        [dealing]="!!game.marriageDeal()"
      />
      <div class="mx-auto mb-4 flex max-w-7xl flex-col items-center gap-3 text-center sm:mb-6">
        <div>
          <p class="text-xs uppercase tracking-[0.4em] text-arena-gold">Arena · Live broadcast</p>
          <h1 class="mt-2 font-display text-3xl font-bold text-white sm:text-4xl md:text-5xl">Projector</h1>
        </div>
        @if (!lockSpectators() && liveMatches().length) {
          <label class="w-full max-w-lg text-left">
            <span class="mb-1 block text-center text-[11px] uppercase tracking-wider text-arena-mist/50">
              Choose a live match
            </span>
            <select
              class="w-full rounded-full border border-arena-line bg-arena-navy px-4 py-2 text-sm text-white"
              [value]="selectedMatchId() ?? ''"
              (change)="pickMatch($any($event.target).value)"
            >
              @for (match of liveMatches(); track match.id) {
                <option [value]="match.id">
                  {{ match.tournamentName }} · {{ gameTypeLabel(match.gameType) }} ·
                  {{ playerNames(match) }}
                </option>
              }
            </select>
          </label>
        }
        @if (auth.isAdmin() && lockSpectators() && isSnakes(game.state())) {
          <button
            type="button"
            class="rounded-full border border-arena-gold px-4 py-1.5 text-sm text-arena-gold"
            [class.bg-arena-gold]="view3d()"
            [class.text-arena-ink]="view3d()"
            (click)="toggleView3d()"
          >
            {{ view3d() ? '3D view' : '2D view' }}
          </button>
        }
        @if (error()) {
          <p class="text-sm text-piece-red">{{ error() }}</p>
        }
      </div>

      @if (game.state(); as state) {
        @if (asMarriage(state); as marriage) {
          <arena-marriage-table
            [state]="marriage"
            [interactive]="false"
            [viewerPlayerId]="null"
            [showAllHands]="true"
            [canOpen]="false"
            [canShow]="false"
            [selectedCardId]="null"
            [deal]="game.marriageDeal()"
          />
        } @else {
          <ludo-game-table
            [state]="game.tableState() ?? state"
            [displayCoords]="game.displayCoords()"
            [interactive]="false"
            [highlightValid]="true"
            [movingPieceId]="game.movingPieceId()"
            [hopTick]="game.hopTick()"
            [diceUi]="game.diceUi()"
            [canRoll]="false"
            [lastEvent]="game.tableLastEvent()"
            [view3d]="isSnakes(state) && view3d()"
          />
        }
      } @else {
        <div class="mx-auto mt-24 max-w-xl rounded-3xl border border-dashed border-arena-line p-12 text-center">
          <p class="font-display text-2xl text-white">Standing by</p>
          <p class="mt-2 text-arena-mist/70">{{ message() }}</p>
          @if (!auth.user()) {
            <a routerLink="/login" class="mt-6 inline-block text-sm text-arena-gold hover:underline">Sign in</a>
          }
        </div>
      }

      <arena-finish-celebration [celebration]="game.celebration()" />

      @if (game.status() === MatchStatus.COMPLETED && game.placements(); as places) {
        @if (places.length) {
          <div class="pointer-events-none fixed inset-x-0 bottom-10 flex justify-center px-4">
            <div class="max-w-lg rounded-3xl border border-arena-gold/40 bg-arena-navy/95 px-8 py-5 shadow-2xl">
              <p class="text-center text-xs uppercase tracking-[0.28em] text-arena-gold/80">Standings</p>
              <ol class="mt-3 space-y-1.5">
                @for (place of places; track place.place) {
                  <li class="flex items-baseline justify-center gap-4 font-display text-2xl text-white">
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
export class BroadcastPage implements OnInit, OnDestroy {
  private readonly api = inject(ArenaApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);
  readonly game = inject(GameSocketService);
  readonly message = signal('Waiting for an admin to select a match.');
  readonly MatchStatus = MatchStatus;
  readonly placeLabel = placeLabel;
  readonly gameTypeLabel = gameTypeLabel;
  readonly playerNames = playerNames;
  readonly liveMatches = signal<MatchSummaryDto[]>([]);
  readonly selectedMatchId = signal<string | null>(null);
  readonly lockSpectators = computed(() => this.game.lockSpectators());
  readonly view3d = computed(() => (this.lockSpectators() ? this.game.broadcastView3d() : false));
  readonly error = signal<string | null>(null);
  private poll: ReturnType<typeof setInterval> | undefined;
  private watchingId: string | null | undefined;
  private watchingMode: 'broadcast' | 'spectator' | null = null;
  private appliedLock: boolean | null = null;
  private ready = false;

  constructor() {
    effect(() => {
      const locked = this.game.lockSpectators();
      if (!this.ready || this.appliedLock === locked) {
        return;
      }
      untracked(() => void this.syncFromServer());
    });
  }

  isSnakes(state: unknown): boolean {
    return !!state && typeof state === 'object' && isSnakesState(state as never);
  }

  asMarriage(state: unknown): MarriageGameState | null {
    return state && typeof state === 'object' && isMarriageState(state as never)
      ? (state as MarriageGameState)
      : null;
  }

  async toggleView3d(): Promise<void> {
    try {
      const result = await this.api.setBroadcastView(!this.view3d());
      this.game.broadcastView3d.set(result.view3d);
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    }
  }

  pickMatch(matchId: string): void {
    if (!matchId || this.lockSpectators()) {
      return;
    }
    this.selectedMatchId.set(matchId);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { match: matchId },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    void this.syncFromServer();
  }

  async ngOnInit(): Promise<void> {
    const fromQuery = this.route.snapshot.queryParamMap.get('match');
    if (fromQuery) {
      this.selectedMatchId.set(fromQuery);
    }
    await this.syncFromServer();
    this.ready = true;
    this.poll = setInterval(() => void this.syncFromServer(true), 8000);
  }

  ngOnDestroy(): void {
    if (this.poll) {
      clearInterval(this.poll);
    }
    this.game.detach();
  }

  private async syncFromServer(silent = false): Promise<void> {
    try {
      const current = await this.api.currentBroadcast();
      this.applyBroadcast(current);
    } catch {
      if (!silent) {
        this.game.attach(null, 'broadcast');
        this.message.set('Could not load the current broadcast. Reconnecting…');
      }
    }
  }

  private applyBroadcast(current: BroadcastStateDto): void {
    this.appliedLock = current.lockSpectators;
    this.game.broadcastView3d.set(current.view3d);
    this.game.lockSpectators.set(current.lockSpectators);
    this.liveMatches.set(current.liveMatches ?? []);
    this.error.set(null);

    if (current.lockSpectators) {
      this.selectedMatchId.set(current.matchId);
      this.attachOfficial(current);
      return;
    }

    const preferred = this.selectedMatchId() ?? this.route.snapshot.queryParamMap.get('match');
    const available = current.liveMatches ?? [];
    const selected =
      available.find((match) => match.id === preferred)?.id ??
      available.find((match) => match.id === current.matchId)?.id ??
      available[0]?.id ??
      null;
    this.selectedMatchId.set(selected);

    if (!selected) {
      this.watchingId = null;
      this.watchingMode = 'spectator';
      this.game.attach(null, 'spectator', { followBroadcast: true });
      this.message.set('No live matches right now. Pick one when a table starts.');
      return;
    }

    if (this.watchingId === selected && this.watchingMode === 'spectator') {
      return;
    }
    void this.attachChoice(selected, current);
  }

  private attachOfficial(current: BroadcastStateDto): void {
    if (this.watchingId === current.matchId && this.watchingMode === 'broadcast') {
      if (!current.matchId) {
        this.message.set('Waiting for an admin to select a match.');
      }
      return;
    }
    this.watchingId = current.matchId;
    this.watchingMode = 'broadcast';
    this.game.attach(current.matchId, 'broadcast');
    this.game.seed(current.match?.gameState ?? null);
    this.game.seedRoster(current.match?.players ?? []);
    if (!current.matchId) {
      this.message.set('Waiting for an admin to select a match.');
    }
  }

  private async attachChoice(matchId: string, current: BroadcastStateDto): Promise<void> {
    this.watchingId = matchId;
    this.watchingMode = 'spectator';
    try {
      const detail =
        matchId === current.matchId && current.match
          ? current.match
          : await this.api.watchBroadcastMatch(matchId);
      this.game.attach(matchId, 'spectator', { followBroadcast: true });
      this.game.seed(detail.gameState);
      this.game.seedRoster(detail.players);
    } catch (error) {
      this.watchingId = undefined;
      this.watchingMode = null;
      this.error.set(httpErrorMessage(error));
      this.message.set('Could not open that match.');
    }
  }
}
