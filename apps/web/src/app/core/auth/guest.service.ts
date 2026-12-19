import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { GuestSessionDto } from '@ludo-game/shared-types';
import { firstValueFrom } from 'rxjs';

import { SocketService } from '../socket/socket.service';

@Injectable({ providedIn: 'root' })
export class GuestService {
  private readonly http = inject(HttpClient);
  private readonly sockets = inject(SocketService);
  readonly you = signal<GuestSessionDto | null>(null);

  async restore(): Promise<GuestSessionDto | null> {
    try {
      const response = await firstValueFrom(
        this.http.get<{ you: GuestSessionDto | null }>('/api/rooms/session')
      );
      this.you.set(response.you);
      return response.you;
    } catch {
      this.you.set(null);
      return null;
    }
  }

  remember(you: GuestSessionDto | null): void {
    this.you.set(you);
    if (you) {
      this.sockets.reconnect();
    }
  }
}
