import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthTokenType, Prisma, SystemRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { SAFE_USER_SELECT, UsersService } from '../users/users.service.js';
import type { SafeUser } from '../users/users.service.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import type { AccessTokenPayload } from './strategies/jwt.strategy.js';
import { hashPassword, verifyPassword } from './utils/password.util.js';
import { generateOpaqueToken, hashToken } from './utils/token.util.js';

const ACCESS_TOKEN_EXPIRES_IN = '15m';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<{ user: SafeUser }> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await hashPassword(dto.password);
    const verifyToken = generateOpaqueToken();
    const tokenHash = hashToken(verifyToken);
    const expiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);

    let user: SafeUser;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email,
            passwordHash,
            fullName: dto.fullName.trim(),
            systemRole: SystemRole.USER,
            isEmailVerified: false,
          },
          select: SAFE_USER_SELECT,
        });
        await tx.authToken.create({
          data: {
            userId: created.id,
            type: AuthTokenType.EMAIL_VERIFY,
            tokenHash,
            expiresAt,
          },
        });
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }

    this.logDevEmailToken('EMAIL_VERIFY', email, verifyToken);
    return { user };
  }

  async login(
    dto: LoginDto,
  ): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await verifyPassword(dto.password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const accessToken = await this.signAccessToken({
      sub: user.id,
      email: user.email,
      systemRole: user.systemRole,
    });
    const refreshToken = generateOpaqueToken();
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });

    const safeUser: SafeUser = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      systemRole: user.systemRole,
      isEmailVerified: user.isEmailVerified,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    return { accessToken, refreshToken, user: safeUser };
  }

  async refresh(
    rawRefreshToken: string | undefined,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }

    const tokenHash = hashToken(rawRefreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: { id: true, email: true, systemRole: true },
        },
      },
    });

    if (!stored || stored.revokedAt !== null || stored.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const newRefreshToken = generateOpaqueToken();
    const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: {
          id: stored.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date() },
      });
      if (revoked.count !== 1) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }
      await tx.refreshToken.create({
        data: {
          userId: stored.userId,
          tokenHash: hashToken(newRefreshToken),
          expiresAt: newExpiresAt,
        },
      });
    });

    const accessToken = await this.signAccessToken({
      sub: stored.user.id,
      email: stored.user.email,
      systemRole: stored.user.systemRole,
    });

    return { accessToken, refreshToken: newRefreshToken };
  }

  async logout(
    rawRefreshToken: string | undefined,
  ): Promise<{ message: string }> {
    if (rawRefreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: {
          tokenHash: hashToken(rawRefreshToken),
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    }
    return { message: 'Logged out' };
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const stored = await this.prisma.authToken.findUnique({
      where: { tokenHash },
    });

    if (
      !stored ||
      stored.type !== AuthTokenType.EMAIL_VERIFY ||
      stored.usedAt !== null ||
      stored.expiresAt <= new Date()
    ) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.authToken.updateMany({
        where: {
          id: stored.id,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException('Invalid or expired verification token');
      }
      await tx.user.update({
        where: { id: stored.userId },
        data: { isEmailVerified: true },
      });
    });

    return { message: 'Email verified' };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ message: string }> {
    const user = await this.usersService.findByEmail(dto.email);
    if (user) {
      const resetToken = generateOpaqueToken();
      await this.prisma.authToken.create({
        data: {
          userId: user.id,
          type: AuthTokenType.PASSWORD_RESET,
          tokenHash: hashToken(resetToken),
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        },
      });
      this.logDevEmailToken('PASSWORD_RESET', user.email, resetToken);
    }
    return { message: 'If account exists, reset email sent' };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const stored = await this.prisma.authToken.findUnique({
      where: { tokenHash },
    });

    if (
      !stored ||
      stored.type !== AuthTokenType.PASSWORD_RESET ||
      stored.usedAt !== null ||
      stored.expiresAt <= new Date()
    ) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.authToken.updateMany({
        where: {
          id: stored.id,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException('Invalid or expired reset token');
      }
      await tx.user.update({
        where: { id: stored.userId },
        data: { passwordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    return { message: 'Password updated' };
  }

  private signAccessToken(payload: AccessTokenPayload): Promise<string> {
    return this.jwtService.signAsync(payload, {
      secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    });
  }

  private logDevEmailToken(type: string, email: string, token: string): void {
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    const resendKey = this.configService.get<string>('RESEND_API_KEY');
    if (!resendKey && nodeEnv !== 'production' && nodeEnv !== 'test') {
      this.logger.log(`[DEV ONLY] ${type} token for ${email}: ${token}`);
    }
  }
}
