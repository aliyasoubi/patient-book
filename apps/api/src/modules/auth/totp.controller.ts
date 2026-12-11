import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthService, TotpSetup } from './auth.service';
import { DisableTotpDto, EnableTotpDto } from './dto/auth.dto';
import type { RequestUser } from './strategies/jwt.strategy';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { Roles } from '../../presentation/http/decorators/roles.decorator';
import { UserRole } from '../../domain';

/**
 * Two-step sign-in for an administrator's own account: set up from the
 * account page with an authenticator app, and turned off there with the
 * password.
 */
@ApiTags('auth')
@Controller('auth/totp')
@Roles(UserRole.Admin)
export class TotpController {
  constructor(private readonly auth: AuthService) {}

  @Post('setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start setting up two-step sign-in' })
  setup(@CurrentUser('id') userId: string): Promise<TotpSetup> {
    return this.auth.totpSetup(userId);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Turn two-step sign-in on' })
  enable(
    @CurrentUser() me: RequestUser,
    @Body() dto: EnableTotpDto,
  ): Promise<{ recoveryCodes: string[] }> {
    return this.auth.totpEnable(me.id, me.sessionId, dto.secret, dto.code);
  }

  // The password is asked for again here, so it is held to the sign-in limit.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('disable')
  @HttpCode(204)
  @ApiOperation({ summary: 'Turn two-step sign-in off' })
  async disable(
    @CurrentUser('id') userId: string,
    @Body() dto: DisableTotpDto,
  ): Promise<void> {
    await this.auth.totpDisable(userId, dto.password);
  }
}
