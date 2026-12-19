import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { GuestSessionDto, ROOM_NAME_MAX, ROOM_NAME_MIN } from '@ludo-game/shared-types';
import { AuthService } from '../auth/auth.service';

interface GuestJwtPayload {
  sub: string;
  name: string;
  typ: 'guest';
}

@Injectable()
export class GuestService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly auth: AuthService
  ) {}

  get cookieName(): string {
    return this.config.get<string>('GUEST_COOKIE_NAME', 'ludo_guest');
  }

  current(request: Request): GuestSessionDto | null {
    const user = this.auth.verifyToken(request.cookies?.[this.auth.cookieName]);
    if (user) {
      return { id: user.id, name: user.name, guest: false };
    }
    return this.verifyGuest(request.cookies?.[this.cookieName]);
  }

  ensure(request: Request, response: Response, name?: string): GuestSessionDto {
    const existing = this.current(request);
    const nextName = this.normalizeName(name) ?? existing?.name;
    if (existing && (!nextName || nextName === existing.name)) {
      return existing;
    }
    if (existing && !existing.guest && nextName) {
      return existing;
    }
    if (!nextName) {
      throw new BadRequestException('Enter a name between 2 and 24 characters');
    }
    const session: GuestSessionDto = {
      id: existing?.guest ? existing.id : new Types.ObjectId().toString(),
      name: nextName,
      guest: true,
    };
    this.setCookie(response, session);
    return session;
  }

  verifyGuest(token: string | undefined): GuestSessionDto | null {
    if (!token) {
      return null;
    }
    try {
      const payload = this.jwt.verify<GuestJwtPayload>(token);
      if (payload.typ !== 'guest' || !payload.sub || !payload.name) {
        return null;
      }
      return { id: payload.sub, name: payload.name, guest: true };
    } catch {
      return null;
    }
  }

  normalizeName(name: string | undefined): string | null {
    const trimmed = name?.trim() ?? '';
    if (trimmed.length < ROOM_NAME_MIN || trimmed.length > ROOM_NAME_MAX) {
      return null;
    }
    return trimmed;
  }

  private setCookie(response: Response, session: GuestSessionDto): void {
    const token = this.jwt.sign({
      sub: session.id,
      name: session.name,
      typ: 'guest',
    } satisfies GuestJwtPayload);
    const configured = this.config.get<string>('COOKIE_SECURE');
    const secure =
      configured !== undefined && configured !== ''
        ? configured === 'true'
        : process.env.NODE_ENV === 'production';
    response.cookie(this.cookieName, token, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }
}
