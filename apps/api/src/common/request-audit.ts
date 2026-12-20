import type { Request } from 'express';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Only log server-side route templates. Never interpolate the URL, query,
// submitted answers, IP, credentials or database exception parameters.
export function requestAudit(req: Request, statusCode: number, durationMs: number, requestId: string) {
  const path = typeof req.route?.path === 'string' ? req.route.path : 'unmatched';
  const actor = (req.user as { id?: string } | undefined)?.id;
  const target = req.params?.id;
  const sensitive = /\/(?:admin|auth|wallet)(?:\/|$)|\/export(?:\.|$)/.test(path);
  return {
    level: 'info', msg: sensitive ? 'access_audit' : 'http_request',
    requestId, method: req.method, path, statusCode, durationMs,
    ...(sensitive && {
      actorId: actor && uuid.test(actor) ? actor : null,
      resourceId: typeof target === 'string' && uuid.test(target) ? target : null,
      outcome: statusCode < 400 ? 'success' : statusCode === 403 || statusCode === 401 ? 'denied' : 'failed',
    }),
    timestamp: new Date().toISOString(),
  };
}
