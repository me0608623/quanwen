import { json, type RequestHandler } from 'express';

const parseLargeJson = json({ limit: '512kb' });

// Nest detects registered parsers by function name. Mounting express.json()
// directly on a prefix would suppress its default parser for all other routes.
export const surveyBody: RequestHandler = (req, res, next) => {
  const draft = req.method === 'POST' && /^\/api\/v1\/editor-drafts\/[^/]+\/?$/.test(req.path);
  const manual = (req.method === 'POST' && /^\/api\/v1\/surveys\/?$/.test(req.path)) ||
    (req.method === 'PATCH' && /^\/api\/v1\/surveys\/[^/]+\/?$/.test(req.path));
  if (draft || manual) return parseLargeJson(req, res, next);
  next();
};
