import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { BroadcastStateDto, MatchDetailDto, MatchStatus, UserRole } from '@ludo-game/shared-types';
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
    const lockSpectators = this.broadcast.currentLockSpectators();
    const liveMatches = lockSpectators
      ? []
      : await this.matches.listByStatus([MatchStatus.LIVE, MatchStatus.PAUSED]);
    if (!matchId) {
      return { matchId: null, match: null, view3d, lockSpectators, liveMatches };
    }
    const match = await this.matches.getDetail(matchId);
    return { matchId, match, view3d, lockSpectators, liveMatches };
  }

  @Get('watch/:matchId')
  async watch(@Param('matchId') matchId: string): Promise<MatchDetailDto> {
    if (!this.broadcast.canSpectate(matchId)) {
      throw new ForbiddenException('Spectators can only watch the live broadcast');
    }
    return this.matches.getDetail(matchId, null, { revealAll: true });
  }

  @Patch('view')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async setView(@Body() body: { view3d?: boolean }): Promise<{ view3d: boolean }> {
    const view3d = await this.broadcast.setView3d(body?.view3d === true);
    return { view3d };
  }

  @Patch('lock')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async setLock(
    @Body() body: { lockSpectators?: boolean }
  ): Promise<{ lockSpectators: boolean }> {
    const lockSpectators = await this.broadcast.setLockSpectators(body?.lockSpectators !== false);
    return { lockSpectators };
  }

  @Delete()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  stop(): Promise<{ matchId: null }> {
    return this.matches.clearBroadcast();
  }
}
