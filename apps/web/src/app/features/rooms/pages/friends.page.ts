import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { GameType, SnakesLevelId } from '@ludo-game/shared-types';
import { ArenaApiService } from '../../../core/api/arena-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { GuestService } from '../../../core/auth/guest.service';
import { httpErrorMessage } from '../../../shared/format';
import { SnakesPresetPickerComponent } from '../../game/components/snakes-preset-picker/snakes-preset-picker';

@Component({
  selector: 'ludo-friends-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, SnakesPresetPickerComponent],
  template: `
    <div class="mx-auto max-w-xl px-4 py-10">
      <p class="text-xs uppercase tracking-[0.3em] text-arena-gold">Play with friends</p>
      <h1 class="mt-2 font-display text-3xl font-bold text-white">Create a room</h1>
      <p class="mt-2 text-sm text-arena-mist/70">
        No account needed. Share the code and play Ludo or Snakes & Ladders on separate devices.
      </p>

      <section class="mt-8 rounded-3xl border border-arena-line bg-arena-navy/80 p-6">
        <label class="block text-sm text-arena-mist">
          Your name
          <input
            class="mt-1 w-full rounded-xl border border-arena-line bg-arena-ink px-3 py-2 text-white outline-none focus:border-arena-gold"
            name="name"
            maxlength="24"
            [(ngModel)]="name"
            placeholder="Alex"
          />
        </label>

        <p class="mt-6 text-xs uppercase tracking-[0.25em] text-arena-gold/80">Game</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            class="rounded-full px-4 py-2 text-sm"
            [class.bg-arena-gold]="gameType() === GameType.LUDO"
            [class.text-arena-ink]="gameType() === GameType.LUDO"
            [class.border]="gameType() !== GameType.LUDO"
            [class.border-arena-line]="gameType() !== GameType.LUDO"
            [class.text-arena-mist]="gameType() !== GameType.LUDO"
            (click)="gameType.set(GameType.LUDO)"
          >
            Ludo
          </button>
          <button
            type="button"
            class="rounded-full px-4 py-2 text-sm"
            [class.bg-arena-gold]="gameType() === GameType.SNAKES"
            [class.text-arena-ink]="gameType() === GameType.SNAKES"
            [class.border]="gameType() !== GameType.SNAKES"
            [class.border-arena-line]="gameType() !== GameType.SNAKES"
            [class.text-arena-mist]="gameType() !== GameType.SNAKES"
            (click)="gameType.set(GameType.SNAKES)"
          >
            Snakes & Ladders
          </button>
        </div>

        @if (gameType() === GameType.SNAKES) {
          <div class="mt-5">
            <arena-snakes-preset-picker
              [value]="snakesLevelId()"
              [showCustom]="false"
              (valueChange)="snakesLevelId.set($event)"
            />
          </div>
        }

        @if (error()) {
          <p class="mt-4 text-sm text-piece-red">{{ error() }}</p>
        }

        <button
          type="button"
          class="mt-6 w-full rounded-full bg-arena-gold py-2.5 font-display font-semibold text-arena-ink disabled:opacity-50"
          [disabled]="busy()"
          (click)="create()"
        >
          {{ busy() ? 'Creating…' : 'Create room' }}
        </button>
      </section>

      <p class="mt-6 text-center text-sm text-arena-mist/70">
        Have a code?
        <a routerLink="/join" class="text-arena-gold hover:underline">Join a room</a>
        ·
        <a routerLink="/local" class="text-arena-gold hover:underline">Hot-seat</a>
      </p>
    </div>
  `,
})
export class FriendsPage implements OnInit {
  private readonly api = inject(ArenaApiService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly guests = inject(GuestService);

  readonly GameType = GameType;
  readonly gameType = signal<GameType.LUDO | GameType.SNAKES>(GameType.LUDO);
  readonly snakesLevelId = signal<SnakesLevelId>(SnakesLevelId.CLASSIC);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  name = '';

  async ngOnInit(): Promise<void> {
    const session = this.auth.user() ?? (await this.guests.restore());
    if (session?.name) {
      this.name = session.name;
    }
  }

  async create(): Promise<void> {
    if (this.name.trim().length < 2) {
      this.error.set('Enter a name between 2 and 24 characters');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const room = await this.api.createRoom({
        name: this.name.trim(),
        gameType: this.gameType(),
        snakesLevelId: this.gameType() === GameType.SNAKES ? this.snakesLevelId() : undefined,
      });
      this.guests.remember(room.you);
      await this.router.navigate(['/room', room.code]);
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
