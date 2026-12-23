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
    if (hostname === 'www.quanwen.tw') return NextResponse.redirect(new URL(isBrandPath(pathname) ? pathname : '/', 'https://quanwen.tw'),308);
    if (pathname.startsWith('/api/v1/') || pathname === '/beta' || /^\/(icon\.svg|fonts\/|images\/|paper\/)/.test(pathname))
      return NextResponse.next();
    if (hostname === 'beta.quanwen.tw' && pathname === '/') return NextResponse.redirect(new URL('/beta', request.url));
    if (pathname === '/products') return NextResponse.redirect(new URL('/products/create', request.url));
    if (isBrandPath(pathname)) return NextResponse.next();
    if (['/manifest.webmanifest', '/robots.txt', '/sitemap.xml'].includes(pathname)) return NextResponse.next();
    if (['/privacy', '/terms', '/about', '/contact'].includes(pathname)) {
      return NextResponse.redirect(new URL('/#' + pathname.slice(1), 'https://quanwen.tw'));
    }
    const seat = request.cookies.get('qw_closed')?.value;
    const role = request.cookies.get('qw_kind')?.value;
    const fill = pathname.match(/^\/s\/([a-f0-9-]{36})$/);
    if (seat && role==='respondent' && fill) return NextResponse.redirect(new URL('/tasks/'+fill[1],request.url));
    if (seat && (role==='respondent' ? /^\/tasks(\/[a-f0-9-]{36})?$/.test(pathname)
      : (role==='surveyor'||role==='merchant') && /^\/dashboard(\/surveys(\/.*)?)?$/.test(pathname))) return NextResponse.next();
    if (pathname.startsWith('/api/')) return new NextResponse(null,{status:403});
    const target = new URL('/beta',request.url);
    if (fill) target.searchParams.set('survey',fill[1]);
    return NextResponse.redirect(target);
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
