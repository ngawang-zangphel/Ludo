import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  DEFAULT_DISCONNECT_RULES,
  DEFAULT_LUDO_RULES,
  GameType,
  isSnakesRules,
  ImportPlayersResultDto,
  ParticipantDto,
  ParticipantStatus,
  resolveMarriageRules,
  resolveSnakesRules,
  maxPlayersForGame,
  TournamentDto,
  TournamentSnakesRulesUpdateDto,
  TournamentStatus,
  validateSnakesLayout,
} from '@ludo-game/shared-types';
import { Tournament, TournamentDocument } from './schemas/tournament.schema';
import {
  TournamentParticipant,
  TournamentParticipantDocument,
} from './schemas/participant.schema';
import {
  CreateTournamentDto,
  ImportPlayersDto,
  RegisterParticipantDto,
  UpdateTournamentSnakesRulesDto,
} from './dto/tournament.dto';
import { UsersService } from '../users/users.service';
import { toObjectIdString } from '../common/types';
import { logEvent } from '../common/logger';
import { MatchesService } from '../matches/matches.service';

@Injectable()
export class TournamentsService {
  constructor(
    @InjectModel(Tournament.name) private readonly tournaments: Model<TournamentDocument>,
    @InjectModel(TournamentParticipant.name)
    private readonly participants: Model<TournamentParticipantDocument>,
    private readonly users: UsersService,
    private readonly matches: MatchesService
  ) {}

  async create(dto: CreateTournamentDto): Promise<TournamentDto> {
    const gameType =
      dto.gameType === GameType.SNAKES
        ? GameType.SNAKES
        : dto.gameType === GameType.MARRIAGE
          ? GameType.MARRIAGE
          : GameType.LUDO;
    const rules =
      gameType === GameType.SNAKES
        ? resolveSnakesRules({
            levelId: dto.snakesLevelId,
            layout: dto.snakesLayout,
            winnerCap: dto.snakesWinnerCap,
          })
        : gameType === GameType.MARRIAGE
          ? resolveMarriageRules({
              deckCount: dto.marriageDeckCount,
              allowDubleeWin: false,
            })
          : DEFAULT_LUDO_RULES;
    if (gameType === GameType.SNAKES && isSnakesRules(rules)) {
      const layoutError = validateSnakesLayout(rules.layout);
      if (layoutError) {
        throw new BadRequestException(layoutError);
      }
    }
    const tournament = await this.tournaments.create({
      name: dto.name,
      status: TournamentStatus.REGISTRATION,
      gameType,
      rules,
      disconnectRules: DEFAULT_DISCONNECT_RULES,
      rounds: dto.rounds ?? [
        { name: 'ROUND_1', number: 1 },
        { name: 'SEMI_FINAL', number: 2 },
        { name: 'FINAL', number: 3 },
      ],
    });
    logEvent('Tournament created', { tournamentId: toObjectIdString(tournament._id), name: dto.name });
    return this.toDto(tournament, { playerCount: 0, tableCount: 0 });
  }

  async list(): Promise<TournamentDto[]> {
    const rows = await this.tournaments.find().sort({ createdAt: -1 }).exec();
    const ids = rows.map((row) => row._id);
    const [playerRows, tableCounts] = await Promise.all([
      this.participants
        .aggregate<{ _id: Types.ObjectId; count: number }>([
          { $match: { tournamentId: { $in: ids } } },
          { $group: { _id: '$tournamentId', count: { $sum: 1 } } },
        ])
        .exec(),
      this.matches.countByTournamentIds(ids.map((id) => toObjectIdString(id))),
    ]);
    const playerCounts = new Map(
      playerRows.map((row) => [toObjectIdString(row._id), row.count] as const)
    );
    return rows.map((row) => {
      const id = toObjectIdString(row._id);
      return this.toDto(row, {
        playerCount: playerCounts.get(id) ?? 0,
        tableCount: tableCounts.get(id) ?? 0,
      });
    });
  }

  async get(id: string): Promise<TournamentDto> {
    return this.withCounts(await this.require(id));
  }

  async setStatus(id: string, status: TournamentStatus): Promise<TournamentDto> {
    const tournament = await this.require(id);
    tournament.status = status;
    await tournament.save();
    return this.withCounts(tournament);
  }

  async rename(id: string, name: string): Promise<TournamentDto> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new BadRequestException('Tournament name is required');
    }
    const tournament = await this.require(id);
    tournament.name = trimmed;
    await tournament.save();
    logEvent('Tournament renamed', { tournamentId: id, name: trimmed });
    return this.withCounts(tournament);
  }

  async duplicate(id: string): Promise<TournamentDto> {
    const source = await this.require(id);
    const copy = await this.tournaments.create({
      name: `${source.name} (copy)`,
      status: TournamentStatus.REGISTRATION,
      gameType: source.gameType,
      rules: structuredClone(source.rules),
      disconnectRules: structuredClone(source.disconnectRules),
      rounds: source.rounds.map((round) => ({ name: round.name, number: round.number })),
    });

    const sourceParticipants = await this.participants
      .find({ tournamentId: source._id })
      .sort({ seed: 1 })
      .exec();
    if (sourceParticipants.length > 0) {
      await this.participants.insertMany(
        sourceParticipants.map((participant) => ({
          tournamentId: copy._id,
          userId: participant.userId,
          seed: participant.seed,
          status: ParticipantStatus.REGISTERED,
        }))
      );
    }

    logEvent('Tournament duplicated', {
      tournamentId: toObjectIdString(copy._id),
      sourceId: id,
      name: copy.name,
      playerCount: sourceParticipants.length,
    });
    return this.toDto(copy, { playerCount: sourceParticipants.length, tableCount: 0 });
  }

  async updateSnakesRules(
    id: string,
    dto: UpdateTournamentSnakesRulesDto
  ): Promise<TournamentSnakesRulesUpdateDto> {
    const tournament = await this.require(id);
    if (tournament.gameType !== GameType.SNAKES || !isSnakesRules(tournament.rules)) {
      throw new BadRequestException('This tournament is not Snakes & Ladders');
    }
    if (!dto.snakesLevelId && !dto.snakesLayout && dto.winnerCap == null) {
      throw new BadRequestException('Choose a board preset, layout, or winner count');
    }
    const rules = resolveSnakesRules({
      extraTurnOnSix: tournament.rules.extraTurnOnSix,
      exactRollRequiredForFinish: tournament.rules.exactRollRequiredForFinish,
      winnerCap: dto.winnerCap ?? tournament.rules.winnerCap,
      levelId: dto.snakesLevelId ?? tournament.rules.levelId,
      layout: dto.snakesLayout ?? tournament.rules.layout,
    });
    const layoutError = validateSnakesLayout(rules.layout);
    if (layoutError) {
      throw new BadRequestException(layoutError);
    }
    tournament.rules = rules;
    await tournament.save();
    logEvent('Tournament snakes board updated', {
      tournamentId: id,
      levelId: rules.levelId,
    });
    const reset = await this.matches.resetActiveSnakesMatches(id);
    return {
      tournament: await this.withCounts(tournament),
      resetMatchIds: reset.ok,
      failed: reset.failed,
    };
  }

  async register(tournamentId: string, dto: RegisterParticipantDto): Promise<ParticipantDto> {
    const tournament = await this.require(tournamentId);
    const user = await this.users.findById(dto.userId);
    const count = await this.participants.countDocuments({ tournamentId: tournament._id });
    const participant = await this.participants.create({
      tournamentId: tournament._id,
      userId: user._id,
      seed: count + 1,
      status: ParticipantStatus.REGISTERED,
    });
    return {
      id: toObjectIdString(participant._id),
      tournamentId,
      userId: toObjectIdString(user._id),
      name: user.name,
      email: user.email,
      seed: participant.seed,
      status: participant.status,
    };
  }

  async listParticipants(tournamentId: string): Promise<ParticipantDto[]> {
    const rows = await this.participants.find({ tournamentId: new Types.ObjectId(tournamentId) }).exec();
    const result: ParticipantDto[] = [];
    for (const row of rows) {
      const user = await this.users.findById(toObjectIdString(row.userId));
      result.push({
        id: toObjectIdString(row._id),
        tournamentId,
        userId: toObjectIdString(user._id),
        name: user.name,
        email: user.email,
        seed: row.seed,
        status: row.status,
        finalRank: row.finalRank,
      });
    }
    return result.sort((a, b) => a.seed - b.seed);
  }

  async advance(tournamentId: string, fromRoundNumber: number): Promise<void> {
    const tournament = await this.require(tournamentId);
    const round = tournament.rounds.find((item) => item.number === fromRoundNumber);
    const nextRound = tournament.rounds.find((item) => item.number === fromRoundNumber + 1);
    if (!round) {
      throw new BadRequestException('Round not found');
    }
    const matches = await this.matches.list({ tournamentId });
    const completed = matches.filter(
      (match) => match.roundNumber === fromRoundNumber && match.status === 'COMPLETED'
    );
    const winners = completed
      .map((match) => match.winnerIds[0])
      .filter((id): id is string => Boolean(id));
    if (winners.length === 0) {
      throw new BadRequestException('No winners to advance');
    }
    if (!nextRound || winners.length === 1) {
      tournament.status = TournamentStatus.COMPLETED;
      await tournament.save();
      const winnerId = winners[0];
      if (winnerId) {
        await this.participants.findOneAndUpdate(
          { tournamentId: tournament._id, userId: new Types.ObjectId(winnerId) },
          { status: ParticipantStatus.WINNER, finalRank: 1 }
        );
      }
      return;
    }

    const existing = matches.filter((match) => match.roundNumber === nextRound.number);
    let matchNumber =
      matches.reduce((max, match) => Math.max(max, match.matchNumber), 0) + 1;
    const groupSize = maxPlayersForGame(tournament.gameType);
    for (let index = 0; index < winners.length; index += groupSize) {
      const group = winners.slice(index, index + groupSize);
      if (group.length < 2) {
        break;
      }
      if (existing.some((match) => match.players.some((player) => group.includes(player.userId)))) {
        continue;
      }
      await this.matches.create({
        tournamentId,
        round: nextRound.name,
        roundNumber: nextRound.number,
        matchNumber,
        playerUserIds: group,
      });
      matchNumber += 1;
    }
    tournament.status = TournamentStatus.LIVE;
    await tournament.save();
  }

  async importPlayers(tournamentId: string, dto: ImportPlayersDto): Promise<ImportPlayersResultDto> {
    const tournament = await this.require(tournamentId);
    const uniqueIds = [...new Set(dto.userIds.filter(Boolean))];
    if (!uniqueIds.length) {
      throw new BadRequestException('Select at least one player to import');
    }

    const registered: string[] = [];
    const alreadyRegistered: string[] = [];
    const failed: ImportPlayersResultDto['failed'] = [];

    for (const userId of uniqueIds) {
      try {
        const existing = await this.participants
          .findOne({ tournamentId: tournament._id, userId: new Types.ObjectId(userId) })
          .exec();
        if (existing) {
          alreadyRegistered.push(userId);
          continue;
        }
        await this.register(tournamentId, { userId });
        registered.push(userId);
      } catch (error) {
        failed.push({
          matchId: userId,
          reason: error instanceof Error ? error.message : 'Could not register that player',
        });
      }
    }

    const readyIds = uniqueIds.filter((id) => !failed.some((row) => row.matchId === id));
    const leftover: ImportPlayersResultDto['leftover'] = [];
    const seated: string[] = [];
    const matchIds: string[] = [];

    if (dto.seat !== false && readyIds.length >= 2) {
      const round =
        tournament.rounds.find((item) => item.number === (dto.roundNumber ?? tournament.rounds[0]?.number)) ??
        tournament.rounds[0];
      const { groups, leftoverIds } = chunkPlayerIds(readyIds, maxPlayersForGame(tournament.gameType));
      for (const leftoverId of leftoverIds) {
        leftover.push({
          userId: leftoverId,
          name: (await this.users.findById(leftoverId).catch(() => null))?.name ?? leftoverId,
        });
      }

      let matchNumber: number | undefined;
      for (const group of groups) {
        if (group.length < 2) {
          continue;
        }
        try {
          const created = await this.matches.create({
            tournamentId,
            round: round?.name,
            roundNumber: round?.number,
            matchNumber,
            playerUserIds: group,
          });
          matchNumber = created.matchNumber + 1;
          matchIds.push(created.id);
          seated.push(...group);
        } catch (error) {
          failed.push({
            matchId: group[0] ?? tournamentId,
            reason: error instanceof Error ? error.message : 'Could not seat that group',
          });
        }
      }

      if (matchIds.length && tournament.status !== TournamentStatus.COMPLETED) {
        tournament.status = TournamentStatus.LIVE;
        await tournament.save();
      }
    } else if (dto.seat !== false && readyIds.length === 1) {
      const leftoverId = readyIds[0];
      if (leftoverId) {
        const user = await this.users.findById(leftoverId).catch(() => null);
        leftover.push({ userId: leftoverId, name: user?.name ?? leftoverId });
      }
    }

    logEvent('Players imported into tournament', {
      tournamentId,
      registered: registered.length,
      seated: seated.length,
      leftover: leftover.length,
    });

    return { registered, alreadyRegistered, seated, leftover, matchIds, failed };
  }

  async remove(id: string): Promise<{ ok: true }> {
    const tournament = await this.require(id);
    await this.matches.removeByTournamentId(id);
    await this.participants.deleteMany({ tournamentId: tournament._id }).exec();
    await this.tournaments.deleteOne({ _id: tournament._id }).exec();
    logEvent('Tournament deleted', { tournamentId: id, name: tournament.name });
    return { ok: true };
  }

  private async require(id: string): Promise<TournamentDocument> {
    const tournament = await this.tournaments.findById(id).exec();
    if (!tournament) {
      throw new NotFoundException('Tournament not found');
    }
    return tournament;
  }

  private async withCounts(tournament: TournamentDocument): Promise<TournamentDto> {
    const id = toObjectIdString(tournament._id);
    const [playerCount, tableCounts] = await Promise.all([
      this.participants.countDocuments({ tournamentId: tournament._id }),
      this.matches.countByTournamentIds([id]),
    ]);
    return this.toDto(tournament, {
      playerCount,
      tableCount: tableCounts.get(id) ?? 0,
    });
  }

  private toDto(
    tournament: TournamentDocument,
    counts: { playerCount: number; tableCount: number }
  ): TournamentDto {
    return {
      id: toObjectIdString(tournament._id),
      name: tournament.name,
      status: tournament.status,
      gameType: tournament.gameType ?? GameType.LUDO,
      rules: tournament.rules,
      disconnectRules: tournament.disconnectRules,
      rounds: tournament.rounds,
      playerCount: counts.playerCount,
      tableCount: counts.tableCount,
      createdAt: tournament.createdAt?.toISOString() ?? new Date().toISOString(),
      updatedAt: tournament.updatedAt?.toISOString() ?? new Date().toISOString(),
    };
  }
}

function chunkPlayerIds(
  ids: string[],
  groupSize: number
): { groups: string[][]; leftoverIds: string[] } {
  const size = Math.max(2, Math.min(12, Math.floor(groupSize)));
  const queue = [...ids];
  const groups: string[][] = [];
  while (queue.length >= size) {
    groups.push(queue.splice(0, size));
  }
  if (queue.length === 1 && groups.length > 0) {
    const last = groups[groups.length - 1];
    const extra = last?.pop();
    const pair = queue.shift();
    if (extra && pair) {
      groups.push([extra, pair]);
    }
  } else if (queue.length >= 2) {
    groups.push(queue.splice(0, queue.length));
  }
  return { groups, leftoverIds: queue };
}
