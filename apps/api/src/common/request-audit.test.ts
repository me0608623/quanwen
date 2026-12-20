import { expect, it, vi } from 'vitest';
import { Logger, type ArgumentsHost } from '@nestjs/common';
import type { Request } from 'express';
import { requestAudit } from './request-audit';
import { GlobalExceptionFilter } from './filters/http-exception.filter';

it('records administrative operations without query strings, contact data or submitted secrets', () => {
  const actor = '11111111-1111-1111-1111-111111111111';
  const target = '22222222-2222-2222-2222-222222222222';
  const req = {
    method: 'POST', user: { id: actor, email: 'private@example.org' }, params: { id: target },
    path: '/api/v1/admin/responses/' + target + '/retry-reward',
    route: { path: '/api/v1/admin/responses/:id/retry-reward' },
    url: '/admin?token=secret', headers: {authorization: 'secret'}, body: {answer: 'private'},
  } as unknown as Request;
  const event = requestAudit(req, 403, 15, 'test');
  expect(event).toMatchObject({ msg: 'access_audit', actorId: actor, resourceId: target, outcome: 'denied' });
  expect(JSON.stringify(event)).not.toMatch(/private|secret|token=/);
  const logs = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  const json = vi.fn();
  try {
    const host = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ status: () => ({ json }) }) }) };
    new GlobalExceptionFilter().catch(new Error('Failed query: private@example.org / secret'), host as unknown as ArgumentsHost);
    expect(JSON.stringify([logs.mock.calls, json.mock.calls])).not.toMatch(/private|secret|token=/);
  } finally { logs.mockRestore(); }
});
