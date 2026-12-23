"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Information, isTopic, type Topic } from "./information";
import {
  chapters,
  productIds,
  guides,
  guideIds,
  type Guide,
  type Chapter,
} from "@/lib/brand-pages";
import { Mark } from "./mark";
import s from "./home.module.css";
const beta = "https://beta.quanwen.tw/beta";
const links = [
  ["/products/create", "產品功能"],
  ["/experience", "體驗中心"],
  ["/#stories", "使用情境"],
  ["/#business", "企業合作"],
  ["/#faq", "常見問題"],
  ["/about", "關於券問"],
];
export function Swallow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 62 48" fill="currentColor">
      <path d="M1 5 34 15 41 24 49 8 54 6 62 9 55 12 49 24 31 34 12 46 25 31 22 22Z" />
      <path fill="var(--wing,#65805c)" d="M1 5 34 15 41 24 27 19Z" />
      <path fill="var(--wing,#65805c)" d="m25 31 16-7-10 10-19 12Z" />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        d="m31 29-19 4 13-6"
      />
    </svg>
  );
}
function Logo({ footer = false }: { footer?: boolean }) {
  return (
    <Link
      prefetch={false}
      className={s.logo}
      href="/#top"
      aria-label="券問 QuanWen 首頁"
    >
      <Mark reverse={footer} animate={!footer} />
      <b>券問</b>
      <span lang="en">QuanWen</span>
    </Link>
  );
}
export function Swash() {
  return (
    <svg viewBox="0 0 140 22" aria-hidden="true">
      <path d="M1 16C34-14 100 45 139 3" fill="none" stroke="currentColor" />
    </svg>
  );
}

export function BrandFrame({
  children,
  section = "home",
}: {
  children: ReactNode;
  section?: "home" | "experience" | Chapter | Guide;
}) {
  const guide = Object.hasOwn(guides, section);
  const [menu, toggle] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const previous = useRef("");
  const [topic, show] = useState<Topic | null>(null);

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const readHash = () => {
      const name = location.hash.slice(1);
      if (!isTopic(name)) previous.current = location.hash;
      show(isTopic(name) ? name : null);
      toggle(false);
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);
  useEffect(() => {
    if (
      !("IntersectionObserver" in window) ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add(s.arrived);
            observer.unobserve(entry.target);
          }
        }),
      { threshold: 0.08 },
    );
    root.current
      ?.querySelectorAll("[data-reveal]")
      .forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (menu)
      root.current
        ?.querySelector<HTMLAnchorElement>("#brand-nav a")
        ?.focus({ preventScroll: true });
  }, [menu]);
  function close() {
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search + previous.current,
    );
    show(null);
  }
  return (
    <div className={s.site} id="top" ref={root}>
      <header
        className={s.header}
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu) {
            toggle(false);
            trigger.current?.focus();
          }
        }}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
            toggle(false);
        }}
      >
        <Logo />
        <nav
          className={s.nav}
          id="brand-nav"
          aria-label="官網導覽"
          data-open={menu}
        >
          {links.map(([id, text]) => (
            <a
              key={id}
              href={
                section === "home" && id.startsWith("/#") ? id.slice(1) : id
              }
              aria-current={
                (section === "experience" && id === "/experience") ||
                (guide && id === "/about")
                  ? "page"
                  : section !== "home" &&
                      section !== "experience" &&
                      !guide &&
                      id === "/products/create"
                    ? "true"
                    : undefined
              }
              onClick={() => toggle(false)}
            >
              {text}
            </a>
          ))}
        </nav>
        <div className={s.actions}>
          <a className={s.enter} href={beta}>
            進入平台 <ArrowUpRight size={17} />
          </a>
          <a className={s.cta} href="#join">
            加入券問
          </a>
          <button
            className={s.menu}
            ref={trigger}
            aria-controls="brand-nav"
            aria-expanded={menu}
            aria-label={menu ? "關閉導覽" : "開啟導覽"}
            onClick={() => toggle((v) => !v)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <main
        onPointerDown={() => {
          if (menu) toggle(false);
        }}
      >
        {guide ? (
          <nav aria-label="認識券問" className={s.chapters + " " + s.guideNav}>
            {guideIds.map((id) => (
              <a
                key={id}
                href={"/" + id}
                aria-current={section === id ? "page" : undefined}
              >
                {guides[id]}
              </a>
            ))}
          </nav>
        ) : (
          section !== "home" && (
            <nav aria-label="產品功能分類" className={s.chapters}>
              {productIds.map((id) => (
                <a
                  key={id}
                  aria-current={section === id ? "page" : undefined}
                  href={"/products/" + id}
                >
                  {chapters[id]}
                </a>
              ))}
            </nav>
          )
        )}
        {children}
      </main>
      <footer className={s.footer}>
        <Logo footer />
        <nav aria-label="頁尾導覽">
          {[
            ...guideIds.map((id) => ["/" + id, guides[id]]),
            ["track", "查詢進度"],
            ["contact", "聯絡我們"],
            ["terms", "服務條款"],
            ["privacy", "隱私權說明"],
          ].map(([k, v]) => (
            <a key={k} href={k.startsWith("/") ? k : "#" + k}>
              {v}
            </a>
          ))}
        </nav>
        <small>© 2026 QuanWen</small>
      </footer>
      {topic && <Information key={topic} topic={topic} close={close} />}
    </div>
  );
}
