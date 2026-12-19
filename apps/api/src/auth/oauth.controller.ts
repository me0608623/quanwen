import {
  BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, Inject,
  Post, Query, Req, Res, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { parseAllowedOrigins } from '../deployment/web-origins';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { AuthenticatedUser } from './strategies/jwt.strategy';
import { authorizationUrl, exchangeIdentity, providers, randomId, ready, type Authorization, type Provider } from './oauth-providers';

interface Flow extends Authorization {
  proof: string;
  expires: number;
  mobile: boolean;
  bindToUserId?: string;
}
interface Ticket extends Flow { code: string; appleName?: string }
type Start = { provider?: Provider; mobile?: boolean };
type Complete = { ticket?: string; proof?: string };
type Callback = { state?: string; code?: string; error?: string; user?: string };

function appleName(raw?: string) {
  if (typeof raw !== 'string' || raw.length > 4096) return;
  try {
    const { name } = JSON.parse(raw);
    return [name?.firstName, name?.lastName].filter(part => typeof part === 'string').join(' ').trim();
  } catch { return; }
}

function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
}

@Controller('auth')
export class OAuthController {
  // Single-instance API, same scope as the disposable preview. Restarting
  // invalidates pending logins. No bearer tokens or secrets in redirects.
  private readonly states = new Map<string, Flow>();
  private readonly tickets = new Map<string, Ticket>();

  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Get('oauth/providers')
  @Header('Cache-Control', 'private, no-store')
  list(@Req() req: Request) {
    return { providers: providers.filter(p => ready(p, req.get('x-quanwen-origin'))) };
  }

  @Post('oauth/start')
  @Header('Cache-Control', 'no-store')
  @Throttle({ medium: { ttl: 60_000, limit: 15 } })
  start(@Req() req: Request, @Body() input: Start) {
    return this.begin(req, input);
  }

  @UseGuards(JwtAuthGuard)
  @Post('oauth/bind')
  @Header('Cache-Control', 'no-store')
  bind(@Req() req: Request, @Body() input: Start) {
    return this.begin(req, input, (req.user as AuthenticatedUser).id);
  }

  private begin(req: Request, input: Start, bindToUserId?: string) {
    const provider = input?.provider;
    if (!provider || !providers.includes(provider)) throw new BadRequestException('不支援此登入方式');
    if (!ready(provider, req.get('x-quanwen-origin'))) throw new ServiceUnavailableException('此登入方式尚未開放');
    const now = Date.now();
    for (const store of [this.states, this.tickets]) {
      for (const [key, flow] of store) if (flow.expires <= now) store.delete(key);
    }
    if (this.states.size + this.tickets.size >= 5000) throw new ServiceUnavailableException();
    const state = randomId();
    const flow = {
      provider, nonce: randomId(), verifier: randomId(), proof: randomId(), expires: now + 300_000,
      mobile: input.mobile === true && process.env.QUANWEN_PREVIEW !== '1', bindToUserId,
    };
    this.states.set(state, flow);
    return { redirectUrl: authorizationUrl(flow, state), proof: flow.proof };
  }

  @Get('google/callback')
  google(@Req() req: Request, @Res() res: Response, @Query() data: Callback) {
    return this.callback('google', req, res, data);
  }

  @Get('line/callback')
  line(@Req() req: Request, @Res() res: Response, @Query() data: Callback) {
    return this.callback('line', req, res, data);
  }

  @Post('apple/callback')
  apple(@Req() req: Request, @Res() res: Response, @Body() data: Callback) {
    return this.callback('apple', req, res, data);
  }

  private callback(provider: Provider, req: Request, res: Response, data: Callback) {
    const flow = validKey(data?.state) ? this.states.get(data.state) : undefined;
    const valid = flow && flow.provider === provider && flow.expires > Date.now() &&
      ready(provider, req.get('x-quanwen-origin'));
    const web = process.env.QUANWEN_PREVIEW === '1' ? '' : new URL(parseAllowedOrigins(process.env.WEB_URL)[0]).origin;
    const base = valid && flow.mobile ? 'quanwen:/' : web;
    const back = valid && flow.bindToUserId ? '/settings/accounts' : '/auth/login';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!valid) return res.redirect(303, `${web}/auth/login?error=oauth_failed`);
    this.states.delete(data.state!);
    if (data.error || typeof data.code !== 'string' || !data.code || data.code.length > 8192) {
      const error = ['access_denied', 'user_cancelled_authorize'].includes(data.error ?? '') ? 'cancelled' : 'oauth_failed';
      return res.redirect(303, `${base}${back}?error=${error}`);
    }
    // The callback cannot create/link an account. Finishing also requires a
    // separate secret held only by the tab that initiated this flow.
    const ticket = randomId();
    this.tickets.set(ticket, {
      ...flow, code: data.code, expires: Date.now() + 60_000,
      appleName: provider === 'apple' ? appleName(data.user) : undefined,
    });
    return res.redirect(303, `${base}/auth/callback#ticket=${ticket}`);
  }

  @Post('oauth/complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  complete(@Req() req: Request, @Body() data: Complete) {
    return this.finish(req, data);
  }

  @UseGuards(JwtAuthGuard)
  @Post('oauth/complete-bind')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  completeBind(@Req() req: Request, @Body() data: Complete) {
    return this.finish(req, data, (req.user as AuthenticatedUser).id);
  }

  private async finish(req: Request, data: Complete, userId?: string) {
    const entry = validKey(data?.ticket) ? this.tickets.get(data.ticket) : undefined;
    if (!entry || !validKey(data.proof) || entry.proof !== data.proof || entry.expires <= Date.now() ||
        entry.bindToUserId !== userId || !ready(entry.provider, req.get('x-quanwen-origin'))) {
      throw new BadRequestException('驗證已失效，請重新登入');
    }
    this.tickets.delete(data.ticket!);
    try {
      const profile = await exchangeIdentity(entry, entry.code, entry.appleName);
      const result = await this.auth.findOrCreateOAuthUser({ ...profile, bindToUserId: userId });
      return userId ? { bound: entry.provider } : { token: result.token, user: result.user };
    } catch (err) {
      if (err instanceof ConflictException) throw err;
      throw new BadRequestException('第三方登入失敗，請稍後再試');
    }
  }
}
