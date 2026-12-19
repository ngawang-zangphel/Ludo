import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ArenaApiService } from '../../../core/api/arena-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { GuestService } from '../../../core/auth/guest.service';
import { gameTypeLabel, httpErrorMessage } from '../../../shared/format';
import { RoomDetailDto } from '@ludo-game/shared-types';

@Component({
  selector: 'ludo-join-room-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="mx-auto max-w-xl px-4 py-10">
      <p class="text-xs uppercase tracking-[0.3em] text-arena-gold">Play with friends</p>
      <h1 class="mt-2 font-display text-3xl font-bold text-white">Join a room</h1>
      <p class="mt-2 text-sm text-arena-mist/70">Enter the code a friend shared. No account needed.</p>

      <section class="mt-8 rounded-3xl border border-arena-line bg-arena-navy/80 p-6">
        <label class="block text-sm text-arena-mist">
          Room code
          <input
            class="mt-1 w-full rounded-xl border border-arena-line bg-arena-ink px-3 py-2 uppercase tracking-[0.3em] text-white outline-none focus:border-arena-gold"
            name="code"
            maxlength="8"
            [(ngModel)]="code"
            (ngModelChange)="onCodeChange()"
            placeholder="K7M2QP"
          />
        </label>
        <label class="mt-4 block text-sm text-arena-mist">
          Your name
          <input
            class="mt-1 w-full rounded-xl border border-arena-line bg-arena-ink px-3 py-2 text-white outline-none focus:border-arena-gold"
            name="name"
            maxlength="24"
            [(ngModel)]="name"
            placeholder="Alex"
          />
        </label>

        @if (preview(); as room) {
          <p class="mt-4 text-sm text-arena-mist/80">
            {{ gameTypeLabel(room.gameType) }} · {{ room.players.length }}/{{ room.maxPlayers }} seated
          </p>
        }

        @if (error()) {
          <p class="mt-4 text-sm text-piece-red">{{ error() }}</p>
        }

        <button
          type="button"
          class="mt-6 w-full rounded-full bg-arena-gold py-2.5 font-display font-semibold text-arena-ink disabled:opacity-50"
          [disabled]="busy()"
          (click)="join()"
        >
          {{ busy() ? 'Joining…' : 'Join room' }}
        </button>
      </section>

      <p class="mt-6 text-center text-sm text-arena-mist/70">
        Want to host?
        <a routerLink="/friends" class="text-arena-gold hover:underline">Create a room</a>
      </p>
    </div>
  `,
})
export class JoinRoomPage implements OnInit {
  private readonly api = inject(ArenaApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly guests = inject(GuestService);

  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly preview = signal<RoomDetailDto | null>(null);
  readonly gameTypeLabel = gameTypeLabel;
  code = '';
  name = '';

  async ngOnInit(): Promise<void> {
    const session = this.auth.user() ?? (await this.guests.restore());
    if (session?.name) {
      this.name = session.name;
    }
    const fromRoute = this.route.snapshot.paramMap.get('code');
    if (fromRoute) {
      this.code = fromRoute.toUpperCase();
      await this.lookup();
      if (this.preview()?.seated) {
        await this.router.navigate(['/room', this.preview()?.code]);
      }
    }
  }

  async onCodeChange(): Promise<void> {
    this.code = this.code.toUpperCase();
    if (this.code.replace(/[^A-Z0-9]/g, '').length >= 6) {
      await this.lookup();
    } else {
      this.preview.set(null);
    }
  }

  async join(): Promise<void> {
    if (this.name.trim().length < 2) {
      this.error.set('Enter a name between 2 and 24 characters');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const room = await this.api.joinRoom(this.code, { name: this.name.trim() });
      this.guests.remember(room.you);
      await this.router.navigate(['/room', room.code]);
    } catch (error) {
      this.error.set(httpErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async lookup(): Promise<void> {
    try {
      this.preview.set(await this.api.roomByCode(this.code));
      this.error.set(null);
    } catch (error) {
      this.preview.set(null);
      this.error.set(httpErrorMessage(error));
    }
  }
}
