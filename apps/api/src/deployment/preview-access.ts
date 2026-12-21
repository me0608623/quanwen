import { observePreviewBuild } from '../admin/runtime-health';
import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';

const team = '409500476s-projects';
const issuers = ['https://oidc.vercel.com', `https://oidc.vercel.com/${team}`];
const keys = new Map(issuers.map(issuer => [
  issuer, createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`)),
]));

export async function previewAccess(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' && req.path === '/health') return next();
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const token = req.get('x-quanwen-preview') || '';
    const issuer = decodeJwt(token).iss;
    const jwks = issuer && keys.get(issuer);
    if (!issuer || !jwks) throw new Error('Invalid preview issuer');
    await jwtVerify(token, jwks, {
      algorithms: ['RS256'],
      issuer,
      audience: `https://vercel.com/${team}`,
      subject: `owner:${team}:project:quanwen:environment:preview`,
      requiredClaims: ['exp', 'iat'],
    });
  } catch {
    return res.sendStatus(403);
  }
  delete req.headers['x-quanwen-preview'];
  observePreviewBuild(req.get('x-quanwen-origin'), req.get('x-quanwen-web-commit'));
  delete req.headers['x-quanwen-web-commit'];
  if (req.method === 'GET' && req.path === '/preview-status') {
    return res.json({ database: process.env.QW_TEST_PROJECT_REF ? 'supabase' : 'pglite', commit: process.env.RENDER_GIT_COMMIT,
      aiConfigured: Boolean(process.env.ZAI_API_KEY) });
  }
  next();
}
