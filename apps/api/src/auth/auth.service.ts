import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  Inject,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { eq, and, gt, isNull } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { randomBytes, createHash } from 'crypto';
import { DB } from '../db';
import type { AppDb } from '../db';
import { users, oauthAccounts, respondentProfiles, surveyorProfiles } from '../db/schema';
import type { NewUser } from '../db/schema';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import type { JwtPayload } from './strategies/jwt.strategy';
import { MailService } from '../mail/mail.service';

const BCRYPT_ROUNDS = 12;

/** Shared password strength validation — same rules as RegisterSchema and auth.controller.ts validatePasswordPolicy */
function validatePasswordStrength(password: string): void {
  if (!password || password.length < 8) throw new Error('密碼至少 8 個字元');
  if (password.length > 72) throw new Error('密碼最多 72 個字元');
  if (!/[A-Z]/.test(password)) throw new Error('密碼需包含至少一個大寫字母');
  if (!/[0-9]/.test(password)) throw new Error('密碼需包含至少一個數字');
}
// Note: auth.controller.ts has the same check at the HTTP layer. The service-level
// check here ensures any direct service calls (e.g., from tests or future non-HTTP
// integrations) also enforce the policy without depending on the controller.

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
  ) {}

  // ─── Get current user (fresh from DB) ─────────────────────────────────────

  async getMe(userId: string) {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        role: users.role,
        status: users.status,
        emailVerified: users.emailVerified,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!rows[0]) throw new UnauthorizedException('帳號不存在');
    return rows[0];
  }

  // ─── Email / Password ──────────────────────────────────────────────────────

  async register(dto: RegisterDto) {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    try {
      // user + both profiles must be atomic: if profile inserts fail after
      // user creation, the account is broken (no profile = no dashboard data)
      let user: { id: string; email: string; displayName: string; role: string; status: string; emailVerified: boolean };
      await this.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(users)
          .values({ email: dto.email, passwordHash, displayName: dto.displayName, role: dto.role, roleSelectedAt: new Date() } as NewUser)
          .returning({
            id: users.id,
            email: users.email,
            displayName: users.displayName,
            role: users.role,
            status: users.status,
            emailVerified: users.emailVerified,
          });

        user = inserted[0];

        // Phase A: both profiles created atomically with user record
        await tx.insert(respondentProfiles).values({ userId: user.id, isOnboardingDone: false }).onConflictDoNothing();
        await tx.insert(surveyorProfiles).values({ userId: user.id, isOnboardingDone: false }).onConflictDoNothing();
      });

      const token = this.signToken({ sub: user!.id, email: user!.email, role: user!.role });

      // Send verification email non-blocking — registration succeeds even if mail fails
      void this.sendVerificationEmail(user!.id);

      return { user: { ...user!, avatarUrl: null as string | null }, token };
    } catch (err) {
      // PostgreSQL unique violation code 23505 — email already taken
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictException('此電子郵件已被使用');
      }
      throw err;
    }
  }

  async login(dto: LoginDto, requestMeta?: { ip?: string; userAgent?: string }) {
    const rows = await this.db.select().from(users).where(and(eq(users.email, dto.email), isNull(users.deletedAt))).limit(1);
    const user = rows[0];

    // Phase K.5: 把 email 做雜湊再 log，避免 PII 進 log；同時記 IP/UA 給 brute force 監測
    const logLoginFail = (reason: string) => {
      const emailHash = createHash('sha256').update(dto.email.toLowerCase()).digest('hex').slice(0, 12);
      this.logger.warn(
        `Login failed: reason=${reason} emailHash=${emailHash} ip=${requestMeta?.ip ?? 'n/a'} ua=${requestMeta?.userAgent?.slice(0, 60) ?? 'n/a'}`,
      );
    };

    if (!user || !user.passwordHash) {
      logLoginFail('no_user_or_no_password');
      throw new UnauthorizedException('電子郵件或密碼錯誤');
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      logLoginFail('wrong_password');
      throw new UnauthorizedException('電子郵件或密碼錯誤');
    }
    if (user.status !== 'active') {
      logLoginFail(`status_${user.status}`);
      throw new UnauthorizedException('帳號已停用，請聯絡客服');
    }

    const token = this.signToken({ sub: user.id, email: user.email, role: user.role });
    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        role: user.role,
        status: user.status,
        emailVerified: user.emailVerified,
      },
      token,
    };
  }

  // ─── OAuth: Find or Create ─────────────────────────────────────────────────

  async findOrCreateOAuthUser(profile: {
    provider: 'google' | 'line' | 'apple';
    providerAccountId: string;
    email: string;
    displayName: string;
    avatarUrl?: string;
    bindToUserId?: string; // set when binding an additional provider to existing account
  }): Promise<{ user: { id: string; email: string; displayName: string; avatarUrl: string | null; role: string; status: string; emailVerified: boolean }; token: string; isNewUser: boolean }> {

    // Normalize email to lowercase for consistent DB lookups
    const email = profile.email.toLowerCase();

    // ── Binding flow: link new provider to existing logged-in user ──
    if (profile.bindToUserId) {
      const existing = await this.db
        .select({ id: oauthAccounts.id, userId: oauthAccounts.userId })
        .from(oauthAccounts)
        .where(
          and(
            eq(oauthAccounts.provider, profile.provider),
            eq(oauthAccounts.providerAccountId, profile.providerAccountId),
          ),
        )
        .limit(1);

      if (existing.length > 0 && existing[0].userId !== profile.bindToUserId) {
        // This provider account is already bound to a different user — reject to prevent takeover
        throw new ConflictException('此第三方帳號已被其他帳號綁定');
      }

      if (existing.length === 0) {
        await this.db.insert(oauthAccounts).values({
          userId: profile.bindToUserId,
          provider: profile.provider,
          providerAccountId: profile.providerAccountId,
          providerEmail: email,
          providerAvatarUrl: profile.avatarUrl,
        });
      }

      const userRows = await this.db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          role: users.role,
          status: users.status,
          emailVerified: users.emailVerified,
        })
        .from(users)
        .where(eq(users.id, profile.bindToUserId))
        .limit(1);

      const user = userRows[0];
      if (!user || user.status !== 'active') throw new UnauthorizedException('帳號不存在或已停用');
      return { user, token: this.signToken({ sub: user.id, email: user.email, role: user.role }), isNewUser: false };
    }

    // ── Normal flow: find by provider account ──
    const existingOAuth = await this.db
      .select({ userId: oauthAccounts.userId })
      .from(oauthAccounts)
      .where(
        and(
          eq(oauthAccounts.provider, profile.provider),
          eq(oauthAccounts.providerAccountId, profile.providerAccountId),
        ),
      )
      .limit(1);

    if (existingOAuth.length > 0) {
      const userRows = await this.db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          role: users.role,
          status: users.status,
          emailVerified: users.emailVerified,
        })
        .from(users)
        .where(and(eq(users.id, existingOAuth[0].userId), isNull(users.deletedAt)))
        .limit(1);
      const user = userRows[0];
      if (!user || user.status !== 'active') throw new UnauthorizedException('帳號不存在或已停用');
      return { user, token: this.signToken({ sub: user.id, email: user.email, role: user.role }), isNewUser: false };
    }

    // ── New OAuth user: create account ──
    // 安全原則：OAuth 登入「不」自動合併同 email 的既有帳號，
    // 以防止 Google/LINE 用戶意外取得其他帳號（含管理員）的資料與權限。
    // 若用戶希望合併帳號，應先用既有帳號登入，再從「設定 → 連結帳號」綁定。
    const userId = await this.db.transaction(async (tx) => {
      const [created] = await tx.insert(users).values({
        email,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        role: 'respondent',
        emailVerified: !email.endsWith('.placeholder'),
      } as NewUser).onConflictDoNothing({ target: users.email }).returning({ id: users.id });
      if (!created) throw new ConflictException('請先使用原登入方式登入，再到帳號連結綁定。');
      const userId = created.id;

      // Phase A: OAuth 新用戶也補建兩種 profile（idempotent via onConflictDoNothing）
      await tx.insert(respondentProfiles).values({ userId, isOnboardingDone: false }).onConflictDoNothing();
      await tx.insert(surveyorProfiles).values({ userId, isOnboardingDone: false }).onConflictDoNothing();

      await tx.insert(oauthAccounts).values({
        userId,
        provider: profile.provider,
        providerAccountId: profile.providerAccountId,
        providerEmail: email,
        providerAvatarUrl: profile.avatarUrl,
      });
      return userId;
    });

    const userRows = await this.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        role: users.role,
        status: users.status,
        emailVerified: users.emailVerified,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const user = userRows[0];
    return { user, token: this.signToken({ sub: user.id, email: user.email, role: user.role }), isNewUser: true };
  }

  // ─── Phase A: 自動建 profile（一帳號全功能必須）──────────────────────────

  async ensureBothProfiles(userId: string): Promise<void> {
    // 兩個 profile 表都對 user_id 做了 UNIQUE，ON CONFLICT DO NOTHING 即可冪等
    await this.db
      .insert(respondentProfiles)
      .values({ userId, isOnboardingDone: false })
      .onConflictDoNothing();
    await this.db
      .insert(surveyorProfiles)
      .values({ userId, isOnboardingDone: false })
      .onConflictDoNothing();
  }

  // ─── Update Display Name ───────────────────────────────────────────────────

  async updateDisplayName(userId: string, displayName: string) {
    await this.db
      .update(users)
      .set({ displayName: displayName.trim(), updatedAt: new Date() })
      .where(eq(users.id, userId));
    return { message: '暱稱已更新' };
  }

  // ─── Security: Change Email ────────────────────────────────────────────────

  async changeEmail(userId: string, newEmail: string) {
    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, newEmail))
      .limit(1);

    if (existing.length > 0 && existing[0].id !== userId) {
      throw new ConflictException('此電子郵件已被其他帳號使用');
    }

    await this.db
      .update(users)
      .set({
        email: newEmail, emailVerified: false, updatedAt: new Date(),
        passwordResetToken: null, passwordResetExpiresAt: null,
        emailVerificationToken: null, emailVerificationExpiresAt: null,
      })
      .where(eq(users.id, userId));

    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        role: users.role,
        status: users.status,
        emailVerified: users.emailVerified,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const user = rows[0];
    const token = this.signToken({ sub: user.id, email: user.email, role: user.role });

    // Send verification email to new address non-blocking
    void this.sendVerificationEmail(userId).catch(() => this.logger.warn('Email verification could not be queued'));

    return { user, token, message: '電子郵件已更新，驗證信已發送' };
  }

  // ─── Security: Set / Change Password ──────────────────────────────────────

  async setPassword(userId: string, newPassword: string) {
    try { validatePasswordStrength(newPassword); }
    catch (e) { throw new BadRequestException((e as Error).message); }

    const rows = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (rows[0]?.passwordHash) {
      throw new BadRequestException('帳號已有密碼，請使用「更改密碼」功能');
    }

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const [changed] = await this.db.update(users).set({
      passwordHash, updatedAt: new Date(), passwordResetToken: null, passwordResetExpiresAt: null,
    }).where(and(eq(users.id, userId), isNull(users.passwordHash))).returning({ id: users.id });
    if (!changed) throw new ConflictException('密碼已設定，請重新登入');
    return { message: '密碼設定成功，現在可以用電子郵件登入' };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    try { validatePasswordStrength(newPassword); }
    catch (e) { throw new BadRequestException((e as Error).message); }

    const rows = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const existing = rows[0];
    if (!existing?.passwordHash) {
      throw new BadRequestException('帳號尚未設定密碼，請使用「設定密碼」功能');
    }

    const valid = await bcrypt.compare(currentPassword, existing.passwordHash);
    if (!valid) throw new UnauthorizedException('目前密碼不正確');

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const [changed] = await this.db.update(users).set({
      passwordHash, updatedAt: new Date(), passwordResetToken: null, passwordResetExpiresAt: null,
    }).where(and(eq(users.id, userId), eq(users.passwordHash, existing.passwordHash))).returning({ id: users.id });
    if (!changed) throw new ConflictException('密碼已變更，請重新登入');
    return { message: '密碼已更新' };
  }

  async hasPassword(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return !!rows[0]?.passwordHash;
  }

  // ─── Linked Providers ─────────────────────────────────────────────────────

  async getLinkedProviders(userId: string) {
    const rows = await this.db
      .select({
        provider: oauthAccounts.provider,
        providerEmail: oauthAccounts.providerEmail,
        providerAvatarUrl: oauthAccounts.providerAvatarUrl,
        createdAt: oauthAccounts.createdAt,
      })
      .from(oauthAccounts)
      .where(eq(oauthAccounts.userId, userId));

    return rows.map((r) => ({
      provider: r.provider,
      providerEmail: r.providerEmail,
      providerAvatarUrl: r.providerAvatarUrl,
      linkedAt: r.createdAt,
    }));
  }

  async unbindProvider(userId: string, provider: string) {
    await this.db.transaction(async tx => {
      const [account] = await tx.select({ passwordHash: users.passwordHash }).from(users)
        .where(eq(users.id, userId)).for('update');
      const linked = await tx.select({ id: oauthAccounts.id, provider: oauthAccounts.provider })
        .from(oauthAccounts).where(eq(oauthAccounts.userId, userId));
      const target = linked.find(row => row.provider === provider);
      if (!account || !target) throw new BadRequestException('找不到已連結的帳號');
      if (!account.passwordHash && !linked.some(row => row.provider !== provider)) {
        throw new BadRequestException('必須保留至少一種登入方式');
      }
      await tx.delete(oauthAccounts).where(and(eq(oauthAccounts.id, target.id), eq(oauthAccounts.userId, userId)));
    });

    return { message: '已解除綁定' };
  }

  // ─── Email Verification ────────────────────────────────────────────────────

  async sendVerificationEmail(userId: string): Promise<void> {
    const rows = await this.db
      .select({ id: users.id, email: users.email, displayName: users.displayName, emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const user = rows[0];
    if (!user) throw new BadRequestException('帳號不存在');
    if (user.emailVerified) return; // Already verified — silently do nothing

    const token = randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    const [sent] = await this.db.update(users)
      .set({ emailVerificationToken: token, emailVerificationExpiresAt: expiresAt, updatedAt: new Date() })
      .where(and(eq(users.id, user.id), eq(users.email, user.email), eq(users.emailVerified, false)))
      .returning({ id: users.id });
    if (!sent) return;

    const webUrl = process.env.WEB_URL ?? 'http://localhost:3000';
    const verifyUrl = `${webUrl}/auth/verify-email?token=${token}`;

    // Fire-and-forget — don't fail the request if email delivery fails
    this.mailService.sendVerificationEmail(user.email, user.displayName, verifyUrl).catch(() => {
      this.logger.error('Verification email delivery failed');
    });
  }

  async verifyEmail(token: string): Promise<void> {
    if (!token || typeof token !== 'string') throw new BadRequestException('驗證連結無效');
    const [verified] = await this.db.update(users)
      .set({ emailVerified: true, emailVerificationToken: null, emailVerificationExpiresAt: null, updatedAt: new Date() })
      .where(and(eq(users.emailVerificationToken, token), gt(users.emailVerificationExpiresAt, new Date()), isNull(users.deletedAt)))
      .returning({ id: users.id });
    if (!verified) throw new BadRequestException('驗證連結已失效或無效，請重新申請');
  }

  // ─── Password Reset ────────────────────────────────────────────────────────

  async forgotPassword(email: string): Promise<void> {
    const rows = await this.db
      .select({ id: users.id, displayName: users.displayName, passwordHash: users.passwordHash, status: users.status })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    // Always return success to prevent email enumeration.
    // Also skip suspended accounts and accounts without a password (OAuth-only).
    if (rows.length === 0 || !rows[0].passwordHash || rows[0].status !== 'active') return;

    const user = rows[0];
    const token = randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    const [sent] = await this.db.update(users)
      .set({ passwordResetToken: token, passwordResetExpiresAt: expiresAt, updatedAt: new Date() })
      .where(and(eq(users.id, user.id), eq(users.email, email), eq(users.passwordHash, user.passwordHash!),
        eq(users.status, 'active'), isNull(users.deletedAt))).returning({ id: users.id });
    if (!sent) return;

    const webUrl = process.env.WEB_URL ?? 'http://localhost:3000';
    const resetUrl = `${webUrl}/auth/reset-password?token=${token}`;

    await this.mailService.sendPasswordResetEmail(email, user.displayName, resetUrl);
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    try { validatePasswordStrength(newPassword); }
    catch (e) { throw new BadRequestException((e as Error).message); }

    const rows = await this.db
      .select({ id: users.id, passwordResetToken: users.passwordResetToken, passwordResetExpiresAt: users.passwordResetExpiresAt })
      .from(users)
      .where(eq(users.passwordResetToken, token))
      .limit(1);

    const user = rows[0];
    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
      throw new BadRequestException('重設密碼連結已失效或無效，請重新申請');
    }

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const [changed] = await this.db.update(users)
      .set({ passwordHash, passwordResetToken: null, passwordResetExpiresAt: null, updatedAt: new Date() })
      .where(and(eq(users.id, user.id), eq(users.passwordResetToken, token),
        gt(users.passwordResetExpiresAt, new Date()), eq(users.status, 'active'), isNull(users.deletedAt)))
      .returning({ id: users.id });
    if (!changed) throw new BadRequestException('重設密碼連結已失效或無效，請重新申請');
  }

  // Phase P: token refresh — 把 still-valid JWT 換成全新 7d token
  async refreshToken(userId: string): Promise<{ token: string; user: { id: string; email: string; displayName: string; role: string } }> {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const user = rows[0];
    if (!user) throw new UnauthorizedException('User not found');
    if (user.status !== 'active') throw new UnauthorizedException('帳號已停用');

    const token = this.signToken({ sub: user.id, email: user.email, role: user.role });
    this.logger.log(`Token refreshed: userId=${userId}`);
    return {
      token,
      user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role },
    };
  }

  // ─── Internal ─────────────────────────────────────────────────────────────

  private signToken(payload: JwtPayload): string {
    return this.jwtService.sign(payload);
  }
}
