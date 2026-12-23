import { ArrowLeft, ArrowRight, CalendarCheck, ClipboardCopy, FileUser, Heart, Layers, Lock, MousePointerClick, Search, SlidersHorizontal, TriangleAlert, Undo2 } from 'lucide-react';
import { NCCU_PERIODS, formatClock } from '@campusward/engine';
import { useEffect, useRef, useState } from 'react';
import { OrbMark } from './OrbMark.tsx';

export interface GuideSlide {
  title: string;
  /** 桌機的說法（左邊模擬課表、右邊搜課與右側圖示列）。 */
  body: string;
  /** 手機的說法（底部「搜課／課表／更多」）；沒寫就和桌機相同。 */
  phone?: string;
  picture: 'search' | 'details' | 'add' | 'block' | 'conflict' | 'backup' | 'conditions' | 'record' | 'orb' | 'register';
}

/** 使用導覽（對應志願表＋選課季新版介面）。內容只寫畫面上真的有的功能；手機與桌機各自講得到的位置，每頁一兩句。 */
export const GUIDE_SLIDES: GuideSlide[] = [
  {
    title: '搜課與多條件搜尋',
    body: '在右邊「找課」輸入課名、教師或課號，也能直接點快捷條件篩「課綱沒寫到考試」、核心通識或領域；點志願表空格就直接找那個時段的課。',
    phone: '在底部「找課」輸入課名、教師或課號，也能直接點快捷條件篩「課綱沒寫到考試」、核心通識或領域；在「志願表」空檔點「找課」也能直接補洞。',
    picture: 'search',
  },
  { title: '課程詳情與官方資料', body: '點課名或「詳情」打開課程卡：同課各班比較、官方備註、剩餘名額與 Dcard 心得連結。老師上傳課綱後，還看得到評分和課綱原文。', picture: 'details' },
  {
    title: '加入課表、收藏候選',
    body: '按「加入」放進左邊的志願表（同時段多放幾門自動當備案）；按愛心收藏到候選，從右上角「更多」可以比較後再加入。',
    phone: '按「加入」放進底部「志願表」（同時段多放幾門自動當備案）；按愛心收藏到候選，從頂列「更多」可以比較後再加入。',
    picture: 'add',
  },
  {
    title: '在課表上調整一門課',
    body: '點志願表上的格子：查看同時段第一志願與備案，可把備案「設為第一」、移出、補挑備案，或點課名打開完整課程卡。',
    phone: '在「志願表」點一門課：查看同時段第一志願與備案，可把備案「設為第一」、移出或補挑備案；「行程」空檔有「找課」直接補洞。',
    picture: 'block',
  },
  { title: '衝堂與選課規則', body: '同階段同時段疊放備案不會報錯，只有跟不用登記（灌檔／分派）的課重疊才標珊瑚紅。上方學分寫明「如果每門都有位子」，只算各格第一志願。', picture: 'conflict' },
  { title: '備案、比較與復原', body: '在「現在該做」可開「整份志願順序」拖曳或一鍵分層重排；「更多 → 另一份志願表」可另存比較。改錯了在小山泡泡或下方按「復原」。', picture: 'backup' },
  {
    title: '條件：身分、資格、偏好',
    body: '志願表上方點系級（例：資管一乙）可排入本班必修並帶入學分上下限；「更多 → 我的條件」可設空堂日、不要早八與實習天數。身分只有你能改。',
    phone: '在「志願表」上方點系級可排入本班必修並帶入學分上下限；「更多 → 我的條件」可設空堂日、不要早八與實習天數。身分只有你能改。',
    picture: 'conditions',
  },
  {
    title: '全人系統資料',
    body: '在「更多 → 畢業還缺什麼」或「我的條件」匯入全人系統檔案：自動標出已修過、可能重複修習與畢業還缺的課。只存這台瀏覽器、不含分數，不送 AI。',
    phone: '在「更多 → 畢業還缺什麼」或「我的條件」匯入全人系統檔案：自動標出已修過、可能重複修習與畢業還缺的課。只存這台瀏覽器、不含分數，不送 AI。',
    picture: 'record',
  },
  {
    title: '小山',
    body: '志願表上方和右邊「問小山」是 AI 小助手：直接說想要怎樣的學期，它先在志願表畫虛線預覽、檢查規則再讓你套用或復原；沒金鑰也能試用與問課綱。',
    phone: '底部中間的「小山」是 AI 小助手：直接說想要怎樣的學期，它先在志願表畫虛線預覽、檢查規則再讓你套用或復原；沒金鑰也能試用與問課綱。',
    picture: 'orb',
  },
  {
    title: '匯出、登記與隱私',
    body: '上方時程列切到一階／二階，在「現在該做」一鍵複製課號，貼進學校的「批量登記」（預設正在看的方案，不用登記的課會略過）；「更多 → 匯出與資料」可備份。',
    phone: '上方時程列切到一階／二階，在「該做」一鍵複製代碼或傳到電腦（預設正在看的方案，不用登記的課會略過）；「更多 → 匯出與資料」可備份。',
    picture: 'register',
  },
];

/**
 * 第一次進站的短版：只講排完志願表要做的三件事，其餘功能留在頂列「更多 → 使用導覽」。
 */
export const START_SLIDES: GuideSlide[] = [
  { title: '先填系級', body: '在「現在該做」或志願表上方填系級（例：資管一乙），本班必修可一鍵排進志願表。', picture: 'conditions' },
  {
    title: '排好志願與備案',
    body: '在右邊「找課」或直接跟志願表上方的小山說需求；同時段可疊放備案，改錯按「復原」。',
    phone: '在底部「找課」或「小山」挑課；同時段可疊放備案，改錯按「復原」。',
    picture: 'search',
  },
  { title: '照時程去登記', body: '在「現在該做」看各階段並複製代碼到學校系統。Campusward 非政大官方服務，以學校為準。', picture: 'register' },
];

/** 手機版面（<768px，底部分頁）用手機的說法。 */
const isPhone = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767px)').matches;

const LEGEND: { swatch: string; label: string; note: string }[] = [
  { swatch: 'course-mist', label: '必修課', note: '霧藍方塊；搜課列表左側霧藍色條' },
  { swatch: 'course-apricot', label: '其他課', note: '米杏方塊；選修、群修、通識等' },
  { swatch: 'course-conflict', label: '衝堂', note: '珊瑚紅；提醒會寫出是哪兩門' },
  { swatch: 'chip', label: '課程屬性', note: '薄荷標籤：通識類別、英語授課、可非同步、收費、已修過' },
  { swatch: 'new', label: '新', note: '剛加入課表的課' },
  { swatch: 'lock', label: '鎖定', note: '鎖頭：AI 與移出都不會動它' },
  { swatch: 'status', label: '已灌檔／已選上', note: '你在學校系統的進度，會自動鎖定' },
  { swatch: 'heart', label: '收藏到候選', note: '愛心：先放進候選清單' },
  { swatch: 'auto', label: '自動備案', note: '大改動前自動另存的方案' },
  { swatch: 'passed', label: '已修過', note: '依你匯入的全人系統資料' },
];

function Picture({ kind }: { kind: GuideSlide['picture'] }) {
  const icon = {
    search: <Search className="size-10" aria-hidden="true" />,
    details: <MousePointerClick className="size-10" aria-hidden="true" />,
    add: <Heart className="size-10" aria-hidden="true" />,
    block: <Lock className="size-10" aria-hidden="true" />,
    conditions: <SlidersHorizontal className="size-10" aria-hidden="true" />,
    record: <FileUser className="size-10" aria-hidden="true" />,
    conflict: <TriangleAlert className="size-10" aria-hidden="true" />,
    backup: <Layers className="size-10" aria-hidden="true" />,
    orb: <OrbMark size={56} />,
    register: <ClipboardCopy className="size-10" aria-hidden="true" />,
  }[kind];
  // 迷你課表：霧藍與米杏方塊示意，衝堂那頁有一格珊瑚紅；純裝飾。
  return (
    <div aria-hidden="true" className="relative flex h-44 items-center justify-center gap-6 overflow-hidden rounded-2xl bg-gradient-to-br from-mint-wash via-base-100 to-primary/25 sm:h-56">
      <div className="raised flex size-24 items-center justify-center rounded-3xl text-mist-ink">{icon}</div>
      <div className="well hidden grid-cols-3 gap-1.5 rounded-xl p-2 sm:grid">
        {[0, 1, 2, 3, 4, 5].map((cell) => (
          <span
            key={cell}
            className={`h-9 w-10 rounded-md ${
              kind === 'conflict' && cell === 4 ? 'course-conflict' : cell % 3 === 0 ? 'course-mist' : cell % 3 === 1 ? 'course-apricot' : 'bg-base-200'
            }`}
          />
        ))}
      </div>
      {kind === 'backup' && <Undo2 className="absolute right-6 bottom-5 size-6 text-mist-ink" />}
      {kind === 'register' && <CalendarCheck className="absolute right-6 bottom-5 size-6 text-mist-ink" />}
    </div>
  );
}

export function Guide({ open, onClose, first = false, phone: phoneProp }: { open: boolean; onClose: () => void; /** 第一次進站自動打開：只出三頁的短版。 */ first?: boolean; /** 測試用；沒給就依螢幕寬度判斷。 */ phone?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<'steps' | 'legend'>('steps');
  const slides = first ? START_SLIDES : GUIDE_SLIDES;
  const slide = slides[index] ?? slides[0]!;
  const [phoneNow, setPhoneNow] = useState(isPhone);
  const phone = phoneProp ?? phoneNow;
  const last = index >= slides.length - 1;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setIndex(0);
      setTab('steps');
      setPhoneNow(isPhone());
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  return (
    <dialog ref={ref} className="modal" aria-labelledby="guide-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      {open && (
        <div className="modal-box relief max-w-2xl p-5 sm:p-6">
          <div role="tablist" aria-label="導覽內容" className="well flex gap-1 rounded-full p-1">
            {([['steps', '教學'], ['legend', '圖例']] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`guide-tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`guide-panel-${id}`}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                  const next = id === 'steps' ? 'legend' : 'steps';
                  setTab(next);
                  document.getElementById(`guide-tab-${next}`)?.focus();
                }}
                className={`min-h-11 flex-1 rounded-full text-sm font-bold ${tab === id ? 'tab-selected text-mist-ink' : 'text-base-content/75'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'legend' ? (
            <div role="tabpanel" id="guide-panel-legend" aria-labelledby="guide-tab-legend" className="mt-4">
              <h2 id="guide-title" className="text-xl font-bold">畫面上的顏色與標示</h2>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {LEGEND.map(({ swatch, label, note }) => (
                  <li key={label} className="flex items-start gap-3">
                    <span aria-hidden="true" className="mt-0.5 flex h-8 w-14 shrink-0 items-center justify-center">
                      {swatch.startsWith('course-') ? <span className={`block h-8 w-10 rounded-md ${swatch}`} />
                        : swatch === 'chip' ? <span className="chip">通識</span>
                          : swatch === 'new' ? <span className="rounded-full bg-primary/30 px-1.5 text-xs font-bold text-mist-ink">新</span>
                            : swatch === 'lock' ? <Lock className="size-5 text-mist-ink" />
                              : swatch === 'heart' ? <Heart className="size-5 fill-coral-ink text-coral-ink" />
                                : swatch === 'auto' ? <span className="rounded-full bg-secondary px-2 text-xs text-secondary-content">自動</span>
                                  : swatch === 'passed' ? <span className="chip">已修過</span>
                                    : <span className="whitespace-nowrap rounded-full bg-secondary px-1.5 text-xs font-bold text-secondary-content">已灌檔</span>}
                    </span>
                    <span className="text-sm"><span className="font-bold">{label}</span><span className="block text-xs text-base-content/75">{note}</span></span>
                  </li>
                ))}
              </ul>
              {/* 政大節次對照：和課表、搜課結果用同一份節次資料（引擎 NCCU_PERIODS）。 */}
              <table className="mt-4 w-full text-sm">
                <caption className="mb-2 text-left font-bold">政大節次與時間</caption>
                <thead className="sr-only">
                  <tr><th scope="col">節次</th><th scope="col">時間</th></tr>
                </thead>
                <tbody className="well grid grid-cols-2 gap-x-4 rounded-2xl px-3 py-2 sm:grid-cols-4">
                  {NCCU_PERIODS.map((period) => (
                    <tr key={period.code} className="flex items-baseline gap-2 py-0.5">
                      <th scope="row" className="w-4 text-left font-bold">{period.code}</th>
                      <td className="tabular text-base-content/85">{formatClock(period.start)}–{formatClock(period.end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-4 flex justify-end">
                <button type="button" className="btn btn-primary min-h-11" onClick={onClose}>開始使用</button>
              </div>
            </div>
          ) : (
          <div role="tabpanel" id="guide-panel-steps" aria-labelledby="guide-tab-steps">
          <p className="mt-4 text-sm font-bold text-mist-ink">使用導覽 {index + 1} / {slides.length}</p>
          <div className="mt-3">
            <Picture kind={slide.picture} />
          </div>
          <h2 id="guide-title" className="mt-5 text-xl font-bold">{slide.title}</h2>
          <p className="mt-2 leading-relaxed text-base-content/85">{phone ? slide.phone ?? slide.body : slide.body}</p>
          {first && last && <p className="mt-2 text-sm text-base-content/75">其他功能在右上角「更多」。</p>}
          <div className="mt-4 flex flex-wrap justify-center gap-1" role="group" aria-label="導覽頁面">
            {slides.map((item, dot) => (
              <button
                key={item.title}
                type="button"
                aria-label={`第 ${dot + 1} 頁：${item.title}`}
                aria-current={dot === index ? 'step' : undefined}
                onClick={() => setIndex(dot)}
                className="flex size-11 shrink-0 items-center justify-center rounded-full"
              >
                <span className={`block h-2 rounded-full transition-all duration-200 ${dot === index ? 'w-5 bg-primary' : 'w-2 bg-base-300'}`} />
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>略過教學</button>
            <span className="flex-1" />
            {index > 0 && (
              <button type="button" className="btn min-h-11 gap-1" onClick={() => setIndex(index - 1)}>
                <ArrowLeft className="size-4" aria-hidden="true" />上一步
              </button>
            )}
            {last ? (
              <button type="button" className="btn btn-primary min-h-11" onClick={onClose}>開始使用</button>
            ) : (
              <button type="button" className="btn btn-primary min-h-11 gap-1" onClick={() => setIndex(index + 1)}>
                下一步<ArrowRight className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          </div>
          )}
        </div>
      )}
    </dialog>
  );
}
