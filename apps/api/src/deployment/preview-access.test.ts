import { expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { previewAccess } from './preview-access';

it.each(['/api/v1/auth/login', '/preview-status', '/ready'])('protects %s without an identity', async path => {
  const next = vi.fn();
  const response = { setHeader: vi.fn(), sendStatus: vi.fn() };
  await previewAccess({ path, method: 'GET', get: () => undefined } as unknown as Request,
    response as unknown as Response, next);
  expect(response.sendStatus).toHaveBeenCalledWith(403);
  expect(next).not.toHaveBeenCalled();
});

it('allows only the public liveness check', async () => {
  const next = vi.fn();
  await previewAccess({ path: '/health', method: 'GET' } as Request, {} as Response, next);
  expect(next).toHaveBeenCalledOnce();
});
