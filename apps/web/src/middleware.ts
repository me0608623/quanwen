import { memberLink, surveyRef } from './lib/member-links';
import { isBrandPath } from './lib/brand-pages';
import { previewNavigation } from './lib/preview-origin';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Routes that require the user to be authenticated
const PROTECTED_PREFIXES = [
  '/dashboard',
  '/profile',
  '/tasks',
  '/earnings',
  '/wallet',
  '/settings',
  '/notifications',
  '/onboarding',
  '/surveys',
  '/admin',
  '/shop',
  '/mutual',
  '/spin',
];

// Auth pages — redirect already-logged-in users away
const AUTH_PREFIXES = ['/auth/login', '/auth/register'];

// Admin-only prefixes (admin role gates real authorization in API; this is just UX nicety)
const ADMIN_PREFIXES = ['/admin'];

/** Decode JWT payload without signature verification (safe for routing hints only). */
function decodeJwtRole(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    // Edge-compatible: replace URL-safe base64 chars then decode with atob
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(
      decodeURIComponent(
        Array.from(atob(b64), (c) =>
          '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2),
        ).join(''),
      ),
    ) as { role?: string };
    return payload.role ?? null;
  } catch {
    return null;
  }
}

export function middleware(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_CLOSED_BETA === '1') {
    const { pathname, hostname } = request.nextUrl;
    const fill = surveyRef(pathname.match(/^\/(?:s|tasks)\/([^/]+)$/)?.[1]);
    const survey = fill ?? surveyRef(request.nextUrl.searchParams.get('survey'));
    const auth = ['/auth/login','/auth/register','/auth/verify-email','/auth/forgot-password','/auth/reset-password'].includes(pathname);
    const login = memberLink(pathname === '/auth/register' ? 'register' : 'login', survey);
    if (hostname === 'www.quanwen.tw' || hostname === 'beta.quanwen.tw') {
      const route = (isBrandPath(pathname) && hostname !== 'beta.quanwen.tw') || fill || auth
        ? pathname : login;
      return NextResponse.redirect(new URL(route, 'https://quanwen.tw'), 308);
    }
    if (auth) {
      const response=NextResponse.next();
      response.headers.set('Referrer-Policy','no-referrer');
      response.headers.set('Cache-Control','private, no-store');
      return response;
    }
    if (pathname.startsWith('/api/v1/') || /^\/(icon\.svg|fonts\/|images\/|paper\/)/.test(pathname))
      return NextResponse.next();
    if (pathname === '/products') return NextResponse.redirect(new URL('/products/create', request.url));
    if (isBrandPath(pathname)) return NextResponse.next();
    if (['/manifest.webmanifest', '/robots.txt', '/sitemap.xml'].includes(pathname)) return NextResponse.next();
    if (['/privacy', '/terms', '/contact'].includes(pathname)) {
      return NextResponse.redirect(new URL('/#' + pathname.slice(1), 'https://quanwen.tw'));
    }
    const local = (hostname === 'localhost' || hostname === '127.0.0.1');
    const key = local ? 'qw_member' : '__Host-qw_member';
    const signedIn = request.cookies.has(key);
    const role = request.cookies.get(key + '_role')?.value;
    if (signedIn && ['/account','/center','/operations'].includes(pathname) && (role === 'surveyor' || role === 'respondent')) return NextResponse.next();
    if (signedIn && role === 'surveyor' && /^\/mutual(\/[a-f0-9-]{36})?$/.test(pathname)) return NextResponse.next();
    if (signedIn && role === 'respondent' && fill && pathname.startsWith('/s/'))
      return NextResponse.redirect(new URL('/tasks/' + fill,request.url));
    if (signedIn && (role === 'respondent' ? pathname === '/tasks' || !!fill
      : role === 'surveyor' && /^\/dashboard(\/surveys(\/.*)?)?$/.test(pathname))) return NextResponse.next();
    if (pathname.startsWith('/api/')) return new NextResponse(null,{status:403});
    return NextResponse.redirect(new URL(login,request.url));
  }
  const stable = previewNavigation(request);
  if (stable) return NextResponse.redirect(stable, {
    status: 307, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });

  const token = request.cookies.get('qw_token')?.value;
  const { pathname } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some((p) => pathname.startsWith(p));
  const isAuthPage = AUTH_PREFIXES.some((p) => pathname.startsWith(p));
  const isAdminPath = ADMIN_PREFIXES.some((p) => pathname.startsWith(p));

  // ── Not logged in: redirect to login ───────────────────────────────────────
  if (isProtected && !token) {
    const url = request.nextUrl.clone();
    url.pathname = '/auth/login';
    url.searchParams.set('redirect', pathname);
    return NextResponse.redirect(url);
  }

  // ── Already logged in: redirect away from auth pages to /dashboard ─────────────
  if (token && isAuthPage) {
    const role = decodeJwtRole(token);
    const dest = role === 'admin' ? '/admin' : '/dashboard';
    return NextResponse.redirect(new URL(dest, request.url));
  }

  // ── Admin-only path: non-admin users get bounced to /dashboard ──────────────────
  if (token && isAdminPath) {
    const role = decodeJwtRole(token);
    if (role !== 'admin') {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - _next/static (static files)
     * - _next/image (image optimisation)
     * - favicon.ico
     */
    '/((?!_next/static|_next/image|favicon\\.ico).*)',
  ],
};
