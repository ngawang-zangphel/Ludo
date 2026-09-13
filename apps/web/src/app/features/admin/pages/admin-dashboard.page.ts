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
import {
  BulkMatchAction,
  GameType,
  MAX_CONSECUTIVE_AUTO_TURNS,
  MatchStatus,
  MatchSummaryDto,
} from '@ludo-game/shared-types';
import { ArenaApiService } from '../../../core/api/arena-api.service';
import { AdminRealtimeService } from '../../../core/socket/admin-realtime.service';
import { StatusBadgeComponent } from '../../../shared/ui/status-badge';
import {
  allPlayersReady,
  formatDuration,
  gameTypeLabel,
  httpErrorMessage,
  matchPlacements,
  placeLabel,
  playerNames,
  readyCountLabel,
} from '../../../shared/format';

type Filter = 'ALL' | MatchStatus;

@Component({
  selector: 'ludo-admin-dashboard-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, StatusBadgeComponent],
  template: `
    <div class="mx-auto max-w-6xl px-3 py-5 sm:px-4 sm:py-8">
      <div class="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
        <div class="min-w-0">
          <p class="text-[0.65rem] uppercase tracking-[0.3em] text-arena-gold sm:text-xs">Control room</p>
          <h1 class="mt-1 font-display text-2xl font-bold text-white sm:mt-2 sm:text-3xl">Admin dashboard</h1>
        </div>
        <div class="hidden flex-wrap gap-2 sm:flex">
          <a
            routerLink="/admin/users"
            class="rounded-full border border-arena-gold px-4 py-2 text-sm text-arena-gold"
          >
            Users
          </a>
          <a
            routerLink="/admin/tournaments"
            class="rounded-full border border-arena-gold px-4 py-2 text-sm text-arena-gold"
          >
            Tournaments
          </a>
          <a
            routerLink="/admin/boards"
            class="rounded-full border border-arena-gold px-4 py-2 text-sm text-arena-gold"
          >
            Custom boards
          </a>
        </div>
      </div>

      <div class="mt-4 flex flex-col gap-3 sm:mt-6 sm:flex-row sm:items-center sm:gap-3">
        <label class="block min-w-0 sm:max-w-xs sm:flex-1">
          <span class="sr-only">Filter by tournament</span>
          <select
            class="w-full rounded-full border border-arena-line bg-arena-navy px-3 py-2 text-sm text-white"
            [value]="tournamentId()"
            (change)="setTournament($any($event.target).value)"
          >
            <option value="ALL">All tournaments</option>
            @for (item of tournaments(); track item.id) {
              <option [value]="item.id">{{ item.name }}</option>
            }
          </select>
        </label>
        <div class="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          @for (item of filters; track item) {
            <button
              type="button"
              class="shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm sm:px-4"
              [class.bg-arena-gold]="filter() === item"
              [class.text-arena-ink]="filter() === item"
              [class.border]="filter() !== item"
              [class.border-arena-line]="filter() !== item"
              (click)="filter.set(item)"
            >
              {{ labelFor(item) }}
            </button>
          }
        </div>
      </div>

      @if (error()) {
        <p class="mt-4 text-piece-red">{{ error() }}</p>
      }

      <div class="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <button type="button" class="btn-ghost w-full whitespace-nowrap sm:w-auto" (click)="toggleSelectAll()">
          {{ allVisibleSelected() ? 'Clear selection' : 'Select all' }}
        </button>
        @if (selectedIds().length) {
          <span class="text-sm text-arena-mist/70">{{ selectedIds().length }} selected</span>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn-gold disabled:opacity-40" [disabled]="bulkBusy()" (click)="runBulk('ready')">
              Ready
            </button>
            <button type="button" class="btn-gold disabled:opacity-40" [disabled]="bulkBusy()" (click)="runBulk('start')">
              Start
            </button>
            <button type="button" class="btn-danger disabled:opacity-40" [disabled]="bulkBusy()" (click)="runBulk('cancel')">
              Cancel
            </button>
            <button type="button" class="btn-danger disabled:opacity-40" [disabled]="bulkBusy()" (click)="runBulk('delete')">
              Delete
            </button>
          </div>
        }
      </div>

      <div class="mt-5 grid gap-3 sm:mt-6 sm:gap-4">
        @for (match of visible(); track match.id) {
          <article class="rounded-2xl border border-arena-line bg-arena-navy/80 p-3 sm:rounded-3xl sm:p-5">
            <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 sm:gap-3">
              <input
                type="checkbox"
                class="mt-1.5 shrink-0"
                [checked]="isSelected(match.id)"
                [attr.aria-label]="'Select match ' + match.matchNumber"
                (change)="toggleSelect(match.id)"
              />
              <div class="min-w-0">
                <p class="truncate text-[0.65rem] uppercase tracking-wider text-arena-mist/50 sm:text-xs">
                  {{ match.tournamentName }} · {{ gameTypeLabel(match.gameType) }} · {{ match.groupName || match.round }} · Match {{ match.matchNumber }}
                </p>
                <h2 class="mt-1 truncate font-display text-lg text-white sm:text-xl">{{ playerNames(match) }}</h2>
                <p class="mt-1 text-sm text-arena-mist/70">
                  @if (match.currentPlayerName) {
                    Turn: {{ match.currentPlayerName }} ·
                  }
                  Duration {{ formatDuration(match.durationSeconds) }}
                  @if (match.status === MatchStatus.WAITING || match.status === MatchStatus.READY) {
                    · {{ readyCountLabel(match) }}
                  }
                  @if (realtime.broadcastMatchId() === match.id) {
                    · <span class="text-arena-gold">On broadcast</span>
                  }
                </p>
                @if (matchPlacements(match); as places) {
                  @if (places.length) {
                    <div class="mt-3 rounded-2xl border border-arena-gold/25 bg-arena-gold/5 px-3 py-2">
                      <p class="text-[10px] uppercase tracking-[0.22em] text-arena-gold/70">Standings</p>
                      <ol class="mt-1.5 space-y-1">
                        @for (place of places; track place.place) {
                          <li class="flex items-baseline gap-2 text-sm">
                            <span class="w-8 shrink-0 font-display text-arena-gold">{{ placeLabel(place.place) }}</span>
                            <span class="min-w-0 truncate text-white">{{ place.name }}</span>
                          </li>
                        }
                      </ol>
                    </div>
                  }
                }
              </div>
              <ludo-status-badge class="shrink-0" [status]="match.status" />
            </div>
            @if (match.players.length) {
              <div class="mt-3 flex flex-wrap gap-2">
                @for (player of match.players; track player.userId) {
                  <span class="inline-flex max-w-full items-center gap-2 rounded-full border border-arena-line px-3 py-1 text-xs">
                    <span class="truncate">{{ player.name }}</span>
                    @if (player.eliminated) {
                      <span class="text-piece-red">Removed</span>
                    } @else if (match.status === MatchStatus.WAITING || match.status === MatchStatus.READY) {
                      <span [class.text-arena-gold]="player.ready" [class.text-arena-mist/50]="!player.ready">
                        {{ player.ready ? 'Ready' : 'Waiting' }}
                      </span>
                    }
                    @if ((player.consecutiveAutoTurns ?? 0) > 0 && !player.eliminated) {
                      <span class="whitespace-nowrap text-arena-gold">
                        Auto {{ player.consecutiveAutoTurns }}/{{ maxAutoTurns }}
                      </span>
                    }
                    @if (canRemove(match) && !player.eliminated) {
                      <button
                        type="button"
                        class="shrink-0 text-piece-red hover:underline"
                        (click)="removeSeat(match, player.userId, player.name)"
                      >
                        Remove
                      </button>
                    }
                  </span>
                }
              </div>
            }
            <div class="mt-4 flex flex-wrap gap-2">
              <a class="btn-ghost w-full whitespace-nowrap sm:w-auto" [routerLink]="['/admin/matches', match.id]">Watch</a>
              @if (realtime.broadcastMatchId() === match.id) {
                @if (match.gameType === GameType.SNAKES) {
                  <button type="button" class="btn-ghost whitespace-nowrap" (click)="toggleBroadcastView()">
                    {{ realtime.broadcastView3d() ? '3D view' : '2D view' }}
                  </button>
                }
                <button type="button" class="btn-danger whitespace-nowrap" (click)="stopBroadcast()">
                  Stop broadcast
                </button>
              } @else {
                <button type="button" class="btn-ghost whitespace-nowrap" (click)="run(() => api.broadcast(match.id))">
                  Broadcast
                </button>
              }
              @if (match.status === MatchStatus.READY || match.status === MatchStatus.WAITING) {
                <button
                  type="button"
                  class="btn-gold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40"
                  [disabled]="!allPlayersReady(match)"
                  [title]="allPlayersReady(match) ? '' : 'Every seated player must join the match first'"
                  (click)="run(() => api.start(match.id))"
                >
                  Start
                </button>
              }
              @if (match.status === MatchStatus.LIVE) {
                <button type="button" class="btn-ghost whitespace-nowrap" (click)="run(() => api.pause(match.id))">Pause</button>
              }
              @if (match.status === MatchStatus.PAUSED) {
                <button type="button" class="btn-gold whitespace-nowrap" (click)="run(() => api.resume(match.id))">Resume</button>
              }
              @if (match.status === MatchStatus.LIVE || match.status === MatchStatus.PAUSED || match.status === MatchStatus.COMPLETED) {
                <button type="button" class="btn-ghost whitespace-nowrap" (click)="run(() => api.restart(match.id))">Restart</button>
              }
              @if (match.status !== MatchStatus.COMPLETED && match.status !== MatchStatus.CANCELLED) {
                <button type="button" class="btn-danger whitespace-nowrap" (click)="run(() => api.cancel(match.id))">Cancel</button>
              }
              <button type="button" class="btn-danger whitespace-nowrap" (click)="remove(match)">Delete</button>
            </div>
          </article>
        } @empty {
          <p class="rounded-3xl border border-dashed border-arena-line p-8 text-arena-mist/60">
            No matches in this filter.
          </p>
        }
      </div>
    </div>
  `,
  styles: `
    .btn-ghost {
      border-radius: 999px;
      border: 1px solid var(--color-arena-line);
      padding: 0.4rem 0.9rem;
      font-size: 0.85rem;
      text-align: center;
    }
    .btn-gold {
      border-radius: 999px;
      background: var(--color-arena-gold);
      color: var(--color-arena-ink);
      padding: 0.4rem 0.9rem;
      font-size: 0.85rem;
      font-weight: 600;
    }
    .btn-danger {
      border-radius: 999px;
      border: 1px solid var(--color-piece-red);
      color: var(--color-piece-red);
      padding: 0.4rem 0.9rem;
      font-size: 0.85rem;
    }
  `,
})
export class AdminDashboardPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly api = inject(ArenaApiService);
  readonly realtime = inject(AdminRealtimeService);
  readonly MatchStatus = MatchStatus;
  readonly GameType = GameType;
  readonly maxAutoTurns = MAX_CONSECUTIVE_AUTO_TURNS;
  readonly filters: Filter[] = [
    'ALL',
    MatchStatus.LIVE,
    MatchStatus.WAITING,
    MatchStatus.READY,
    MatchStatus.PAUSED,
    MatchStatus.COMPLETED,
  ];
  readonly filter = signal<Filter>('ALL');
  readonly tournamentId = signal<string | 'ALL'>('ALL');
  readonly error = signal<string | null>(null);
  readonly selectedIds = signal<string[]>([]);
  readonly bulkBusy = signal(false);
  readonly formatDuration = formatDuration;
  readonly playerNames = playerNames;
  readonly gameTypeLabel = gameTypeLabel;
  readonly allPlayersReady = allPlayersReady;
  readonly readyCountLabel = readyCountLabel;
  readonly matchPlacements = matchPlacements;
  readonly placeLabel = placeLabel;

  readonly tournaments = computed(() => {
    const seen = new Map<string, string>();
    for (const match of this.realtime.matches()) {
      seen.set(match.tournamentId, match.tournamentName);
    }
    return [...seen.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name));
  });

  readonly visible = computed(() => {
    const filter = this.filter();
    const tournamentId = this.tournamentId();
    return this.realtime.matches().filter((match) => {
      if (filter !== 'ALL' && match.status !== filter) {
        return false;
      }
      if (tournamentId !== 'ALL' && match.tournamentId !== tournamentId) {
        return false;
      }
      return true;
    });
  });

  readonly allVisibleSelected = computed(() => {
    const visible = this.visible();
    return visible.length > 0 && visible.every((match) => this.selectedIds().includes(match.id));
  });

  async ngOnInit(): Promise<void> {
    const fromQuery = this.route.snapshot.queryParamMap.get('tournamentId');
    if (fromQuery) {
      this.tournamentId.set(fromQuery);
    }
    try {
      const [matches, broadcast] = await Promise.all([this.api.matches(), this.api.currentBroadcast()]);
      this.realtime.matches.set(matches);
      this.realtime.broadcastMatchId.set(broadcast.matchId);
      this.realtime.broadcastView3d.set(broadcast.view3d);
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    }
    this.realtime.subscribe();
  }

  ngOnDestroy(): void {
    this.realtime.unsubscribe();
  }

  labelFor(item: Filter): string {
    return String(item).replace(/_/g, ' ');
  }

  setTournament(value: string): void {
    this.tournamentId.set(value === 'ALL' ? 'ALL' : value);
    const visible = new Set(this.visible().map((match) => match.id));
    this.selectedIds.update((ids) => ids.filter((id) => visible.has(id)));
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tournamentId: value === 'ALL' ? null : value },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  canRemove(match: MatchSummaryDto): boolean {
    return match.status !== MatchStatus.COMPLETED && match.status !== MatchStatus.CANCELLED;
  }

  async removeSeat(match: MatchSummaryDto, userId: string, name: string): Promise<void> {
    const live = match.status === MatchStatus.LIVE || match.status === MatchStatus.PAUSED;
    const message = live
      ? `Remove ${name} from this match? They will be out of the game.`
      : `Remove ${name} from this table?`;
    if (!window.confirm(message)) {
      return;
    }
    await this.run(() => this.api.removePlayer(match.id, userId));
  }

  async run(action: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    }
  }

  async stopBroadcast(): Promise<void> {
    await this.run(async () => {
      await this.api.stopBroadcast();
      this.realtime.broadcastMatchId.set(null);
    });
  }

  async toggleBroadcastView(): Promise<void> {
    const next = !this.realtime.broadcastView3d();
    await this.run(async () => {
      const result = await this.api.setBroadcastView(next);
      this.realtime.broadcastView3d.set(result.view3d);
    });
  }

  isSelected(matchId: string): boolean {
    return this.selectedIds().includes(matchId);
  }

  toggleSelect(matchId: string): void {
    this.selectedIds.update((ids) =>
      ids.includes(matchId) ? ids.filter((id) => id !== matchId) : [...ids, matchId]
    );
  }

  toggleSelectAll(): void {
    if (this.allVisibleSelected()) {
      const visible = new Set(this.visible().map((match) => match.id));
      this.selectedIds.update((ids) => ids.filter((id) => !visible.has(id)));
      return;
    }
    this.selectedIds.set(this.visible().map((match) => match.id));
  }

  async runBulk(action: BulkMatchAction): Promise<void> {
    const matchIds = this.selectedIds();
    if (!matchIds.length) {
      return;
    }
    if (action === 'cancel' && !window.confirm(`Cancel ${matchIds.length} selected match(es)?`)) {
      return;
    }
    if (action === 'delete' && !window.confirm(`Delete ${matchIds.length} selected match(es)? This cannot be undone.`)) {
      return;
    }
    this.bulkBusy.set(true);
    try {
      await this.run(async () => {
        const result = await this.api.bulkMatches(action, matchIds);
        if (action === 'delete') {
          const removed = new Set(result.ok);
          this.realtime.matches.update((matches) => matches.filter((match) => !removed.has(match.id)));
          const broadcastId = this.realtime.broadcastMatchId();
          if (broadcastId && removed.has(broadcastId)) {
            this.realtime.broadcastMatchId.set(null);
          }
        }
        this.selectedIds.update((ids) => ids.filter((id) => !result.ok.includes(id)));
        if (result.failed.length) {
          throw new Error(result.failed.map((row) => row.reason).join(' · '));
        }
      });
    } finally {
      this.bulkBusy.set(false);
    }
  }

  async remove(match: MatchSummaryDto): Promise<void> {
    if (!window.confirm(`Delete match ${match.matchNumber}? This cannot be undone.`)) {
      return;
    }
    await this.run(async () => {
      await this.api.deleteMatch(match.id);
      this.realtime.matches.update((matches) => matches.filter((item) => item.id !== match.id));
      if (this.realtime.broadcastMatchId() === match.id) {
        this.realtime.broadcastMatchId.set(null);
      }
    });
  }
}
