"use client";

import { useState } from "react";
import { MarketingFooter } from "@/components/marketing/marketing-footer";
import { MarketingNav } from "@/components/marketing/marketing-nav";

import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/support-email";

export default function ContactPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");

  const canSend = name.trim() && message.trim();

  const draftHref = () => {
    const lines = [
      `姓名：${name}`,
      email.trim() ? `回覆 Email：${email}` : "",
      "",
      message,
    ].filter(Boolean);
    const mailSubject = encodeURIComponent(subject.trim() || `券問聯絡：${name}`);
    const body = encodeURIComponent(lines.join("\n"));
    return `${SUPPORT_MAILTO}?subject=${mailSubject}&body=${body}`;
  };

  return (
    <main className="min-h-screen bg-[var(--q-canvas)] text-[var(--q-body)]">
      <MarketingNav />

      <section className="mx-auto max-w-2xl px-4 pb-16 pt-16 sm:px-6 lg:px-8 lg:pt-24">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--q-muted)]">Contact</p>
        <h1 className="mt-4 font-serif text-4xl leading-tight tracking-[-0.02em] text-[var(--q-ink)] sm:text-5xl">聯絡我們</h1>
        <p className="mt-4 text-base text-[var(--q-muted)]">
          如有問題、合作提案或意見回饋，歡迎來信至{" "}
          <a className="break-all underline" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>。
        </p>

        <div className="mt-8 space-y-4 rounded-xl border border-[var(--q-hairline)] bg-[var(--q-surface-card)] p-6">
          <div>
            <label id="label-name" htmlFor="contact-name" className="mb-1 block text-sm font-medium text-[var(--q-ink)]">姓名 *</label>
            <input
              id="contact-name"
              aria-labelledby="label-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-md border border-[var(--q-hairline)] bg-[var(--q-canvas)] px-3 py-2 text-sm"
              placeholder="您的稱呼"
            />
          </div>
          <div>
            <label id="label-email" htmlFor="contact-email" className="mb-1 block text-sm font-medium text-[var(--q-ink)]">回覆 Email（選填）</label>
            <input
              type="email"
              id="contact-email"
              aria-labelledby="label-email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-md border border-[var(--q-hairline)] bg-[var(--q-canvas)] px-3 py-2 text-sm"
              placeholder="方便我們回覆您的信箱"
            />
          </div>
          <div>
            <label id="label-subject" htmlFor="contact-subject" className="mb-1 block text-sm font-medium text-[var(--q-ink)]">主題（選填）</label>
            <input
              id="contact-subject"
              aria-labelledby="label-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full rounded-md border border-[var(--q-hairline)] bg-[var(--q-canvas)] px-3 py-2 text-sm"
              placeholder="例：問卷合作 / 帳號問題 / 意見回饋"
            />
          </div>
          <div>
            <label id="label-message" htmlFor="contact-message" className="mb-1 block text-sm font-medium text-[var(--q-ink)]">訊息 *</label>
            <textarea
              id="contact-message"
              aria-labelledby="label-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={5}
              className="w-full rounded-md border border-[var(--q-hairline)] bg-[var(--q-canvas)] px-3 py-2 text-sm"
              placeholder="請描述您的問題或需求"
            />
          </div>
          <a
            href={canSend ? draftHref() : undefined}
            aria-disabled={!canSend}
            className="inline-flex min-h-[44px] items-center rounded-md bg-[var(--q-primary)] px-6 py-2.5 text-sm font-semibold text-[var(--q-on-primary)] transition hover:bg-[var(--q-primary-active)] aria-disabled:opacity-50"
          >
            開啟郵件程式
          </a>
          <p className="text-xs text-[var(--q-muted)]">
            表單會產生郵件草稿，請在郵件程式中確認並寄出。若無法開啟，可複製上方信箱自行來信。
          </p>
        </div>
      </section>

      <MarketingFooter />
    </main>
  );
}
