import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import { AuthGuard } from 'src/common/guards/auth/auth.guard';
import { RolesGuard } from 'src/common/guards/auth/roles.guard';
import { DataHandler } from 'src/common/modules/base/entity/data.class';

/**
 * Protects job endpoints (CR-0013). Allowed callers:
 *  1. internal cron: header `X-Cron-Key` equal to env CRON_INTERNAL_KEY (at least 16 chars; if the env is unset this path is disabled), or
 *  2. a normal authenticated user (JWT/basic) who passes RolesGuard.
 * Everything else gets 401/403 (the endpoint used to be fully open).
 */
@Injectable()
export class CronOrAuthGuard implements CanActivate {
  private readonly authGuard: AuthGuard;
  private readonly rolesGuard: RolesGuard;

  constructor(reflector: Reflector) {
    this.authGuard = new AuthGuard(reflector);
    this.rolesGuard = new RolesGuard(reflector);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (this.hasValidCronKey(req.headers['x-cron-key'])) {
      req.user = req.user || new DataHandler();
      return true;
    }
    const authenticated = await this.authGuard.canActivate(context);
    if (!authenticated) {
      return false;
    }
    return this.rolesGuard.canActivate(context);
  }

  private hasValidCronKey(header: unknown): boolean {
    const key = process.env.CRON_INTERNAL_KEY || '';
    if (key.length < 16 || typeof header !== 'string') {
      return false;
    }
    const a = Buffer.from(header);
    const b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
