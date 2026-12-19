'use client';

import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMe, useLinkedProviders, useUnbindProvider } from '@/hooks/use-auth';
import { GoogleLogo, LineLogo, AppleLogo } from '@/components/icons/oauth-logos';
import { startOAuth, providerLabels, type Provider } from '@/lib/oauth';
import { useOAuthProviders } from '@/hooks/use-oauth-providers';
import { extractApiError } from '@/lib/extract-error';

const PROVIDERS = [
  { key: 'google', icon: <GoogleLogo size={20} /> },
  { key: 'line', icon: <LineLogo size={20} className="text-[#06b54c]" /> },
  { key: 'apple', icon: <AppleLogo size={20} /> },
] as const;

function AccountsContent() {
  const searchParams = useSearchParams();
  const { data: me } = useMe();
  const { data: linked = [], isLoading } = useLinkedProviders();
  const unbind = useUnbindProvider();
  const { data: available = [], isFetching } = useOAuthProviders();
  const [binding, setBinding] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(() => {
    const bound = PROVIDERS.find(p => p.key === searchParams.get('bound'));
    if (bound) return { message: `已成功綁定 ${providerLabels[bound.key]}`, type: 'success' };
    switch (searchParams.get('error')) {
      case 'oauth_failed': return { message: '綁定失敗，請重新嘗試', type: 'error' };
      case 'cancelled': return { message: '已取消綁定', type: 'error' };
      case 'bind_expired': return { message: '綁定連結已過期，請重新點擊「綁定」按鈕', type: 'error' };
      case 'already_bound': return { message: '此第三方帳號已被其他帳號綁定，無法重複綁定', type: 'error' };
      default: return null;
    }
  });

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const linkedSet = new Set(linked.map((l) => l.provider));

  const handleBind = async (provider: Provider) => {
    setBinding(true);
    try {
      await startOAuth(provider, 'bind');
    } catch {
      setToast({ message: '綁定啟動失敗，請重試', type: 'error' });
    } finally {
      setBinding(false);
    }
  };

  const handleUnbind = async (provider: string) => {
    if (!confirm(`確定要解除 ${provider.toUpperCase()} 綁定嗎？`)) return;
    try {
      await unbind.mutateAsync(provider);
      setToast({ message: `已解除 ${provider.toUpperCase()} 綁定`, type: 'success' });
    } catch (e) {
      setToast({ message: extractApiError(e, '解除失敗'), type: 'error' });
    }
  };

  return (
    <main className="space-y-6">
      {toast && (
        <div className={`fixed top-4 right-4 z-50 rounded-md px-4 py-2 text-sm shadow-lg ${
          toast.type === 'error'
            ? 'bg-destructive text-destructive-foreground'
            : 'bg-primary text-primary-foreground'
        }`}>
          {toast.message}
        </div>
      )}

      <div>
        <h1 className="text-2xl font-bold">帳號連結</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          管理你的第三方登入方式，連結後可使用該服務直接登入。
        </p>
      </div>

      {/* Account info */}
      <section className="rounded-lg border border-border p-4 space-y-1">
        <p className="text-sm font-medium">{me?.displayName}</p>
        <p className="text-xs text-muted-foreground">{me?.email}</p>
      </section>

      {/* Providers */}
      <section className="space-y-3">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">載入中...</p>
        ) : (
          PROVIDERS.map((p) => {
            const isLinked = linkedSet.has(p.key);
            const linkedInfo = linked.find((l) => l.provider === p.key);

            return (
              <div
                key={p.key}
                className="flex items-center justify-between rounded-lg border border-border px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3 break-all">
                  {p.icon}
                  <div>
                    <p className="text-sm font-medium">{providerLabels[p.key]}</p>
                    {isLinked && linkedInfo && (
                      <>
                        {linkedInfo.providerEmail && (
                          <p className="text-xs text-muted-foreground">{linkedInfo.providerEmail}</p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          已連結於 {new Date(linkedInfo.linkedAt).toLocaleDateString('zh-TW')}
                        </p>
                      </>
                    )}
                    {!isLinked && (
                      <p className="text-xs text-muted-foreground">未連結</p>
                    )}
                  </div>
                </div>

                {isLinked ? (
                  <button
                    onClick={() => handleUnbind(p.key)}
                    disabled={unbind.isPending}
                    className="rounded-md border border-destructive px-3 py-1 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-50"
                  >
                    解除綁定
                  </button>
                ) : (
                  <button
                    onClick={() => void handleBind(p.key)}
                    disabled={binding || !available.includes(p.key)}
                    className="shrink-0 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:bg-slate-100 disabled:text-slate-600"
                  >
                    {available.includes(p.key) ? '綁定' : isFetching ? '確認中' : '未開放'}
                  </button>
                )}
              </div>
            );
          })
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        ※ 解除綁定需確保帳號有其他登入方式（電子郵件密碼或其他第三方連結）。
      </p>
    </main>
  );
}

// The navbar can populate the client-only account cache before this
// Suspense boundary hydrates. Keep the initial server/client markup identical.
const subscribe = () => () => {};
const loading = <p role="status" className="py-8 text-center text-slate-600">正在載入帳號連結…</p>;

export default function AccountsPage() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  return <Suspense fallback={loading}>{hydrated ? <AccountsContent /> : loading}</Suspense>;
}
