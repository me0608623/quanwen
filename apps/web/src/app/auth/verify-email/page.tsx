"use client";
import { MemberFlow } from "../_components/member-flow";

import { Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, AlertCircle } from "lucide-react";

import { useVerifyEmail } from "@/hooks/use-auth";
import { extractApiError } from "@/lib/extract-error";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { AuthShell } from "../_components/auth-shell";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const verifyMutation = useVerifyEmail();
  const calledRef = useRef(false);

  useEffect(() => {
    if (!token || calledRef.current) return;
    calledRef.current = true;
    verifyMutation.mutate(token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const isPending = !!token && (verifyMutation.status === "idle" || verifyMutation.isPending);

  return (
    <AuthShell variant="compact">
      <div className="flex flex-col items-center justify-center py-12 text-center">
        {isPending && (
          <>
            <div className="mb-6"><LoadingSpinner variant="compact" label="正在驗證電子郵件" /></div>
            <Link
              href="/auth/login"
              className="inline-flex h-11 items-center justify-center rounded-[10px] border border-slate-300 px-6 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              返回登入
            </Link>
          </>
        )}

        {token && verifyMutation.isSuccess && (
          <>
            <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-emerald-50">
              <CheckCircle2 className="h-10 w-10 text-emerald-500" />
            </div>
            <h2 className="mb-3 text-2xl font-bold text-slate-900">電子郵件驗證成功</h2>
            <p className="mb-8 text-sm leading-relaxed text-slate-500">
              你的電子郵件已完成驗證，現在可以繼續使用帳號功能。
            </p>
            <Link
              href="/auth/login"
              className="inline-flex h-11 items-center justify-center rounded-[10px] bg-[#1F6FEB] px-6 text-sm font-bold text-white hover:bg-[#0F2A5C]"
            >
              前往登入
            </Link>
          </>
        )}

        {token && verifyMutation.isError && (
          <>
            <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-red-50">
              <AlertCircle className="h-10 w-10 text-red-500" />
            </div>
            <h2 className="mb-3 text-2xl font-bold text-slate-900">驗證失敗</h2>
            <p className="mb-8 text-sm leading-relaxed text-slate-500">
              {extractApiError(verifyMutation.error, "驗證連結無效或已過期，請重新發送驗證信。")}
            </p>
            <Link
              href="/auth/login"
              className="inline-flex h-11 items-center justify-center rounded-[10px] bg-[#1F6FEB] px-6 text-sm font-bold text-white hover:bg-[#0F2A5C]"
            >
              返回登入
            </Link>
          </>
        )}

        {!token && (
          <>
            <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-red-50">
              <AlertCircle className="h-10 w-10 text-red-500" />
            </div>
            <h2 className="mb-3 text-2xl font-bold text-slate-900">缺少驗證參數</h2>
            <p className="mb-8 text-sm text-slate-500">請開啟驗證信，重新點選信中的完整連結。</p>
            <Link
              href="/auth/login"
              className="inline-flex h-11 items-center justify-center rounded-[10px] bg-[#1F6FEB] px-6 text-sm font-bold text-white hover:bg-[#0F2A5C]"
            >
              返回登入
            </Link>
          </>
        )}
      </div>
    </AuthShell>
  );
}

function LegacyVerifyEmailPage() {
  return (
    <Suspense fallback={<LoadingSpinner variant="screen" label="正在載入驗證頁面" />}>
      <VerifyEmailContent />
    </Suspense>
  );
}

export default function VerifyEmailPage() {
  return process.env.NEXT_PUBLIC_CLOSED_BETA === "1"
    ? <MemberFlow mode="verify" /> : <LegacyVerifyEmailPage />;
}
