'use client';

import {
  CircleCheck,
  ClipboardList,
  ClipboardPaste,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileType,
  FolderOpen,
  Sheet,
  TriangleAlert,
} from 'lucide-react';
import {
  parseGoogleBody,
  parseQuestionText,
  readQuestionFile,
  parseSurveyMonkey,
} from '@/lib/question-transfer';
import { InlineIcon } from '@/components/icons/inline-icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useHydrated } from '@/hooks/use-hydrated';
import { useMe } from '@/hooks/use-auth';
import css from './import.module.css';
import { cachePreview, discard, readSnapshot, snapshotKey } from './recovery';
import { useTabsKeyboard } from '@/hooks/use-tabs-keyboard';
import { useRouter } from 'next/navigation';
import { extractApiError } from '@/lib/extract-error';
import { useAppToast } from '@/components/ui/app-toast';
import { useSubmitImportAppeal } from '@/hooks/use-import-appeals';
import {
  useImportJson,
  useImportXlsx,
  useImportCsv,
  useImportGoogleForms,
  useImportGoogleSheets,
  useImportPdf,
  useImportSurveyCake,
  useDownloadXlsxTemplate,
  type ImportResult,
  type ImportTemplate,
  type GoogleFormsImportResult,
} from '@/hooks/use-surveys';

const closed = process.env.NEXT_PUBLIC_CLOSED_BETA === '1';
const sources = [
  { key: 'google-forms', label: 'Google 表單', icon: ClipboardList, panel: GoogleFormsImportPanel },
  { key: 'surveycake', label: 'SurveyCake', icon: ClipboardPaste, panel: SurveyCakeImportPanel },
  { key: 'text', label: '貼上題目', icon: FileText, panel: TextPanel },
  { key: 'json', label: '問卷 JSON', icon: FileJson, panel: JsonImportPanel },
  { key: 'excel', label: 'Excel', icon: FileSpreadsheet, panel: ExcelImportPanel },
  { key: 'csv', label: 'CSV', icon: FileText, panel: CsvImportPanel },
  { key: 'google-sheets', label: 'Google 試算表', icon: Sheet, panel: GoogleSheetsImportPanel },
  { key: 'pdf', label: 'PDF', icon: FileType, panel: PdfImportPanel },
] as const;
const tabs = closed ? sources.slice(0, 4) : sources;
type ImportTab = (typeof sources)[number]['key'];
const keys = tabs.map((t) => t.key);
type PanelProps = {
  onSuccess: (r: ImportResult) => void;
  onError: (message: string) => void;
  disabled: boolean;
};

export default function SurveyImportPage() {
  const { data: me, isLoading } = useMe();
  const hydrated = useHydrated();
  if (!hydrated || isLoading)
    return (
      <p role="status" className="p-6">
        載入匯入工具…
      </p>
    );
  return <ImportWorkspace key={me?.id ?? 'guest'} owner={me?.id} />;
}

function ImportWorkspace({ owner }: { owner?: string }) {
  const router = useRouter();
  const { showToast, toastNode } = useAppToast();
  const key = snapshotKey(owner);
  const [backup, setBackup] = useState(() => readSnapshot(key, keys));
  const [cached, setCached] = useState(false);
  const [started, start] = useState(false);
  const [slots, setSlots] = useState([{ tab: 'google-forms' as ImportTab, id: 0 }]);
  const [undo, setUndo] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [fromMutual] = useState(() => new URLSearchParams(window.location.search).get('mode') === 'mutual');
  const [activeTab, select] = useState<ImportTab>('google-forms');
  const [rights, confirm] = useState(false);
  const generation = useRef(0);
  const [current, setCurrent] = useState(0);
  function invalidate() {
    generation.current += 1;
    setCurrent(generation.current);
  }
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState('');
  const save = useImportJson('draft');
  const source = tabs.find((t) => t.key === activeTab)!;
  const activeSlot = slots.find((s) => s.tab === activeTab)!;
  const preview = result?.template;
  const reset = () => {
    invalidate();
    confirm(false);
    setError('');
    setResult(null);
    if (preview) setBackup(readSnapshot(key, keys));
    start(true);
  };
  const replaceInput = (restore: boolean) => {
    reset();
    setSlots([
      { tab: activeTab, id: restore ? undo! : generation.current },
      ...slots.filter((s) => s.tab !== activeTab || (!restore && s.id === activeSlot.id)),
    ]);
    setUndo(restore ? null : activeSlot.id);
    showToast(restore ? '已復原輸入內容' : '已清除本頁輸入', 'success');
  };
  const switchSource = (tab: ImportTab) => {
    if (tab === activeTab || save.isPending) return;
    reset();
    setSlots([
      { tab, id: slots.find((s) => s.tab === tab)?.id ?? generation.current },
      ...slots.filter((s) => s.tab !== tab && s.id !== undo),
    ]);
    setUndo(null);
    select(tab);
  };
  const { handleKeyDown, registerRef } = useTabsKeyboard(keys, activeTab, switchSource);
  const created = result?.status === 'draft';
  const step = created ? 4 : preview ? 3 : started || rights ? 2 : 1;
  useEffect(() => {
    if (step >= 3) heading.current?.focus();
  }, [step]);
  function acceptPreview(r: ImportResult, tab: ImportTab) {
    if (generation.current !== current || !rights || tab !== activeTab) return;
    if (!r.template || r.status !== 'preview') {
      setError('預覽失敗，請重新確認來源。');
      return;
    }
    invalidate();
    setResult(r);
    setError('');
    setBackup(null);
    setCached(cachePreview(key, tab, r));
  }
  return (
    <main className={css.root + ' mx-auto w-full max-w-3xl space-y-5 pb-12 text-paper-ink'}>
      {toastNode}
      <nav aria-label="麵包屑" className="flex items-center gap-3 text-sm text-paper-muted">
        <Link
          className="inline-flex min-h-11 items-center underline underline-offset-4"
          href={fromMutual ? '/mutual' : '/dashboard'}
        >
          {fromMutual ? '互惠問卷' : '我的問卷'}
        </Link>
        <span aria-hidden>›</span>
        {preview ? (
          <button disabled={save.isPending} onClick={reset} className="underline underline-offset-4">
            匯入問卷
          </button>
        ) : (
          '匯入問卷'
        )}
        {step >= 3 && (
          <>
            <span aria-hidden>›</span>
            <span aria-current="page">{created ? '草稿已建立' : '預覽核對'}</span>
          </>
        )}
      </nav>
      <header>
        <h1
          ref={heading}
          tabIndex={-1}
          className="mb-2 scroll-mt-24 font-serif text-3xl font-bold outline-none"
        >
          {fromMutual ? '匯入互惠問卷' : '匯入問卷'}
        </h1>
        <p className="text-sm leading-6 text-paper-muted">
          將題目轉成可編輯的草稿。原問卷保持不變，歷史回覆不會搬過來。
        </p>
      </header>
      <ol aria-label="匯入進度" className={css.steps}>
        {['選擇來源', '輸入內容', '預覽核對', '建立草稿'].map((label, i) => (
          <li key={label} data-reached={step >= i + 1} aria-current={step === i + 1 ? 'step' : undefined}>
            <span>{step > i + 1 ? '✓' : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      {backup && !preview && !created && (
        <aside className="rounded-xl border border-paper-line bg-paper-sand p-4 text-sm">
          <strong>上次預覽的 {backup.result.questionsCount} 題還在此分頁</strong>
          <p>恢復後請重新確認授權與轉換提醒。</p>
          <div className="flex gap-5">
            <button
              type="button"
              className="font-bold underline"
              onClick={() => {
                const saved = readSnapshot(key, keys);
                setBackup(null);
                if (!saved) return showToast('暫存已過期，請重新匯入', 'info');
                switchSource(saved.source as ImportTab);
                confirm(false);
                setCached(true);
                setResult(saved.result);
              }}
            >
              恢復預覽
            </button>
            <button
              onClick={() => {
                discard(key);
                setBackup(null);
              }}
            >
              捨棄暫存
            </button>
          </div>
        </aside>
      )}
      {!created && (
        <>
          <div
            role="tablist"
            aria-label="匯入格式"
            className="grid grid-cols-2 gap-1 rounded-xl border border-paper-line bg-paper-sand p-1 sm:grid-cols-4"
          >
            {tabs.map(({ key, icon, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={'import-tab-' + key}
                aria-selected={activeTab === key}
                tabIndex={activeTab === key ? 0 : -1}
                aria-controls={'import-panel-' + key}
                ref={(el) => registerRef(key, el)}
                onKeyDown={handleKeyDown}
                disabled={save.isPending}
                onClick={() => {
                  start(true);
                  switchSource(key);
                }}
                className={
                  'min-h-11 rounded-lg px-2 text-sm font-semibold ' +
                  (activeTab === key ? 'bg-paper-ink text-white' : 'hover:bg-white/70')
                }
              >
                <InlineIcon icon={icon} className="mr-1.5" />
                {label}
              </button>
            ))}
          </div>
          <section
            role="tabpanel"
            id={'import-panel-' + activeTab}
            aria-labelledby={'import-tab-' + activeTab}
            className={css.panel + ' space-y-5 rounded-2xl border border-paper-line bg-white p-4 sm:p-6'}
          >
            {!preview && (
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">{source.label}</h2>
                <div className="flex gap-3 text-sm text-paper-muted underline underline-offset-4">
                  {undo !== null && <button onClick={() => replaceInput(true)}>復原清除</button>}
                  <button onClick={() => replaceInput(false)}>清除輸入</button>
                </div>
              </div>
            )}
            <div className="rounded-xl bg-paper-sand/70 p-3">
              <label className="flex items-start gap-3 text-sm font-semibold leading-6">
                <input
                  aria-label="我是權利人或已獲授權，可在券問重製及使用題目，並已移除填答紀錄與個資。"
                  type="checkbox"
                  checked={rights}
                  disabled={save.isPending}
                  onChange={(e) => {
                    invalidate();
                    confirm(e.target.checked);
                  }}
                  className="mt-1 size-4 shrink-0 accent-teal-800"
                />
                我是權利人或已獲授權，可在券問重製及使用題目，並已移除填答紀錄與個資。
              </label>
              <p className="ml-7 mt-1 text-xs leading-5 text-paper-muted">
                公開連結不代表授權。量表、圖片與題庫請另查授權範圍。請勿為了匯入而公開私人表單。
                {closed && '會員須先完成信箱驗證。'}
              </p>
              <details className="ml-7 text-xs text-paper-muted">
                <summary title="他人編製的量表、圖片或題庫可能需要另外授權">
                  哪些內容需要另外取得授權？
                </summary>
                若題目來自他人編製的量表、題庫或教材，請先核對授權是否涵蓋重製、修改與線上發布。無法確認時，請先移除相關內容。
              </details>
            </div>
            <div
              hidden={!!preview}
              onClick={(event) => {
                if ((event.target as Element).closest('[data-source-mode]')) {
                  reset();
                }
              }}
              onChange={() => {
                invalidate();
                start(true);
                setError('');
              }}
            >
              {slots.map(({ tab, id }) => {
                const Panel = tabs.find((t) => t.key === tab)!.panel;
                const active = id === activeSlot.id;
                return (
                  <div hidden={!active} key={tab + id}>
                    <Panel
                      disabled={!rights || !!preview || !active}
                      onError={(message) => {
                        if (active && generation.current === current) setError(message);
                      }}
                      onSuccess={(r) => {
                        if (active) acceptPreview(r, tab);
                      }}
                    />
                  </div>
                );
              })}
              {!rights && <p className="mt-3 text-xs text-paper-muted">請先勾選上方授權聲明，再預覽題目。</p>}
            </div>
            {preview && (
              <div className="text-sm text-paper-muted" role="status">
                {cached ? '已暫存於此分頁，最多保留 24 小時。' : '本次預覽未暫存，請在離開前建立草稿。'}
                {cached && (
                  <button
                    className="ml-3 underline"
                    onClick={() => {
                      discard(key);
                      setCached(false);
                    }}
                  >
                    刪除暫存
                  </button>
                )}
              </div>
            )}
            {preview && (
              <ImportPreview
                template={preview}
                warnings={result.warnings}
                busy={save.isPending}
                authorized={rights}
                rename={(title) => {
                  if (
                    cached &&
                    !cachePreview(key, activeTab, {
                      ...result,
                      template: { ...preview, survey: { ...preview.survey, title } },
                    })
                  )
                    setCached(false);
                }}
                back={() => {
                  setResult(null);
                  setError('');
                  confirm(false);
                }}
                save={(template) => {
                  if (!rights || save.isPending) return;
                  setError('');
                  save.mutate(
                    { ...template },
                    {
                      onSuccess: (r) => {
                        discard(key);
                        setCached(false);
                        showToast('草稿已建立，尚未發布', 'success');
                        setResult({ ...r, warnings: [...new Set([...result.warnings, ...r.warnings])] });
                        confirm(false);
                      },
                      onError: (e) => setError(extractApiError(e, '建立失敗，請檢查題目或會員權限。')),
                    },
                  );
                }}
              />
            )}
          </section>
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}
            </p>
          )}
          {!closed && rights && !preview && <ImportAppealSection highlight={!!error} />}
        </>
      )}
      {created && (
        <ImportResultCard result={result} onEdit={() => router.push('/dashboard/surveys/' + result.id)} />
      )}
    </main>
  );
}

function TextPanel({ onSuccess, onError, disabled }: PanelProps) {
  const mutation = useImportJson();
  const [title, name] = useState('');
  const [content, set] = useState('');
  const example =
    '【單選】平常如何通勤？*\n步行\n公車\n捷運\n\n【複選】選擇交通工具時重視什麼？\n時間\n費用\n舒適度\n\n【簡答】還有其他建議嗎？';
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6">
        適用 SurveyMonkey 或其他平台。有 SurveyMonkey 設計檔可改用「問卷
        JSON」。從空白問卷複製題目，每題之間留一個空行，選項各占一行。題目前可加【單選】【複選】【簡答】，題尾加
        * 表示必填。未標示時，有選項預設單選，無選項為簡答。
      </p>
      <label className="block text-sm">
        問卷名稱
        <input
          aria-label="問卷名稱"
          value={title}
          onChange={(e) => name(e.target.value)}
          maxLength={200}
          className="mt-1 block w-full rounded-md border p-2"
        />
      </label>
      <label className="block text-sm">
        題目與選項
        <textarea
          aria-label="題目與選項"
          rows={10}
          className="mt-1 block w-full rounded-md border p-3"
          value={content}
          onChange={(e) => set(e.target.value)}
          placeholder={example}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
          disabled={disabled || mutation.isPending || !title.trim() || !content.trim()}
          onClick={() => {
            try {
              mutation.mutate(parseQuestionText(title, content), {
                onSuccess,
                onError: (e) => onError(extractApiError(e, '請確認題目格式。')),
              });
            } catch (e) {
              onError((e as Error).message);
            }
          }}
        >
          預覽題目
        </button>
        {!content && (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => {
              if (!title) name('通勤習慣調查');
              set(example);
            }}
          >
            載入範例
          </button>
        )}
      </div>
    </div>
  );
}

const kinds: Record<string, string> = {
  single_choice: '單選',
  multiple_choice: '複選',
  matrix: '矩陣',
  rating: '評分',
  text: '文字',
};
function ImportPreview({
  template,
  warnings,
  busy,
  authorized,
  rename,
  back,
  save,
}: {
  template: ImportTemplate;
  warnings: string[];
  busy: boolean;
  authorized: boolean;
  rename: (title: string) => void;
  back: () => void;
  save: (t: ImportTemplate) => void;
}) {
  const survey = template.survey;
  const [title, name] = useState(survey.title);
  const [mutual, setMutual] = useState(
    () =>
      survey.type === 'mutual' ||
      (!survey.externalUrl && new URLSearchParams(window.location.search).get('mode') === 'mutual'),
  );
  const [accepted, ack] = useState(false);
  const skipped = warnings.filter((w) => /^(略過第|跳過第|第 .+已略過)/.test(w)).length;
  const review = warnings.length - skipped;
  return (
    <div className="space-y-4 break-words">
      <h2 className="text-lg font-bold" role="status">
        預覽 · {survey.questions.length} 題
      </h2>
      <div className="grid grid-cols-3 divide-x divide-paper-line rounded-xl bg-paper-sand py-3 text-center text-sm">
        {(
          [
            ['成功轉換', survey.questions.length],
            ['略過項目', skipped],
            ['待核對提醒', review],
          ] as const
        ).map(([text, n]) => (
          <div key={text}>
            <strong className="block text-xl tabular-nums">{n}</strong>
            {text}
          </div>
        ))}
      </div>
      <label className="block text-sm">
        草稿名稱
        <input
          aria-label="草稿名稱"
          className="mt-1 block w-full rounded-md border p-2"
          value={title}
          maxLength={200}
          disabled={busy}
          onChange={(e) => {
            name(e.target.value);
            rename(e.target.value);
          }}
        />
      </label>
      {survey.description && <p className="whitespace-pre-line text-sm">{survey.description}</p>}
      {survey.externalUrl && (
        <p className="text-sm">此外部問卷連結將保留於草稿中，請確認來源。{survey.externalUrl}</p>
      )}
      <p className="text-sm leading-6">
        請核對選項、必填與題序。外部平台的分頁、圖片與跳題規則可能需要在編輯器重設。建立草稿後仍須自行發布。
      </p>
      <details className="text-sm text-paper-muted">
        <summary title="建立草稿後，可於編輯器手動補上漏題">如何處理被略過的項目？</summary>
        請對照原問卷，在建立草稿後手動補上漏題與跳題設定。提醒數量包含整份問卷的設定，一題可能有多則提醒。
      </details>
      {warnings.length > 0 && (
        <aside className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <ul className="list-inside list-disc">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
          <label className="mt-2 flex gap-2">
            <input
              aria-label="我已確認略過的項目與轉換提醒"
              type="checkbox"
              disabled={busy}
              checked={accepted}
              onChange={(e) => ack(e.target.checked)}
            />
            我已確認略過的項目與轉換提醒
          </label>
        </aside>
      )}
      <ol className="max-h-96 divide-y divide-paper-line overflow-y-auto rounded-lg border border-paper-line px-4">
        {survey.questions.map((q, i) => (
          <li key={i} className="py-3">
            <p className="text-xs text-paper-muted">
              {i + 1} · {kinds[q.type] || q.type} · {q.isRequired ? '必填' : '選填'}
            </p>
            <p className="my-1 font-semibold">{q.title}</p>
            {q.description && <p className="text-sm">{q.description}</p>}
            {q.options?.length ? (
              <p className="text-sm">{q.options.map((o) => o.label).join(' ／ ')}</p>
            ) : null}
            {q.config && Object.keys(q.config).length > 0 && (
              <details className="text-xs">
                <summary>題目設定</summary>
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(q.config, null, 2)}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
      {!survey.externalUrl && (
        <label className="flex items-start gap-2 text-sm">
          <input
            aria-label="設為站內互惠問卷（不發問幣，發布並配對後須在期限內互填）"
            type="checkbox"
            disabled={busy}
            className="mt-1"
            checked={mutual}
            onChange={(e) => setMutual(e.target.checked)}
          />
          設為站內互惠問卷（不發問幣，發布並配對後須在期限內互填）
        </label>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={!authorized || busy || !title.trim() || (!accepted && warnings.length > 0)}
          className="rounded-lg bg-paper-ink px-5 py-2 font-semibold text-white disabled:opacity-50"
          onClick={() =>
            save({
              ...template,
              survey: {
                ...survey,
                title: title.trim(),
                type: mutual ? 'mutual' : 'standard',
                rewardPoints: mutual ? 0 : survey.rewardPoints,
              },
            })
          }
        >
          {busy ? '建立中…' : '確認建立草稿'}
        </button>
        <button type="button" disabled={busy} className="text-sm underline" onClick={back}>
          返回修改
        </button>
      </div>
    </div>
  );
}

// ─── 匯入失敗申訴 ──────────────────────────────────────────────────────────────

function ImportAppealSection({ highlight }: { highlight: boolean }) {
  const [open, setOpen] = useState(false);
  const [surveyUrl, setSurveyUrl] = useState('');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  const submit = useSubmitImportAppeal();
  const { showToast, toastNode } = useAppToast();

  if (done) {
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <p className="font-semibold">
          <InlineIcon icon={CircleCheck} /> 申訴已送出
        </p>
        <p className="mt-1">管理員會盡快協助匯入，完成後你會收到通知，並可在「我的問卷」看到草稿。</p>
      </div>
    );
  }

  return (
    <div
      className={`rounded-lg border p-4 ${highlight ? 'border-amber-300 bg-amber-50' : 'border-border bg-muted/30'}`}
    >
      {toastNode}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">匯入失敗了？讓我們幫你匯入</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            貼上你的問卷連結（Google 表單等），送出申訴後管理員會直接幫你匯入成草稿。
          </p>
        </div>
        {!open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="shrink-0 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            匯入失敗申訴
          </button>
        )}
      </div>

      {open && (
        <div className="mt-3 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium">問卷連結 *</label>
            <input
              aria-label="問卷連結"
              type="url"
              value={surveyUrl}
              onChange={(e) => setSurveyUrl(e.target.value)}
              placeholder="https://forms.gle/..."
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">問卷主題（選填）</label>
            <input
              aria-label="問卷主題（選填）"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例：手機品牌使用習慣調查"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">說明（選填）</label>
            <textarea
              aria-label="說明（選填）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="匯入時遇到什麼問題、或有什麼要請管理員注意的"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!surveyUrl.trim() || submit.isPending}
              onClick={async () => {
                try {
                  await submit.mutateAsync({
                    surveyUrl: surveyUrl.trim().split(/[?#]/)[0],
                    title: title.trim() || undefined,
                    note: note.trim() || undefined,
                  });
                  setDone(true);
                } catch (err) {
                  showToast(extractApiError(err, '送出失敗，請稍後再試'), 'error');
                }
              }}
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {submit.isPending ? '送出中…' : '送出申訴'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-sm text-muted-foreground hover:underline"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── CSV Import Panel ────────────────────────────────────────────────────────

function CsvImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const importCsv = useImportCsv();
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = useCallback(
    (f: File) => {
      if (!f.name.endsWith('.csv') && !f.name.endsWith('.txt')) {
        onError('請上傳 .csv 檔案');
        return;
      }
      if (f.size > 5 * 1024 * 1024) {
        onError('檔案大小超過 5MB 限制');
        return;
      }
      setFile(f);
    },
    [onError],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer.files[0];
      if (f) handleFile(f);
    },
    [handleFile],
  );

  const handleImport = () => {
    if (!file) return;
    importCsv.mutate(file, {
      onSuccess: (r) => onSuccess(r),
      onError: (err) => onError(extractApiError(err, 'CSV 匯入失敗')),
    });
  };

  return (
    <div className="space-y-4">
      {/* Schema hint */}
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
        <p className="font-semibold">CSV 格式說明</p>
        <p className="mt-1">
          欄位：
          <code className="font-mono">
            sort_order, title, description, type, is_required, option_1…option_5, config_json
          </code>
        </p>
        <p className="mt-0.5">請使用 UTF-8 題目範本，勿上傳填答結果。</p>
      </div>

      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
          dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
        }`}
      >
        <input
          aria-label="上傳 CSV"
          ref={inputRef}
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
        {file ? (
          <div>
            <p className="text-sm font-medium">{file.name}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {(file.size / 1024).toFixed(1)} KB — 點擊更換檔案
            </p>
          </div>
        ) : (
          <div>
            <p className="text-lg">
              <InlineIcon icon={FileText} size={22} />
            </p>
            <p className="mt-2 text-sm text-muted-foreground">拖曳 CSV 檔案到這裡，或點擊選擇檔案</p>
            <p className="mt-1 text-xs text-muted-foreground">支援 .csv（上限 5MB）</p>
          </div>
        )}
      </div>

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={!file || importCsv.isPending || disabled}
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importCsv.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}

// ─── Excel Import Panel ──────────────────────────────────────────────────────

function ExcelImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const importXlsx = useImportXlsx();
  const downloadTemplate = useDownloadXlsxTemplate();
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = useCallback(
    (f: File) => {
      if (!f.name.endsWith('.xlsx') && !f.name.endsWith('.xls')) {
        onError('請上傳 .xlsx 或 .xls 檔案');
        return;
      }
      setFile(f);
    },
    [onError],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer.files[0];
      if (f) handleFile(f);
    },
    [handleFile],
  );

  const handleImport = () => {
    if (!file) return;
    importXlsx.mutate(file, {
      onSuccess: (r) => onSuccess(r),
      onError: (err) => onError(extractApiError(err, 'Excel 匯入失敗')),
    });
  };

  const handleDownloadTemplate = () => {
    downloadTemplate.mutate(undefined, {
      onSuccess: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'quanwen-template.xlsx';
        a.click();
        URL.revokeObjectURL(url);
      },
      onError: () => onError('範本下載失敗'),
    });
  };

  return (
    <div className="space-y-4">
      {/* Download template */}
      <button
        type="button"
        onClick={handleDownloadTemplate}
        disabled={downloadTemplate.isPending}
        className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm hover:bg-accent"
      >
        <InlineIcon icon={Download} /> 下載 Excel 範本
      </button>

      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
          dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
        }`}
      >
        <input
          aria-label="上傳 Excel"
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
        {file ? (
          <div>
            <p className="text-sm font-medium">{file.name}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {(file.size / 1024).toFixed(1)} KB — 點擊更換檔案
            </p>
          </div>
        ) : (
          <div>
            <p className="text-lg">
              <InlineIcon icon={FileType} size={22} />
            </p>
            <p className="mt-2 text-sm text-muted-foreground">拖曳 Excel 檔案到這裡，或點擊選擇檔案</p>
            <p className="mt-1 text-xs text-muted-foreground">支援 .xlsx、.xls</p>
          </div>
        )}
      </div>

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={!file || importXlsx.isPending || disabled}
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importXlsx.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}

// ─── JSON Import Panel ───────────────────────────────────────────────────────

function JsonImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const importJson = useImportJson();
  const fileVersion = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [jsonText, setJsonText] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const handleFile = useCallback(
    (f: File) => {
      const version = ++fileVersion.current;
      setJsonText('');
      setFile(null);
      if (f.size > 2_000_000) {
        onError('JSON 不可超過 2 MB。');
        return;
      }
      if (!f.name.toLowerCase().endsWith('.json')) {
        onError('請上傳 .json 檔案');
        return;
      }
      setFile(f);
      const reader = new FileReader();
      reader.onload = () => {
        if (fileVersion.current === version) setJsonText(reader.result as string);
      };
      reader.readAsText(f);
    },
    [onError],
  );

  const handleImport = () => {
    if (!jsonText.trim()) {
      onError('請貼上或上傳 JSON');
      return;
    }
    try {
      const parsed = readQuestionFile(jsonText);
      const transfer = Array.isArray(parsed.pages) ? parseSurveyMonkey(parsed) : null;
      importJson.mutate(transfer?.payload ?? parsed, {
        onSuccess: (r) => onSuccess({ ...r, warnings: [...(transfer?.warnings ?? []), ...r.warnings] }),
        onError: (err) => onError(extractApiError(err, 'JSON 匯入失敗')),
      });
    } catch (e) {
      onError(e instanceof SyntaxError ? 'JSON 格式錯誤，請檢查語法' : (e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm leading-6">
        支援券問範本及 SurveyMonkey API 的問卷設計檔（GET
        /surveys/&#123;id&#125;/details）。單選、複選、單行與長文會轉成站內題目，未支援項目會在預覽標示。請勿上傳回覆檔。
      </p>
      <div className="flex items-center gap-3">
        <input
          aria-label="上傳 JSON"
          ref={inputRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm hover:bg-accent"
        >
          <InlineIcon icon={FolderOpen} /> 選擇 JSON 檔案
        </button>
        {file && <span className="text-sm text-muted-foreground">{file.name}</span>}
      </div>

      {/* Text area */}
      <div>
        <label className="mb-1 block text-sm font-medium">或直接貼上 JSON</label>
        <textarea
          aria-label="問卷 JSON 內容"
          value={jsonText}
          onChange={(e) => {
            fileVersion.current++;
            setFile(null);
            setJsonText(e.target.value);
          }}
          placeholder='{"title": "我的問卷", "questions": [...]}'
          rows={10}
          className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={!jsonText.trim() || importJson.isPending || disabled}
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importJson.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}

// ─── Google Forms Import Panel ───────────────────────────────────────────────

function GoogleFormsImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const importGf = useImportGoogleForms();
  const bodyImport = useImportJson();
  const [url, setUrl] = useState('');
  const [googleJson, setGoogleJson] = useState('');
  const [mode, setMode] = useState<'url' | 'googleJson'>('url');

  const isValidGoogleFormsUrl = (u: string) =>
    /^https:\/\/forms\.gle\/.+/i.test(u) || /^https:\/\/docs\.google\.com\/forms\/.+/i.test(u);

  const handleImport = () => {
    if (mode === 'url') {
      if (!url.trim()) {
        onError('請輸入 Google Forms 連結');
        return;
      }
      if (!isValidGoogleFormsUrl(url.trim())) {
        onError('請輸入有效的 Google Forms 連結（forms.gle 或 docs.google.com/forms）');
        return;
      }
      importGf.mutate(
        { url: url.trim().split(/[?#]/)[0] },
        {
          onSuccess: (r) => onSuccess(r),
          onError: (err) => onError(extractApiError(err, 'Google Forms 匯入失敗')),
        },
      );
    } else {
      try {
        const { payload, warnings } = parseGoogleBody(readQuestionFile(googleJson));
        bodyImport.mutate(payload, {
          onSuccess: (r) => onSuccess({ ...r, warnings: [...warnings, ...r.warnings] }),
          onError: (e) => onError(extractApiError(e, '請檢查 Google 表單題型。')),
        });
      } catch (e) {
        onError(e instanceof SyntaxError ? '請貼上有效的問卷 JSON。' : (e as Error).message);
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Mode toggle */}
      <div className="flex gap-2">
        <button
          type="button"
          data-source-mode
          onClick={() => setMode('url')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            mode === 'url' ? 'bg-muted font-semibold' : 'text-muted-foreground hover:bg-muted/50'
          }`}
        >
          貼上連結
        </button>
        <button
          type="button"
          data-source-mode
          onClick={() => setMode('googleJson')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            mode === 'googleJson' ? 'bg-muted font-semibold' : 'text-muted-foreground hover:bg-muted/50'
          }`}
        >
          貼上問卷 JSON
        </button>
      </div>

      {mode === 'url' ? (
        <div>
          <label className="mb-1 block text-sm font-medium">Google Forms 連結</label>
          <input
            aria-label="Google 表單連結"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://forms.gle/... 或 https://docs.google.com/forms/d/e/..."
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            輸入 Google Forms
            的分享連結，系統會自動解析題目結構。部分進階題型（如日期選擇器、檔案上傳）可能無法匯入。
          </p>
        </div>
      ) : (
        <div>
          <label className="mb-1 block text-sm font-medium">Google Forms API 問卷 JSON</label>
          <textarea
            aria-label="Google 表單設計 JSON"
            value={googleJson}
            onChange={(e) => setGoogleJson(e.target.value)}
            placeholder="貼上由 forms.get 取得的表單定義（info、items）"
            rows={8}
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            如果連結匯入失敗（例如表單設定為限制存取），可以手動貼上問卷 JSON。
          </p>
        </div>
      )}

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={
          (mode === 'url' ? !url.trim() : !googleJson.trim()) ||
          importGf.isPending ||
          bodyImport.isPending ||
          disabled
        }
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importGf.isPending || bodyImport.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}

// ─── Google Sheets Import Panel ─────────────────────────────────────────────

function GoogleSheetsImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const importGs = useImportGoogleSheets();
  const [url, setUrl] = useState('');
  const [gid, setGid] = useState('');

  const isValidGoogleSheetsUrl = (u: string) => /^https:\/\/docs\.google\.com\/spreadsheets\/d\//i.test(u);

  const handleImport = () => {
    if (!url.trim()) {
      onError('請輸入 Google Sheets 連結');
      return;
    }
    if (!isValidGoogleSheetsUrl(url.trim())) {
      onError('請輸入有效的 Google Sheets 連結（docs.google.com/spreadsheets/d/...）');
      return;
    }
    importGs.mutate(
      { url: url.trim(), gid: gid.trim() || undefined },
      {
        onSuccess: (r) => onSuccess(r),
        onError: (err) => onError(extractApiError(err, 'Google Sheets 匯入失敗')),
      },
    );
  };

  return (
    <div className="space-y-4">
      {/* Info hint */}
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
        <p className="font-semibold">Google Sheets 匯入說明</p>
        <p className="mt-1">
          將 Google Sheets 設為「知道連結的人都能查看」或「檔案 → 發布到網路」， 系統會自動下載為 CSV
          並解析。試算表結構需與 QuanWen Excel 範本相同。
        </p>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium">Google Sheets 連結</label>
        <input
          aria-label="Google Sheets 連結"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://docs.google.com/spreadsheets/d/..."
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium">
          Sheet GID <span className="font-normal text-muted-foreground">（選填，預設第一個 sheet）</span>
        </label>
        <input
          aria-label="Sheet GID（選填，預設第一個 sheet）"
          type="text"
          value={gid}
          onChange={(e) => setGid(e.target.value)}
          placeholder="0"
          className="w-32 rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          可從 URL 的 <code className="font-mono">#gid=</code> 後方取得。
        </p>
      </div>

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={!url.trim() || importGs.isPending || disabled}
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importGs.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}

// ─── Import Result Card ──────────────────────────────────────────────────────

function ImportResultCard({ result, onEdit }: { result: ImportResult; onEdit: () => void }) {
  const gfResult = result as GoogleFormsImportResult;
  const hasSkipped = gfResult.skippedFromSource && gfResult.skippedFromSource.length > 0;

  return (
    <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-4 space-y-3">
      <div className="flex items-center gap-2">
        <span className="text-lg">
          <InlineIcon icon={CircleCheck} />
        </span>
        <p className="font-semibold text-green-900">匯入成功</p>
      </div>

      <div className="text-sm text-green-800 space-y-1">
        <p>
          尚未發布。已建立問卷草稿，共 <span className="font-semibold">{result.questionsCount}</span> 題。
        </p>
        {result.warnings.length > 0 && (
          <div className="mt-2 rounded-md bg-yellow-50 border border-yellow-200 px-3 py-2">
            <p className="font-medium text-yellow-800">
              <InlineIcon icon={TriangleAlert} size={15} /> 匯入警告
            </p>
            <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-yellow-700">
              {result.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        {hasSkipped && (
          <div className="mt-2 rounded-md bg-amber-50 border border-amber-200 px-3 py-2">
            <p className="font-medium text-amber-800">
              以下題型無法匯入（{gfResult.skippedFromSource.length} 題）：
            </p>
            <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-amber-700">
              {gfResult.skippedFromSource.map((s, i) => (
                <li key={i}>
                  [{s.type}] {s.title || '（無標題）'}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="flex gap-3 pt-1">
        <button
          type="button"
          onClick={onEdit}
          className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          編輯問卷
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-md border border-input bg-background px-4 py-2 text-sm hover:bg-accent"
        >
          再匯入一個
        </button>
      </div>
    </div>
  );
}

// ─── PDF Import Panel ────────────────────────────────────────────────────────

function PdfImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const importPdf = useImportPdf();
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = useCallback(
    (f: File) => {
      if (!f.name.toLowerCase().endsWith('.pdf')) {
        onError('請上傳 .pdf 檔案');
        return;
      }
      if (f.size > 10 * 1024 * 1024) {
        onError('檔案大小超過 10MB 限制');
        return;
      }
      setFile(f);
    },
    [onError],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer.files[0];
      if (f) handleFile(f);
    },
    [handleFile],
  );

  const handleImport = () => {
    if (!file) return;
    importPdf.mutate(file, {
      onSuccess: (r) => onSuccess(r),
      onError: (err) => onError(extractApiError(err, 'PDF 匯入失敗')),
    });
  };

  return (
    <div className="space-y-4">
      {/* Info hint */}
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
        <p className="font-semibold">PDF 匯入說明</p>
        <p className="mt-1">上傳包含問卷結構的 PDF 檔案，系統會自動辨識題號、題目與選項。</p>
        <p className="mt-0.5">
          支援阿拉伯數字/中文數字編號、A/B/C 選項、李克特量表等常見格式。 掃描圖片式 PDF
          無法解析（需含可選取文字）。
        </p>
      </div>

      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
          dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
        }`}
      >
        <input
          aria-label="上傳 PDF"
          ref={inputRef}
          type="file"
          accept=".pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
        {file ? (
          <div>
            <p className="text-sm font-medium">{file.name}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {(file.size / 1024).toFixed(1)} KB — 點擊更換檔案
            </p>
          </div>
        ) : (
          <div>
            <p className="text-lg">
              <InlineIcon icon={FileType} size={22} />
            </p>
            <p className="mt-2 text-sm text-muted-foreground">拖曳 PDF 檔案到這裡，或點擊選擇檔案</p>
            <p className="mt-1 text-xs text-muted-foreground">支援 .pdf（上限 10MB）</p>
          </div>
        )}
      </div>

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={!file || importPdf.isPending || disabled}
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importPdf.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}

// ─── SurveyCake Import Panel ─────────────────────────────────────────────────

function SurveyCakeImportPanel({
  onSuccess,
  onError,
  disabled,
}: {
  onSuccess: (r: ImportResult) => void;
  onError: (e: string) => void;
  disabled: boolean;
}) {
  const importSc = useImportSurveyCake();
  const [mode, setMode] = useState<'url' | 'json'>('url');
  const [url, setUrl] = useState('');
  const [jsonText, setJsonText] = useState('');

  const isValidSurveyCakeUrl = (u: string) =>
    /^https?:\/\/(www\.)?surveycake\.com\/s\//i.test(u) || /^https?:\/\/app\.surveycake\.com\//i.test(u);

  const handleImport = () => {
    if (mode === 'url') {
      if (!url.trim()) {
        onError('請輸入 SurveyCake 連結');
        return;
      }
      if (!isValidSurveyCakeUrl(url.trim())) {
        onError('請輸入有效的 SurveyCake 連結（surveycake.com/s/...）');
        return;
      }
      importSc.mutate(
        { url: url.trim().split(/[?#]/)[0] },
        {
          onSuccess: (r) => onSuccess(r),
          onError: (err) => onError(extractApiError(err, 'SurveyCake 匯入失敗')),
        },
      );
    } else {
      if (!jsonText.trim()) {
        onError('請貼上 SurveyCake JSON');
        return;
      }
      try {
        const parsed = readQuestionFile(jsonText);
        importSc.mutate(
          { json: parsed },
          {
            onSuccess: (r) => onSuccess(r),
            onError: (err) => onError(extractApiError(err, 'SurveyCake 匯入失敗')),
          },
        );
      } catch (e) {
        onError(e instanceof SyntaxError ? 'JSON 格式錯誤，請檢查語法' : (e as Error).message);
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Mode toggle */}
      <div className="flex gap-2">
        <button
          type="button"
          data-source-mode
          onClick={() => setMode('url')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            mode === 'url' ? 'bg-muted font-semibold' : 'text-muted-foreground hover:bg-muted/50'
          }`}
        >
          貼上連結
        </button>
        <button
          type="button"
          data-source-mode
          onClick={() => setMode('json')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            mode === 'json' ? 'bg-muted font-semibold' : 'text-muted-foreground hover:bg-muted/50'
          }`}
        >
          貼上 JSON
        </button>
      </div>

      {mode === 'url' ? (
        <div>
          <label className="mb-1 block text-sm font-medium">SurveyCake 連結</label>
          <input
            aria-label="SurveyCake 連結"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.surveycake.com/s/..."
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            輸入 SurveyCake 的分享連結，系統會嘗試解析題目結構。
            若無法解析，請改用「貼上題目」或提供有權使用的問卷結構 JSON。
          </p>
        </div>
      ) : (
        <div>
          <label className="mb-1 block text-sm font-medium">SurveyCake JSON</label>
          <textarea
            aria-label="SurveyCake 設計 JSON"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder="從 SurveyCake 匯出的 JSON，貼在這裡"
            rows={10}
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            請只貼問卷結構（questions 或 subjects），切勿貼上回答資料。
            支援常見的題型：單選、多選、問答、評分等。
          </p>
        </div>
      )}

      {/* Import button */}
      <button
        type="button"
        onClick={handleImport}
        disabled={(mode === 'url' ? !url.trim() : !jsonText.trim()) || importSc.isPending || disabled}
        className="rounded-lg bg-paper-ink px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {importSc.isPending ? '解析中…' : '預覽題目'}
      </button>
    </div>
  );
}
