import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import {
  ImportPlayersResultDto,
  ParticipantDto,
  TournamentDto,
  TournamentSnakesRulesUpdateDto,
  UserRole,
} from '@ludo-game/shared-types';
import { TournamentsService } from './tournaments.service';
import {
  CreateTournamentDto,
  ImportPlayersDto,
  RegisterParticipantDto,
  RenameTournamentDto,
  UpdateTournamentSnakesRulesDto,
  UpdateTournamentStatusDto,
} from './dto/tournament.dto';
import { AuthGuard } from '../common/auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';

@Controller('tournaments')
@UseGuards(AuthGuard, RolesGuard)
export class TournamentsController {
  constructor(private readonly tournaments: TournamentsService) {}

  @Get()
  list(): Promise<TournamentDto[]> {
    return this.tournaments.list();
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<TournamentDto> {
    return this.tournaments.get(id);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  create(@Body() dto: CreateTournamentDto): Promise<TournamentDto> {
    return this.tournaments.create(dto);
  }

  @Post(':id/duplicate')
  @Roles(UserRole.ADMIN)
  duplicate(@Param('id') id: string): Promise<TournamentDto> {
    return this.tournaments.duplicate(id);
  }

  @Patch(':id/name')
  @Roles(UserRole.ADMIN)
  rename(@Param('id') id: string, @Body() dto: RenameTournamentDto): Promise<TournamentDto> {
    return this.tournaments.rename(id, dto.name);
  }

  @Patch(':id/status')
  @Roles(UserRole.ADMIN)
  setStatus(@Param('id') id: string, @Body() dto: UpdateTournamentStatusDto): Promise<TournamentDto> {
    return this.tournaments.setStatus(id, dto.status);
  }

  @Patch(':id/snakes-rules')
  @Roles(UserRole.ADMIN)
  updateSnakesRules(
    @Param('id') id: string,
    @Body() dto: UpdateTournamentSnakesRulesDto
  ): Promise<TournamentSnakesRulesUpdateDto> {
    return this.tournaments.updateSnakesRules(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  remove(@Param('id') id: string): Promise<{ ok: true }> {
    return this.tournaments.remove(id);
  }

  @Get(':id/participants')
  participants(@Param('id') id: string): Promise<ParticipantDto[]> {
    return this.tournaments.listParticipants(id);
  }

  @Post(':id/participants')
  @Roles(UserRole.ADMIN)
  register(@Param('id') id: string, @Body() dto: RegisterParticipantDto): Promise<ParticipantDto> {
    return this.tournaments.register(id, dto);
  }

  @Post(':id/rounds/:roundNumber/advance')
  @Roles(UserRole.ADMIN)
  advance(@Param('id') id: string, @Param('roundNumber') roundNumber: string): Promise<{ ok: true }> {
    return this.tournaments.advance(id, Number(roundNumber)).then(() => ({ ok: true }));
  }

  @Post(':id/import-players')
  @Roles(UserRole.ADMIN)
  importPlayers(
    @Param('id') id: string,
    @Body() dto: ImportPlayersDto
  ): Promise<ImportPlayersResultDto> {
    return this.tournaments.importPlayers(id, dto);
  }
}
