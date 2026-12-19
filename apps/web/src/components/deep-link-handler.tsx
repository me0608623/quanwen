'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

type Listener = { remove(): Promise<void> };
type App = { addListener(event: 'appUrlOpen', callback: (event: { url: string }) => void): Promise<Listener> };

export function DeepLinkHandler() {
  const router = useRouter();
  useEffect(() => {
    const app = (window as Window & { Capacitor?: { Plugins?: { App?: App } } }).Capacitor?.Plugins?.App;
    if (!app?.addListener) return;
    let cancelled = false;
    const listener = app.addListener('appUrlOpen', ({ url }) => {
      if (cancelled) return;
      // Accept only the same short-lived ticket that the web client redeems.
      const target = url.match(/^quanwen:\/\/(auth\/callback#ticket=[a-f0-9]{64}|(auth\/login|settings\/accounts)\?error=(cancelled|oauth_failed))$/);
      if (!target) return;
      void import('@capacitor/browser').then(({ Browser }) => Browser.close()).catch(() => {});
      router.replace('/' + target[1]);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      void listener.then(handle => handle?.remove());
    };
  }, [router]);
  return null;
}
