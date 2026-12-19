import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { MatchCommandQueue } from '../matches/match-command-queue.service';
import { GuestService } from './guest.service';
import { RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';
import { Room, RoomSchema } from './schemas/room.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Room.name, schema: RoomSchema }]),
    AuthModule,
    RealtimeModule,
  ],
  controllers: [RoomsController],
  providers: [RoomsService, GuestService, MatchCommandQueue],
  exports: [RoomsService, GuestService],
})
export class RoomsModule {}
