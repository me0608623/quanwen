import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { publisher, type Publisher } from '../responses/enterprises';
import { Leads, LeadInput } from './leads';
import { Referrals } from './referrals';
import { LineAlerts, Topics } from './line-alerts';

type Request = { user: Publisher };
const Device = z.object({ device: z.string().uuid() }).strict();
const Join = Device.extend({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-F0-9]{12}$/),
});
const Enable = z.object({ enabled: z.boolean() }).strict();
const Action = z.object({ action: z.enum(['reveal', 'contacted', 'remove']) }).strict();
const Link = z.object({ pin: z.string().regex(/^\d{6}$/), topics: Topics }).strict();

@Controller('growth')
@UseGuards(JwtAuthGuard)
@Throttle({ medium: { ttl: 60000, limit: 60 } })
export class GrowthController {
  constructor(
    private readonly referrals: Referrals,
    private readonly leads: Leads,
    private readonly line: LineAlerts,
  ) {}
  @Get('invite')
  summary(@Req() r: Request) {
    return this.referrals.summary(r.user.id);
  }
  @Post('invite')
  issue(@Req() r: Request, @Body(new ZodValidationPipe(Device)) v: z.infer<typeof Device>) {
    return this.referrals.issue(r.user.id, v.device);
  }
  @Post('join')
  @Throttle({ medium: { ttl: 60000, limit: 8 } })
  join(@Req() r: Request, @Body(new ZodValidationPipe(Join)) v: z.infer<typeof Join>) {
    return this.referrals.join(r.user.id, v.device, v.code);
  }
  @Get('offers/:id')
  offer(@Req() r: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.leads.offer(r.user.id, id);
  }
  @Post('offers/:id')
  grant(
    @Req() r: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(LeadInput)) body: z.infer<typeof LeadInput>,
  ) {
    return this.leads.grant(r.user.id, id, body);
  }
  @Get('consents')
  mine(@Req() r: Request) {
    return this.leads.mine(r.user.id);
  }
  @Post('consents/:id/withdraw')
  revoke(@Req() r: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.leads.withdraw(r.user.id, id);
  }
  @Get('campaigns')
  campaigns(@Req() r: Request) {
    return this.leads.campaigns(publisher(r.user));
  }
  @Post('campaigns/:id')
  enable(
    @Req() r: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(Enable)) body: z.infer<typeof Enable>,
  ) {
    return this.leads.toggle(publisher(r.user), id, body.enabled);
  }
  @Get('campaigns/:id')
  list(@Req() r: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.leads.list(publisher(r.user), id);
  }
  @Post('leads/:id')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ medium: { ttl: 60000, limit: 25 } })
  manage(
    @Req() r: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(Action)) v: z.infer<typeof Action>,
  ) {
    return this.leads.manage(publisher(r.user), id, v.action);
  }
  @Get('line')
  status(@Req() r: Request) {
    return this.line.status(r.user.id);
  }
  @Post('line/start')
  @Throttle({ medium: { ttl: 60000, limit: 3 } })
  start(@Req() r: Request) {
    return this.line.start(r.user.id);
  }
  @Post('line/confirm')
  finish(@Req() r: Request, @Body(new ZodValidationPipe(Link)) body: z.infer<typeof Link>) {
    return this.line.finish(r.user.id, body.pin, body.topics);
  }
  @Post('line/preferences')
  save(@Req() r: Request, @Body(new ZodValidationPipe(Topics)) prefs: z.infer<typeof Topics>) {
    return this.line.preferences(r.user.id, prefs);
  }
  @Post('line/unlink')
  unlink(@Req() r: Request) {
    return this.line.unlink(r.user.id);
  }
}
