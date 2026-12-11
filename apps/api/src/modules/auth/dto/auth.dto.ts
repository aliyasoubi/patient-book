import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'admin' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  username!: string;

  @ApiProperty({ example: 'ChangeMe!2026' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;

  /**
   * The authenticator's code, or a recovery code, for an account with
   * two-step sign-in on. Sent once the first try answers ERR_TOTP_REQUIRED.
   */
  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;
}

export class EnableTotpDto {
  /** The secret `POST /auth/totp/setup` gave, as shown in the QR code. */
  @ApiProperty()
  @Matches(/^[A-Z2-7]{32}$/)
  secret!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code!: string;
}

export class DisableTotpDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  newPassword!: string;
}

/**
 * The one algorithm tokens are signed with, and the only one accepted back:
 * named on both sides rather than left to the library's defaults.
 */
export const JWT_ALGORITHM = 'HS256';

export interface JwtPayload {
  sub: string;
  username: string;
  role: string;
  /** Matched against the user row to invalidate sessions on password change. */
  tv: number;
  /** The `user_sessions` row this token belongs to. */
  sid: string;
}

export interface AuthUserResponse {
  id: string;
  username: string;
  fullName: string;
  role: string;
  mustChangePassword: boolean;
  /** Two-step sign-in is on for this account. */
  totpEnabled: boolean;
}

export class AuthSession {
  @ApiProperty()
  accessToken!: string;

  @ApiProperty()
  user!: AuthUserResponse;
}

/** Internal token pair; the controller stores refreshToken in an HttpOnly cookie. */
export class AuthTokens extends AuthSession {
  @ApiProperty()
  refreshToken!: string;
}

/** A signed-in browser, as the account page lists it. */
export interface ActiveSession {
  id: string;
  user: { fullName: string; username: string };
  ip: string | null;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  /** The browser asking. */
  current: boolean;
}
