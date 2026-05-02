import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  BadgeLevel,
  BloodGroup,
  Gender,
  PointAction,
  Prisma,
  ReferralStatus,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import type { StringValue } from 'ms';
import { PrismaService } from '../../common/prisma/prisma.service';
import { badgeLevelForPoints, buildUserSlug } from './auth.utils';
import { BootstrapAdminDto } from './dto/bootstrap-admin.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { LogoutDto } from './dto/logout.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { JwtPayload } from './types/jwt-payload.type';

type AuthUserView = {
  id: string;
  email: string;
  number: string;
  role: UserRole;
  slug: string;
};

type AuthResult = {
  accessToken: string;
  refreshToken: string;
  user: AuthUserView;
};

const ACCOUNT_CREATION_POINTS = 20;
const REFERRAL_JOIN_POINTS = 50;
const REFRESH_TOKEN_HASH_ROUNDS = 10;
const PASSWORD_RESET_TOKEN_BYTES = 32;
const DEFAULT_PASSWORD_RESET_TOKEN_TTL_MINUTES = 30;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const hasDonatedBefore = dto.hasDonatedBefore ?? false;
    const parsedLastDonationDate = dto.lastDonationDate
      ? new Date(dto.lastDonationDate)
      : null;

    if (hasDonatedBefore && !parsedLastDonationDate) {
      throw new BadRequestException(
        'Last donation date is required when donated-before is true.',
      );
    }

    if (!hasDonatedBefore && parsedLastDonationDate) {
      throw new BadRequestException(
        'Set donated-before to true before providing a last donation date.',
      );
    }

    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: dto.email }, { number: dto.number }],
      },
      select: { id: true, email: true, number: true },
    });

    if (existing) {
      throw new ConflictException('Email or phone number is already in use.');
    }

    let referrer: { id: string } | null = null;
    if (dto.referredByCode) {
      referrer = await this.prisma.user.findUnique({
        where: { referralCode: dto.referredByCode },
        select: { id: true },
      });

      if (!referrer) {
        throw new NotFoundException('Referral code is invalid.');
      }
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            slug: buildUserSlug(dto.name),
            email: dto.email,
            number: dto.number,
            passwordHash,
            blood: dto.blood,
            role: UserRole.DONOR,
            referredById: referrer?.id,
            lastDonateDate: parsedLastDonationDate,
          },
          select: {
            id: true,
            email: true,
            number: true,
            role: true,
            slug: true,
          },
        });

        await tx.userProfile.create({
          data: {
            userId: user.id,
            name: dto.name,
            gender: dto.gender,
            dob: new Date(dto.dob),
            division: dto.division,
            district: dto.district,
            thana: dto.thana,
            address: dto.address,
            isPublicProfile: dto.isPublicProfile ?? true,
            showPhoneNumber: dto.showPhoneNumber ?? true,
            allowDirectMessages: dto.allowDirectMessages ?? true,
            allowFriendRequests: dto.allowFriendRequests ?? true,
            hasDonatedBefore,
            lastDonationDate: parsedLastDonationDate,
          },
        });

        const rewardAccount = await tx.rewardAccount.create({
          data: {
            userId: user.id,
            totalPoints: ACCOUNT_CREATION_POINTS,
            badgeLevel: badgeLevelForPoints(ACCOUNT_CREATION_POINTS),
          },
        });

        await tx.pointTransaction.create({
          data: {
            rewardAccountId: rewardAccount.id,
            userId: user.id,
            action: PointAction.ACCOUNT_CREATION,
            points: ACCOUNT_CREATION_POINTS,
            notes: 'Welcome bonus for new account registration.',
          },
        });

        if (referrer) {
          const refRewardAccount = await this.ensureRewardAccount(tx, referrer.id);
          const refTotalPoints = refRewardAccount.totalPoints + REFERRAL_JOIN_POINTS;

          await tx.rewardAccount.update({
            where: { id: refRewardAccount.id },
            data: {
              totalPoints: refTotalPoints,
              badgeLevel: badgeLevelForPoints(refTotalPoints),
            },
          });

          await tx.pointTransaction.create({
            data: {
              rewardAccountId: refRewardAccount.id,
              userId: referrer.id,
              action: PointAction.REFERRAL_JOIN,
              points: REFERRAL_JOIN_POINTS,
              referenceId: user.id,
              notes: 'Referral join reward.',
            },
          });

          await tx.referral.create({
            data: {
              referrerId: referrer.id,
              refereeId: user.id,
              status: ReferralStatus.JOINED,
            },
          });
        }

        return user;
      });

      return this.issueTokenPairForUser(created);
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    try {
      const normalized = this.normalizeIdentifier(dto.identifier);
      const user = await this.prisma.user.findFirst({
        where: normalized.isEmail
          ? { email: normalized.email }
          : { number: normalized.number },
        select: {
          id: true,
          email: true,
          number: true,
          role: true,
          slug: true,
          isActive: true,
          isBanned: true,
          passwordHash: true,
        },
      });

      if (!user) {
        throw new UnauthorizedException('Invalid credentials.');
      }

      if (!user.isActive || user.isBanned) {
        throw new ForbiddenException('This account is not allowed to sign in.');
      }

      const isValidPassword = await bcrypt.compare(dto.password, user.passwordHash);
      if (!isValidPassword) {
        throw new UnauthorizedException('Invalid credentials.');
      }

      return this.issueTokenPairForUser({
        id: user.id,
        email: user.email,
        number: user.number,
        role: user.role,
        slug: user.slug,
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async refresh(dto: RefreshTokenDto): Promise<AuthResult> {
    const refreshToken = dto.refreshToken.trim();
    if (refreshToken.length === 0) {
      throw new UnauthorizedException('Refresh token is required.');
    }

    const user = await this.verifyRefreshToken(refreshToken);
    return this.issueTokenPairForUser(user);
  }

  async logout(dto: LogoutDto): Promise<{ success: boolean }> {
    const refreshToken = dto.refreshToken.trim();
    if (refreshToken.length === 0) {
      return { success: true };
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.getRefreshJwtSecret(),
      });

      if (payload.tokenType && payload.tokenType !== 'refresh') {
        return { success: true };
      }

      await this.prisma.user.update({
        where: { id: payload.sub },
        data: {
          refreshTokenHash: null,
        },
      });
    } catch {
      // Keep logout idempotent and silent on invalid/expired refresh tokens.
    }

    return { success: true };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const normalized = this.normalizeIdentifier(dto.identifier);
    const user = await this.prisma.user.findFirst({
      where: normalized.isEmail
        ? { email: normalized.email }
        : { number: normalized.number },
      select: {
        id: true,
        email: true,
        number: true,
        isActive: true,
        isBanned: true,
      },
    });

    const baseResponse = {
      message:
        'If an account with this identifier exists, password reset instructions have been generated.',
    };

    if (!user || !user.isActive || user.isBanned) {
      return baseResponse;
    }

    const rawToken = randomBytes(PASSWORD_RESET_TOKEN_BYTES).toString('hex');
    const tokenHash = this.hashResetToken(rawToken);
    const expiresAt = new Date(
      Date.now() + this.getPasswordResetTokenTtlMinutes() * 60_000,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetTokenHash: tokenHash,
        passwordResetTokenExpiresAt: expiresAt,
        passwordResetRequestedAt: new Date(),
      },
    });

    const resetUrl = this.buildResetUrl(rawToken);
    this.logger.log(
      `Password reset link generated for user ${user.id}: ${resetUrl}`,
    );

    if (this.shouldReturnDebugResetToken()) {
      return {
        ...baseResponse,
        debug: {
          resetToken: rawToken,
          resetUrl,
          expiresAt,
        },
      };
    }

    return baseResponse;
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ success: boolean }> {
    const tokenHash = this.hashResetToken(dto.token.trim());
    const now = new Date();

    const user = await this.prisma.user.findFirst({
      where: {
        passwordResetTokenHash: tokenHash,
        passwordResetTokenExpiresAt: {
          gt: now,
        },
      },
      select: {
        id: true,
        isActive: true,
        isBanned: true,
      },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired reset token.');
    }

    if (!user.isActive || user.isBanned) {
      throw new ForbiddenException('This account is not allowed to reset password.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        refreshTokenHash: null,
        passwordResetTokenHash: null,
        passwordResetTokenExpiresAt: null,
        passwordResetRequestedAt: null,
      },
    });

    return { success: true };
  }

  async bootstrapAdmin(dto: BootstrapAdminDto): Promise<AuthResult> {
    const bootstrapSecret = this.configService.get<string>('BOOTSTRAP_ADMIN_SECRET');

    if (!bootstrapSecret) {
      throw new BadRequestException(
        'BOOTSTRAP_ADMIN_SECRET is not configured on the server.',
      );
    }

    if (dto.secret !== bootstrapSecret) {
      throw new ForbiddenException('Invalid bootstrap secret.');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    try {
      const existing = await this.prisma.user.findUnique({
        where: { email: dto.email },
        select: { id: true },
      });

      const user = existing
        ? await this.prisma.user.update({
            where: { id: existing.id },
            data: {
              number: dto.number,
              passwordHash,
              role: UserRole.SUPER_ADMIN,
              isActive: true,
              isBanned: false,
            },
            select: {
              id: true,
              email: true,
              number: true,
              role: true,
              slug: true,
            },
          })
        : await this.prisma.user.create({
            data: {
              slug: buildUserSlug(dto.name),
              email: dto.email,
              number: dto.number,
              passwordHash,
              role: UserRole.SUPER_ADMIN,
              blood: dto.blood ?? BloodGroup.O_POS,
            },
            select: {
              id: true,
              email: true,
              number: true,
              role: true,
              slug: true,
            },
          });

      await this.prisma.userProfile.upsert({
        where: { userId: user.id },
        create: {
          userId: user.id,
          name: dto.name,
          gender: dto.gender ?? Gender.OTHER,
          dob: dto.dob ? new Date(dto.dob) : new Date('1990-01-01'),
          division: dto.division,
          district: dto.district,
          thana: dto.thana,
          address: dto.address,
          badgeLevel: BadgeLevel.NONE,
        },
        update: {
          name: dto.name,
          gender: dto.gender ?? Gender.OTHER,
          division: dto.division,
          district: dto.district,
          thana: dto.thana,
          address: dto.address,
        },
      });

      await this.prisma.rewardAccount.upsert({
        where: { userId: user.id },
        create: {
          userId: user.id,
          totalPoints: 0,
          badgeLevel: BadgeLevel.NONE,
        },
        update: {},
      });

      return this.issueTokenPairForUser(user);
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  private normalizeIdentifier(identifier: string): {
    isEmail: boolean;
    email: string;
    number: string;
  } {
    const trimmed = identifier.trim();
    const normalizedEmail = trimmed.toLowerCase();
    return {
      isEmail: normalizedEmail.includes('@'),
      email: normalizedEmail,
      number: trimmed,
    };
  }

  private async issueTokenPairForUser(user: AuthUserView): Promise<AuthResult> {
    const accessToken = await this.issueAccessToken(user.id, user.email, user.role);
    const refreshToken = await this.issueRefreshToken(user.id, user.email, user.role);
    const refreshTokenHash = await bcrypt.hash(
      refreshToken,
      REFRESH_TOKEN_HASH_ROUNDS,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        refreshTokenHash,
      },
    });

    return {
      accessToken,
      refreshToken,
      user,
    };
  }

  private async verifyRefreshToken(refreshToken: string): Promise<AuthUserView> {
    let payload: JwtPayload;

    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.getRefreshJwtSecret(),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (payload.tokenType && payload.tokenType !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        number: true,
        role: true,
        slug: true,
        isActive: true,
        isBanned: true,
        refreshTokenHash: true,
      },
    });

    if (!user || !user.refreshTokenHash) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (!user.isActive || user.isBanned) {
      throw new ForbiddenException('This account is not allowed to sign in.');
    }

    const isMatch = await bcrypt.compare(refreshToken, user.refreshTokenHash);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    return {
      id: user.id,
      email: user.email,
      number: user.number,
      role: user.role,
      slug: user.slug,
    };
  }

  private async issueAccessToken(
    userId: string,
    email: string,
    role: UserRole,
  ): Promise<string> {
    const payload: JwtPayload = {
      sub: userId,
      email,
      role,
      tokenType: 'access',
    };

    return this.jwtService.signAsync(payload);
  }

  private async issueRefreshToken(
    userId: string,
    email: string,
    role: UserRole,
  ): Promise<string> {
    const payload: JwtPayload = {
      sub: userId,
      email,
      role,
      tokenType: 'refresh',
    };

    return this.jwtService.signAsync(payload, {
      secret: this.getRefreshJwtSecret(),
      expiresIn: this.getRefreshJwtExpires() as StringValue,
    });
  }

  private getRefreshJwtSecret(): string {
    const secret =
      this.configService.get<string>('JWT_REFRESH_SECRET') ??
      this.configService.get<string>('JWT_ACCESS_SECRET');
    if (!secret) {
      throw new Error('JWT_ACCESS_SECRET is required.');
    }
    return secret;
  }

  private getRefreshJwtExpires(): string {
    return this.configService.get<string>('JWT_REFRESH_EXPIRES', '7d');
  }

  private getPasswordResetTokenTtlMinutes(): number {
    const raw = this.configService.get<string>(
      'PASSWORD_RESET_TOKEN_TTL_MINUTES',
      `${DEFAULT_PASSWORD_RESET_TOKEN_TTL_MINUTES}`,
    );
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return DEFAULT_PASSWORD_RESET_TOKEN_TTL_MINUTES;
    }
    return parsed;
  }

  private shouldReturnDebugResetToken(): boolean {
    const raw = this.configService.get<string>(
      'PASSWORD_RESET_DEBUG_RETURN_TOKEN',
      'false',
    );
    return raw.toLowerCase() === 'true';
  }

  private buildResetUrl(token: string): string {
    const frontendUrl = this.configService.get<string>(
      'FRONTEND_URL',
      'http://localhost:4000',
    );
    const normalized = frontendUrl.endsWith('/')
      ? frontendUrl
      : `${frontendUrl}/`;
    const url = new URL('reset-password', normalized);
    url.searchParams.set('token', token);
    return url.toString();
  }

  private hashResetToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async ensureRewardAccount(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<{ id: string; totalPoints: number }> {
    const existing = await tx.rewardAccount.findUnique({
      where: { userId },
      select: { id: true, totalPoints: true },
    });

    if (existing) {
      return existing;
    }

    return tx.rewardAccount.create({
      data: {
        userId,
        totalPoints: 0,
        badgeLevel: BadgeLevel.NONE,
      },
      select: { id: true, totalPoints: true },
    });
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException('A unique field already exists.');
      }

      if (error.code === 'P2003') {
        throw new BadRequestException(
          'Invalid relation reference in request payload.',
        );
      }

      if (error.code === 'P2021') {
        throw new ServiceUnavailableException(
          'Database schema is not ready. Run `prisma db push` or migrations.',
        );
      }
    }

    throw error;
  }
}

