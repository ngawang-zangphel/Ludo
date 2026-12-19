import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { GuestSessionDto, RoomDetailDto } from '@ludo-game/shared-types';
import { GuestService } from './guest.service';
import { RoomsService } from './rooms.service';
import { CreateRoomBodyDto, JoinRoomBodyDto } from './dto/room.dto';

@Controller('rooms')
export class RoomsController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly guests: GuestService
  ) {}

  @Get('session')
  session(@Req() request: Request): { you: GuestSessionDto | null } {
    return { you: this.guests.current(request) };
  }

  @Post()
  async create(
    @Body() dto: CreateRoomBodyDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<RoomDetailDto> {
    const actor = this.guests.ensure(request, response, dto.name);
    return this.rooms.create(actor, dto);
  }

  @Get('code/:code')
  get(@Param('code') code: string, @Req() request: Request): Promise<RoomDetailDto> {
    return this.rooms.getByCode(code, this.guests.current(request));
  }

  @Post('code/:code/join')
  async join(
    @Param('code') code: string,
    @Body() dto: JoinRoomBodyDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<RoomDetailDto> {
    const actor = this.guests.ensure(request, response, dto.name);
    return this.rooms.join(code, actor);
  }

  @Post('code/:code/start')
  async start(
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<RoomDetailDto> {
    const actor = this.guests.ensure(request, response);
    return this.rooms.start(code, actor);
  }

  @Post('code/:code/leave')
  async leave(
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<RoomDetailDto> {
    const actor = this.guests.ensure(request, response);
    return this.rooms.leave(code, actor);
  }
}
