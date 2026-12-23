import { exportTransfer, formatBatchCodes, formatTerm, parseTerm, plannedTerms, previewImport, termLabel as formatTermLabel, type Course, type ImportPreview, type ScheduleEntry, type StoredData } from '@campusward/engine';
import { ClipboardCopy, Download, FileUp, History, Image, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ADD_DROP_WARNING, BATCH_WARNING, CopyListPreview, batchListOf, type CopyPlan, type CopyRegistration } from './CopyListPreview.tsx';

export interface DataPanelProps {
  entries: readonly ScheduleEntry[];
  data: StoredData;
  /** 目前學期；舊站資料一律歸到這個學期。 */
  term: string;
  /** 學期顯示名稱；沒傳時依 term 推算。 */
  termLabel?: string;
  /** 課程資料快照更新時間（ISO 字串）。 */
  fetchedAt?: string;
  onReplace: (data: StoredData) => void;
  onClear: () => void;
  onWallpaper: () => void;
  canRestoreImport: boolean;
  onRestoreImport: () => void;
  /** 目前方案的名稱（沒給 plans 時，複製預覽只有這一份）。 */
  planName: string;
  /** 可以複製的方案（自己的方案，不含自動備案）；預覽最上面可以切換。 */
  plans?: readonly CopyPlan[];
  /** 主方案：預覽複製的不是它時多說一行。 */
  mainPlanId?: string;
  /** 正在看的方案：預覽預設複製它（另存備案後畫面會切到備案，之後的修改都在備案裡）。 */
  activePlanId?: string;
  /** 學生的系級：本班必修灌檔的課預設不勾。 */
  className?: string;
  /** 依身分的學分上下限；沒設定年級時是 null。 */
  limits: { minimum: number; maximum: number } | null;
  /** 預覽裡按「回課表處理」。 */
  onBackToTimetable: () => void;
  /** 這一頁是否正顯示（工具面板只隱藏不卸載）。 */
  visible?: boolean;
  /** 複製課號預覽開關：讓小山的提醒泡泡先讓開。 */
  onCopyPreview?: (open: boolean) => void;
  /** 學分下限的出處，交給複製預覽。 */
  minimumSource?: string;
  /** 課表下方的「複製課號」按一次加一：數字變了就打開預覽。 */
  copyRequest?: number;
  /** 選課季階段、身分與規則：複製時只勾這個階段能登記的課，照志願順序排。 */
  registration?: CopyRegistration;
  /** 正在看舊學期（顯示名稱）：不給複製課號，免得拿去登記下學期。 */
  readOnlyTerm?: string;
  onBackToLatest?: () => void;
  /** 各學期的官方課程：用來判斷舊站存檔是哪個學期的。 */
  termCourses?: Readonly<Record<string, readonly Course[]>>;
  /** 可以選的學期代碼；看不出舊存檔是哪個學期時給學生選。沒給就用這學期、上學期和排過課的學期。 */
  terms?: readonly string[];
  now?: () => Date;
}

export { registrationCodes } from './CopyListPreview.tsx';

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const labelOf = (term: string) => {
  const parsed = parseTerm(term);
  return parsed ? formatTermLabel(parsed) : term;
};

/** 前一個學期的代碼：第 2 學期的前面是同學年第 1 學期，第 1 學期的前面是上學年第 2 學期。 */
const previousTerm = (term: string): string[] => {
  const parsed = parseTerm(term);
  if (!parsed) return [];
  return [formatTerm(parsed.semester === 2 ? { ...parsed, semester: 1 } : { ...parsed, year: parsed.year - 1, semester: 2 })];
};

const action = 'btn btn-sm min-h-11 gap-1.5';

export function DataPanel({ entries, data, term, termLabel, fetchedAt, onReplace, onClear, onWallpaper, canRestoreImport, onRestoreImport, planName, plans, mainPlanId, activePlanId, className, limits, minimumSource, copyRequest = 0, registration, readOnlyTerm, onBackToLatest, termCourses, terms, onBackToTimetable, onCopyPreview, visible = true, now = () => new Date() }: DataPanelProps) {
  const parsedTerm = parseTerm(term);
  const displayTerm = termLabel ?? (parsedTerm ? formatTermLabel(parsedTerm) : term);
  const updatedDate = fetchedAt ? fetchedAt.slice(0, 10) : '';
  const copyPlans: readonly CopyPlan[] = plans?.length ? plans : [{ id: 'active', name: planName, entries }];
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Extract<ImportPreview, { valid: true }> | null>(null);
  const [importError, setImportError] = useState('');
  const importText = useRef('');
  const [confirmClear, setConfirmClear] = useState(false);

  const [copyOpen, setCopyOpenState] = useState(false);
  const setCopyOpen = (open: boolean) => {
    setCopyOpenState(open);
    onCopyPreview?.(open);
  };
  const copyButton = useRef<HTMLButtonElement>(null);
  // 離開這一頁就收起預覽：勾選只在打開時決定，回來時方案或課表可能已經變了，會漏複製新加的課。
  useEffect(() => {
    if (!visible && copyOpen) setCopyOpen(false);
    // setCopyOpen 每次渲染都是新函式；只看 visible。
  }, [visible]);
  const closeCopy = () => {
    setCopyOpen(false);
    setTimeout(() => copyButton.current?.focus(), 0);
  };
  const openCopy = () => {
    if (readOnlyTerm) return;
    if (registration?.closed) {
      setMessage('這學期的加退選已經結束，不能再登記了。');
      return;
    }
    if (copyOpen) {
      setCopyOpen(false);
      return;
    }
    if (!copyPlans.some((plan) => plan.entries.some(({ course }) => course.code))) {
      setMessage('課表上沒有要登記的課。');
      return;
    }
    setCopyOpen(true);
  };
  // 課表下方的「複製課號」：數字變了就打開預覽（已經開著就維持）。
  const seenRequest = useRef(copyRequest);
  useEffect(() => {
    if (copyRequest === seenRequest.current) return;
    seenRequest.current = copyRequest;
    if (!copyOpen) openCopy();
    // openCopy 每次渲染都是新函式；只看 copyRequest。
  }, [copyRequest]);
  const copyCodes = async (chosen: ScheduleEntry[], copiedPlan: string) => {
    closeCopy();
    const codes = formatBatchCodes(batchListOf(chosen));
    try {
      await navigator.clipboard.writeText(codes);
      setMessage(`${displayTerm ? `${displayTerm} ` : ''}已複製 ${chosen.length} 個課號（${copiedPlan}）。${registration?.phase === 'res' || registration?.phase === 'add' ? ADD_DROP_WARNING : BATCH_WARNING}`);
    } catch {
      setMessage(`沒複製成功，請自己選取這串：${codes}`);
    }
  };

  const exportData = () => {
    const stamp = now().toISOString();
    download(`campusward-${stamp.slice(0, 10)}.json`, exportTransfer(data, stamp));
    setMessage('已匯出資料檔（不含任何金鑰）。');
  };

  const readImport = async (file: File | undefined) => {
    setPreview(null);
    setImportError('');
    if (!file) return;
    importText.current = await file.text();
    showImport(previewImport(importText.current, data, { legacyTerm: term, ...(termCourses ? { termCourses } : {}) }));
  };
  const showImport = (result: ImportPreview) => {
    if (result.valid) setPreview(result);
    else setImportError(result.error.message);
  };
  // 舊站存檔看不出學期時讓學生選；匯入是整份取代，檔案裡沒有的學期會不見，要先講。
  const legacyTerm = preview?.summary.legacyTerm;
  const termChoices = [...new Set([...(terms ?? [term, ...previousTerm(term), ...Object.keys(termCourses ?? {}), ...plannedTerms(data)]), ...(legacyTerm ? [legacyTerm.term] : [])])]
    .sort((first, second) => second.localeCompare(first));
  const imported = new Set(preview ? plannedTerms(preview.data) : []);
  const lostTerms = preview ? plannedTerms(data).filter((planned) => !imported.has(planned)) : [];

  return (
    <section aria-labelledby="data-heading">
      <h2 id="data-heading" className="sr-only">匯出與資料</h2>
      {readOnlyTerm && (
        <div className="well mt-2 flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2 text-sm">
          <p className="min-w-0 flex-1 basis-48 font-bold">這是 {readOnlyTerm} 的課表，不能拿來登記下學期。</p>
          {onBackToLatest && <button type="button" className="btn btn-sm min-h-11" onClick={onBackToLatest}>回到最新學期</button>}
        </div>
      )}
      {displayTerm && !readOnlyTerm && (
        <p className="well mt-2 rounded-2xl px-3 py-2 text-xs text-base-content/80">
          目前課程資料：<strong className="tabular text-base-content">{displayTerm} 學期</strong>
          {updatedDate && <>（更新日期 <span className="tabular">{updatedDate}</span>）</>}
          。登記課號前請確認與學校選課系統學期一致。
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {!readOnlyTerm && (
          <button ref={copyButton} type="button" className={action} aria-expanded={copyOpen} onClick={openCopy}>
            <ClipboardCopy className="size-4" aria-hidden="true" />複製課號清單
          </button>
        )}
        <button type="button" className={action} onClick={onWallpaper}>
          <Image className="size-4" aria-hidden="true" />手機桌布
        </button>
        <button type="button" className={action} onClick={exportData}>
          <Download className="size-4" aria-hidden="true" />匯出資料
        </button>
        <label className={`${action} cursor-pointer`}>
          <FileUp className="size-4" aria-hidden="true" />
          <span>匯入資料</span>
          <input type="file" accept="application/json,.json" className="sr-only" aria-label="匯入資料" onChange={(event) => { void readImport(event.target.files?.[0]); event.target.value = ''; }} />
        </label>
        {canRestoreImport && (
          <button type="button" className={action} onClick={() => { onRestoreImport(); setMessage('已還原到匯入前的資料。'); }}>
            <History className="size-4" aria-hidden="true" />還原匯入前的資料
          </button>
        )}
        <button type="button" className={`${action} text-coral-ink`} onClick={() => setConfirmClear(true)}>
          <Trash2 className="size-4" aria-hidden="true" />清除本機資料
        </button>
        <a href="/privacy" className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-mist-ink underline underline-offset-4">
          <ShieldCheck className="size-4" aria-hidden="true" />隱私說明
        </a>
      </div>

      {copyOpen && !readOnlyTerm && (
        <CopyListPreview
        plans={copyPlans}
        defaultPlanId={activePlanId ?? mainPlanId ?? copyPlans[0]!.id}
        {...(mainPlanId && copyPlans.some(({ id }) => id === mainPlanId) ? { mainPlanId } : {})}
        {...(displayTerm ? { termLabel: displayTerm } : {})}
        {...(className ? { className } : {})}
        limits={limits}
        {...(minimumSource ? { minimumSource } : {})}
        {...(registration ? { registration } : {})}
        onCopy={(chosen, copiedPlan) => { void copyCodes(chosen, copiedPlan); }}
        onBack={() => { setCopyOpen(false); onBackToTimetable(); }}
        onClose={closeCopy}
        />
      )}

      <p className="mt-2 text-xs text-base-content/75">
        匯出檔會保留志願順序與結果標記（v2 格式），舊版網站無法直接匯入 v2 檔案；匯入支援舊版（v1）與新版（v2）備份。
      </p>
      <p role="status" aria-label="資料操作結果" aria-live="polite" className="mt-2 text-sm empty:hidden">{message}</p>
      {importError && <p role="alert" className="mt-2 text-sm text-coral-ink">{importError}</p>}

      {preview && (
        <section aria-label="匯入預覽" className="well mt-3 rounded-2xl p-3 text-sm">
          <p>
            檔案含 {preview.summary.terms.length} 個學期、{preview.summary.scheduled} 門排入的課、{preview.summary.manualCourses} 門手動課程
            {preview.summary.skippedCourses > 0 && `；${preview.summary.skippedCourses} 門舊資料無法對應，會略過`}。
          </p>
          {legacyTerm?.source === 'assumed' && (
            <label className="mt-1 flex flex-wrap items-center gap-2">
              <span>看不出是哪個學期，先放在</span>
              <select
                aria-label="這份存檔是哪個學期的"
                className="select min-h-11 w-auto"
                value={legacyTerm.term}
                onChange={(event) => showImport(previewImport(importText.current, data, { legacyTerm: event.target.value }))}
              >
                {termChoices.map((choice) => <option key={choice} value={choice}>{labelOf(choice)}</option>)}
              </select>
              <span>不對就改。</span>
            </label>
          )}
          {lostTerms.length > 0 && (
            <p className="mt-1 font-bold text-coral-ink">匯入後，{lostTerms.map(labelOf).join('、')} 的課表會不見（可以還原）。</p>
          )}
          <p className="mt-1">會取代這台裝置上的課表與設定。匯入前會保留目前的資料，之後可以按「還原匯入前的資料」回到現在的狀態。</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn btn-primary btn-sm min-h-11" onClick={() => { onReplace(preview.data); setPreview(null); setMessage('已匯入，原本的資料已備份。'); }}>確認匯入</button>
            <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={() => setPreview(null)}>取消</button>
          </div>
        </section>
      )}

      {confirmClear && (
        <div role="group" aria-label="確認清除" className="course-conflict mt-3 rounded-2xl p-3 text-sm">
          <p>會刪除這台裝置上的所有課表、備案、設定、保留的備份與 Gemini 金鑰，無法復原。建議先匯出資料。</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn btn-danger btn-sm min-h-11" onClick={() => { onClear(); setConfirmClear(false); setMessage('已清除本機資料。'); }}>確認清除</button>
            <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={() => setConfirmClear(false)}>取消</button>
          </div>
        </div>
      )}
    </section>
  );
}
