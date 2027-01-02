import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, Mail } from 'lucide-react';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/support-email';
import policies from './policies.json';
import s from './legal.module.css';

type Kind = 'privacy' | 'terms';
const digits = (i: number) => String(i + 1).padStart(2, '0');
const chapterId = (i: number) => 'chapter-' + (i + 1);

function Notice({ kind }: { kind: Kind }) {
  const doc = policies[kind];
  return (
    <div className={s.note}>
      <strong>{doc.heading}</strong>
      <p>{doc.summary}</p>
      <p className={s.identity}>
        營運及資料蒐集者　{policies.operator}
        <br />
        版本日期　<time dateTime={policies.version}>{policies.version}</time>
      </p>
    </div>
  );
}

function Sections({ kind, index }: { kind: Kind; index: number }) {
  const doc = policies[kind];
  const offset = doc.chapters.slice(0, index).reduce((n, c) => n + c.sections.length, 0);
  return doc.chapters[index].sections.map((section, i) => (
    <div className={s.section} key={section.title}>
      <h3>
        <span>第 {offset + i + 1} 條</span>
        {section.title}
      </h3>
      {section.paragraphs.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </div>
  ));
}

export function LegalSummary({ kind }: { kind: Kind }) {
  return (
    <div className={s.summary}>
      <Notice kind={kind} />
      <a className={s.read} href={'/' + kind}>
        閱讀完整{policies[kind].title}
        <ArrowUpRight size={18} aria-hidden />
      </a>
      {policies[kind].chapters.map((chapter, i) => (
        <details key={chapter.title}>
          <summary>
            {digits(i)}　{chapter.title}
          </summary>
          <Sections kind={kind} index={i} />
        </details>
      ))}
    </div>
  );
}

export function LegalDocument({ kind }: { kind: Kind }) {
  const doc = policies[kind];
  const other = kind === 'privacy' ? 'terms' : 'privacy';
  return (
    <main className={s.page}>
      <div className={s.inner}>
        <nav className={s.bar} aria-label="文件導覽">
          <Link href="/">
            <ArrowLeft size={17} aria-hidden />
            券問 QuanWen
          </Link>
          <Link href={'/' + other}>
            {policies[other].title}
            <ArrowUpRight size={17} aria-hidden />
          </Link>
        </nav>
        <h1>{doc.title}</h1>
        <Notice kind={kind} />
        <div id="top" className={s.columns}>
          <nav className={s.contents} aria-label="章節目錄">
            <strong>章節目錄</strong>
            {doc.chapters.map((chapter, i) => (
              <a key={chapter.title} href={'#' + chapterId(i)}>
                <span>{digits(i)}</span>
                {chapter.title}
              </a>
            ))}
            <a href="#contact">
              <Mail size={17} aria-hidden />
              聯絡營運者
            </a>
          </nav>
          <article aria-label={doc.title}>
            {doc.chapters.map((chapter, i) => (
              <section key={chapter.title} id={chapterId(i)} tabIndex={-1} className={s.chapter}>
                <h2>
                  <span>{digits(i)}</span>
                  {chapter.title}
                </h2>
                <Sections kind={kind} index={i} />
                <a className={s.top} href="#top">
                  回到目錄 ↑
                </a>
              </section>
            ))}
            <footer id="contact" className={s.contact} tabIndex={-1}>
              <h2>聯絡營運者</h2>
              <p>
                {kind === 'privacy'
                  ? '如需行使個資權利，請以「個資請求」為主旨，說明要處理的項目與範圍。'
                  : '如需申訴或檢舉，請寫明案件類型、相關編號與希望如何處理。'}
              </p>
              <a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>
              <p>請另開新信，不要轉寄含驗證連結、密碼或未遮蔽個資的信件。</p>
            </footer>
          </article>
        </div>
      </div>
    </main>
  );
}
