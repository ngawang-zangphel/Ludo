import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BroadcastStateDto } from '@ludo-game/shared-types';
import { RealtimeService } from '../realtime/realtime.service';
import { logEvent } from '../common/logger';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema()
export class BroadcastSetting {
  @Prop({ required: true, unique: true, default: 'global' })
  key!: string;

  @Prop({ type: Types.ObjectId, ref: 'Match', default: null })
  matchId!: Types.ObjectId | null;

  @Prop({ default: false })
  view3d!: boolean;

  @Prop({ default: true })
  lockSpectators!: boolean;
}

export type BroadcastSettingDocument = HydratedDocument<BroadcastSetting>;
export const BroadcastSettingSchema = SchemaFactory.createForClass(BroadcastSetting);

@Injectable()
export class BroadcastService {
  private matchId: string | null = null;
  private view3d = false;
  private lockSpectators = true;

  constructor(
    @InjectModel(BroadcastSetting.name)
    private readonly settings: Model<BroadcastSettingDocument>,
    private readonly realtime: RealtimeService
  ) {}

  currentMatchId(): string | null {
    return this.matchId;
  }

  currentView3d(): boolean {
    return this.view3d;
  }

  currentLockSpectators(): boolean {
    return this.lockSpectators;
  }

  canSpectate(matchId: string): boolean {
    if (!this.lockSpectators) {
      return true;
    }
    return this.matchId === matchId;
  }

  settingsPayload(): { matchId: string | null; view3d: boolean; lockSpectators: boolean } {
    return {
      matchId: this.matchId,
      view3d: this.view3d,
      lockSpectators: this.lockSpectators,
    };
  }

  async restore(): Promise<void> {
    const row = await this.settings.findOne({ key: 'global' }).exec();
    this.matchId = row?.matchId ? String(row.matchId) : null;
    this.view3d = row?.view3d === true;
    this.lockSpectators = row?.lockSpectators !== false;
  }

  async setMatch(matchId: string | null): Promise<string | null> {
    this.matchId = matchId;
    await this.settings.findOneAndUpdate(
      { key: 'global' },
      {
        key: 'global',
        matchId: matchId ? new Types.ObjectId(matchId) : null,
        view3d: this.view3d,
        lockSpectators: this.lockSpectators,
      },
      { upsert: true }
    );
    this.emitSettings();
    logEvent('Broadcast match changed', { matchId: matchId ?? '' });
    return this.matchId;
  }

  async setView3d(view3d: boolean): Promise<boolean> {
    this.view3d = view3d;
    await this.settings.findOneAndUpdate(
      { key: 'global' },
      { $set: { view3d } },
      { upsert: true }
    );
    const payload = { view3d: this.view3d };
    this.realtime.emitToBroadcast('broadcast-view-changed', payload);
    this.realtime.emitToAdmin('broadcast-view-changed', payload);
    logEvent('Broadcast view changed', { view3d: this.view3d ? '3d' : '2d' });
    return this.view3d;
  }

  async setLockSpectators(lockSpectators: boolean): Promise<boolean> {
    this.lockSpectators = lockSpectators;
    await this.settings.findOneAndUpdate(
      { key: 'global' },
      { $set: { lockSpectators } },
      { upsert: true }
    );
    this.emitSettings();
    logEvent('Broadcast spectator lock changed', { lock: this.lockSpectators ? 'on' : 'off' });
    return this.lockSpectators;
  }

  snapshot(): BroadcastStateDto {
    return {
      matchId: this.matchId,
      match: null,
      view3d: this.view3d,
      lockSpectators: this.lockSpectators,
      liveMatches: [],
    };
  }

  private emitSettings(): void {
    const payload = this.settingsPayload();
    this.realtime.emitToBroadcast('broadcast-match-changed', payload);
    this.realtime.emitToAdmin('broadcast-match-changed', payload);
  }
}
