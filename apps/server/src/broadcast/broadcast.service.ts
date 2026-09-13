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

  @Prop({ default: true })
  view3d!: boolean;
}

export type BroadcastSettingDocument = HydratedDocument<BroadcastSetting>;
export const BroadcastSettingSchema = SchemaFactory.createForClass(BroadcastSetting);

@Injectable()
export class BroadcastService {
  private matchId: string | null = null;
  private view3d = true;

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

  async restore(): Promise<void> {
    const row = await this.settings.findOne({ key: 'global' }).exec();
    this.matchId = row?.matchId ? String(row.matchId) : null;
    this.view3d = row?.view3d !== false;
  }

  async setMatch(matchId: string | null): Promise<string | null> {
    this.matchId = matchId;
    await this.settings.findOneAndUpdate(
      { key: 'global' },
      { key: 'global', matchId: matchId ? new Types.ObjectId(matchId) : null, view3d: this.view3d },
      { upsert: true }
    );
    this.realtime.emitToBroadcast('broadcast-match-changed', { matchId, view3d: this.view3d });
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

  snapshot(): BroadcastStateDto {
    return { matchId: this.matchId, match: null, view3d: this.view3d };
  }
}
