import { exportTransfer, parseTerm, previewImport, termLabel as formatTermLabel, type ImportPreview, type ScheduleEntry, type StoredData } from '@campusward/engine';
import { ClipboardCopy, Download, FileUp, History, Image, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CopyListPreview, type CopyPlan } from './CopyListPreview.tsx';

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
  /** 預覽預設的方案（主方案）。 */
  mainPlanId?: string;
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

const action = 'btn btn-sm min-h-11 gap-1.5';

export function DataPanel({ entries, data, term, termLabel, fetchedAt, onReplace, onClear, onWallpaper, canRestoreImport, onRestoreImport, planName, plans, mainPlanId, className, limits, minimumSource, copyRequest = 0, onBackToTimetable, onCopyPreview, visible = true, now = () => new Date() }: DataPanelProps) {
  const parsedTerm = parseTerm(term);
  const displayTerm = termLabel ?? (parsedTerm ? formatTermLabel(parsedTerm) : term);
  const updatedDate = fetchedAt ? fetchedAt.slice(0, 10) : '';
  const copyPlans: readonly CopyPlan[] = plans?.length ? plans : [{ id: 'active', name: planName, entries }];
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Extract<ImportPreview, { valid: true }> | null>(null);
  const [importError, setImportError] = useState('');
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
  const copyCodes = async (codes: string[], copiedPlan: string) => {
    closeCopy();
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setMessage(`${displayTerm ? `${displayTerm} ` : ''}已複製 ${codes.length} 個課號（${copiedPlan}），依課表順序排列，請確認學校選課系統學期一致後再批量登記。`);
    } catch {
      setMessage(`無法自動複製，請手動複製：${codes.join(' ')}`);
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
    const result = previewImport(await file.text(), data, { legacyTerm: term });
    if (result.valid) setPreview(result);
    else setImportError(result.error.message);
  };

  return (
    <section aria-labelledby="data-heading" className="space-y-3">
      <h2 id="data-heading" className="sr-only">匯出與資料</h2>
      {displayTerm && (
        <p className="rounded-2xl border border-base-300/80 bg-base-200/55 px-3.5 py-2.5 text-xs leading-relaxed text-base-content/80">
          目前課程資料：<strong className="tabular text-base-content">{displayTerm} 學期</strong>
          {updatedDate && <>（更新日期 <span className="tabular">{updatedDate}</span>）</>}
          。登記課號前請確認與學校選課系統學期一致。
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button ref={copyButton} type="button" className={action} aria-expanded={copyOpen} onClick={openCopy}>
          <ClipboardCopy className="size-4" aria-hidden="true" />複製課號清單
        </button>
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

      {copyOpen && (
        <CopyListPreview
        plans={copyPlans}
        defaultPlanId={mainPlanId ?? copyPlans[0]!.id}
        {...(displayTerm ? { termLabel: displayTerm } : {})}
        {...(className ? { className } : {})}
        limits={limits}
        {...(minimumSource ? { minimumSource } : {})}
        onCopy={(codes, copiedPlan) => { void copyCodes(codes, copiedPlan); }}
        onBack={() => { setCopyOpen(false); onBackToTimetable(); }}
        onClose={closeCopy}
        />
      )}

      <p role="status" aria-label="資料操作結果" aria-live="polite" className="text-sm empty:hidden">{message}</p>
      {importError && <p role="alert" className="text-sm text-coral-ink">{importError}</p>}

      {preview && (
        <section aria-label="匯入預覽" className="space-y-2 rounded-2xl border border-base-300/80 bg-base-200/55 p-3.5 text-sm">
          <div className="rounded-2xl border border-base-300/80 bg-base-100 p-3 shadow-2xs">
            <p className="font-medium text-base-content">
              檔案含 {preview.summary.terms.length} 個學期、{preview.summary.scheduled} 門排入的課、{preview.summary.manualCourses} 門手動課程
              {preview.summary.skippedCourses > 0 && `；${preview.summary.skippedCourses} 門舊資料無法對應，會略過`}。
            </p>
            <p className="mt-1 text-xs leading-relaxed text-base-content/75">會取代這台裝置上的課表與設定。匯入前會保留目前的資料，之後可以按「還原匯入前的資料」回到現在的狀態。</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm min-h-11 rounded-2xl px-3.5" onClick={() => { onReplace(preview.data); setPreview(null); setMessage('已匯入，原本的資料已備份。'); }}>確認匯入</button>
            <button type="button" className="btn btn-ghost btn-sm min-h-11 rounded-2xl" onClick={() => setPreview(null)}>取消</button>
          </div>
        </section>
      )}

      {confirmClear && (
        <div role="group" aria-label="確認清除" className="space-y-2 rounded-2xl border border-coral-ink/45 bg-base-100 p-3.5 text-sm shadow-xs">
          <p className="leading-relaxed text-base-content">會刪除這台裝置上的所有課表、備案、設定、保留的備份與 Gemini 金鑰，無法復原。建議先匯出資料。</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-danger btn-sm min-h-11 rounded-2xl" onClick={() => { onClear(); setConfirmClear(false); setMessage('已清除本機資料。'); }}>確認清除</button>
            <button type="button" className="btn btn-ghost btn-sm min-h-11 rounded-2xl" onClick={() => setConfirmClear(false)}>取消</button>
          </div>
        </div>
      )}
    </section>
  );
}
