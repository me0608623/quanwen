import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  UsePipes,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { RegisterSchema, RegisterDto } from './dto/register.dto';
import { LoginSchema, LoginDto } from './dto/login.dto';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { AuthenticatedUser } from './strategies/jwt.strategy';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private validatePasswordPolicy(password: string, label = '密碼') {
    if (!password || password.length < 8) throw new BadRequestException(`${label}至少 8 個字元`);
    if (password.length > 72) throw new BadRequestException(`${label}最多 72 個字元`);
    if (!/[A-Z]/.test(password)) throw new BadRequestException(`${label}需包含至少一個大寫字母`);
    if (!/[0-9]/.test(password)) throw new BadRequestException(`${label}需包含至少一個數字`);
  }

  // ─── Email / Password ──────────────────────────────────────────────────────

  @Post('register')
  @Throttle({ medium: { ttl: 60_000, limit: 5 } })
  @UsePipes(new ZodValidationPipe(RegisterSchema))
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ medium: { ttl: 60_000, limit: 10 } })
  @UsePipes(new ZodValidationPipe(LoginSchema))
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    // Phase K.5: 把 IP / UA 帶進 service 用於 brute-force 監測 log
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket?.remoteAddress || undefined;
    const userAgent = req.headers['user-agent'];
    return this.authService.login(dto, { ip, userAgent });
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.authService.getMe(user.id);
  }

  /**
   * Phase P: token refresh.
   * 用 still-valid Bearer token 換一份新的 7d token，
   * 讓長期在線的用戶不必每 7d 重新登入。
   * 之後可進一步把 access 縮短 + 接 refresh token table (with revocation)。
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Throttle({ medium: { ttl: 60_000, limit: 30 } })
  async refresh(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.authService.refreshToken(user.id);
  }

  // ─── Email Verification ────────────────────────────────────────────────────

  @Post('send-verification-email')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Throttle({ medium: { ttl: 60_000, limit: 3 } })
  async sendVerificationEmail(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    await this.authService.sendVerificationEmail(user.id);
    return { message: '驗證信已發送，請在 24 小時內點擊連結完成驗證' };
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ medium: { ttl: 60_000, limit: 10 } })
  async verifyEmail(@Body() body: { token: string }) {
    if (!body.token) throw new BadRequestException('缺少驗證 token');
    await this.authService.verifyEmail(body.token);
    return { message: '電子郵件驗證成功' };
  }

  // ─── Password Reset ────────────────────────────────────────────────────────

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ medium: { ttl: 60_000, limit: 3 } })
  async forgotPassword(@Body() body: { email: string }) {
    if (!body.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
      throw new BadRequestException('請輸入有效的電子郵件');
    }
    // Always returns 200 to prevent email enumeration
    await this.authService.forgotPassword(body.email.toLowerCase().trim());
    return { message: '若該電子郵件存在，我們已寄出重設密碼信' };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ medium: { ttl: 60_000, limit: 5 } })
  async resetPassword(@Body() body: { token: string; password: string }) {
    if (!body.token) throw new BadRequestException('缺少重設 token');
    this.validatePasswordPolicy(body.password);
    await this.authService.resetPassword(body.token, body.password);
    return { message: '密碼已重設，請使用新密碼登入' };
  }

  // ─── Security ─────────────────────────────────────────────────────────────

  @Get('security')
  @UseGuards(JwtAuthGuard)
  async securityInfo(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    const hasPassword = await this.authService.hasPassword(user.id);
    const linked = await this.authService.getLinkedProviders(user.id);
    return { hasPassword, linkedProviders: linked };
  }

  @Post('security/change-email')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async changeEmail(@Body() body: { email: string }, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    if (!body.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
      throw new BadRequestException('請輸入有效的電子郵件');
    }
    return this.authService.changeEmail(user.id, body.email.toLowerCase().trim());
  }

  @Post('security/set-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async setPassword(@Body() body: { password: string }, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    this.validatePasswordPolicy(body.password);
    return this.authService.setPassword(user.id, body.password);
  }

  @Post('security/change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async changePassword(@Body() body: { currentPassword: string; newPassword: string }, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    this.validatePasswordPolicy(body.newPassword, '新密碼');
    return this.authService.changePassword(user.id, body.currentPassword, body.newPassword);
  }

  // ─── Update Display Name ───────────────────────────────────────────────────

  @Post('profile')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async updateProfile(@Body() body: { displayName?: string }, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    if (body.displayName) {
      const trimmed = body.displayName.trim();
      if (trimmed.length < 1 || trimmed.length > 100) {
        throw new BadRequestException('暱稱長度需在 1–100 個字元');
      }
      return this.authService.updateDisplayName(user.id, trimmed);
    }
    return { message: 'no changes' };
  }

  // ─── Linked Providers ─────────────────────────────────────────────────────

  @Get('linked-providers')
  @UseGuards(JwtAuthGuard)
  async linkedProviders(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.authService.getLinkedProviders(user.id);
  }

  @Delete('linked-providers/:provider')
  @UseGuards(JwtAuthGuard)
  async unbindProvider(@Param('provider') provider: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.authService.unbindProvider(user.id, provider);
  }
}
