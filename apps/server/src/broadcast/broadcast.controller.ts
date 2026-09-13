import { Body, Controller, Delete, Get, Patch, UseGuards } from '@nestjs/common';
import { BroadcastStateDto, UserRole } from '@ludo-game/shared-types';
import { BroadcastService } from './broadcast.service';
import { MatchesService } from '../matches/matches.service';
import { AuthGuard } from '../common/auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';

@Controller('broadcast')
export class BroadcastController {
  constructor(
    private readonly broadcast: BroadcastService,
    private readonly matches: MatchesService
  ) {}

  @Get()
  async current(): Promise<BroadcastStateDto> {
    const matchId = this.broadcast.currentMatchId();
    const view3d = this.broadcast.currentView3d();
    if (!matchId) {
      return { matchId: null, match: null, view3d };
    }
    const match = await this.matches.getDetail(matchId);
    return { matchId, match, view3d };
  }

  @Patch('view')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async setView(@Body() body: { view3d?: boolean }): Promise<{ view3d: boolean }> {
    const view3d = await this.broadcast.setView3d(body?.view3d === true);
    return { view3d };
  }

  @Delete()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  stop(): Promise<{ matchId: null }> {
    return this.matches.clearBroadcast();
  }
}
