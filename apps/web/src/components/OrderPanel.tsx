import {
  buildSlotGroups,
  candidateScheduleSummary,
  entryAutoEnrollInfo,
  registrationStage,
  safeExternalUrl,
  selfRegistrationBlock,
  type EnrollmentRules,
  type IdentityProfile,
  type ScheduleEntry,
} from '@campusward/engine';
import { ChevronDown, ChevronLeft, ChevronUp, GripVertical } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DAY_LABELS, formatCredits } from './labels.ts';

/** 教務處「本校選課」整合頁：分發規則寫在裡面的選課須知。 */
const OFFICIAL_QA_URL = safeExternalUrl('https://aca.nccu.edu.tw/zh/服務項目/選課/本校選課-整合', ['aca.nccu.edu.tw']);

export interface OrderPanelProps {
  entries: readonly ScheduleEntry[];
  profile: IdentityProfile;
  rules: EnrollmentRules;
  termLabel: string;
  onBack: () => void;
  onMove: (key: string, toWishlistIndex: number) => void;
  onRelayer: () => void;
  onOpenCourse: (key: string) => void;
}

const isEnglish = (entry: ScheduleEntry) => {
  const lang = entry.course.official?.language ?? '';
  return lang === '英文' || lang.startsWith('英');
};

export function OrderPanel({ entries, profile, rules, termLabel, onBack, onMove, onRelayer, onOpenCourse }: OrderPanelProps) {
  const analysis = useMemo(
    () => buildSlotGroups(entries, rules, { profile, termLabel }),
    [entries, profile, rules, termLabel],
  );
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const list = analysis.wishlistEntries;
  const confirmFirst = analysis.fixedEntries.filter((entry) => entryAutoEnrollInfo(entry, profile).conditional);
  const fixed = analysis.fixedEntries.filter((entry) => !confirmFirst.includes(entry));

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-2.5">
        <button
          type="button"
          className="-mt-2 inline-flex min-h-11 items-center gap-0.5 text-sm font-bold text-mist-ink"
          onClick={onBack}
        >
          <ChevronLeft className="size-4.5" aria-hidden="true" />
          <span>現在該做</span>
        </button>

        <div>
          <h3 tabIndex={-1} className="text-lg font-bold outline-none">整份志願順序</h3>
          <p className="mt-1 text-sm text-base-content/75">
            學校從所有人排第 1 的課開始分發，最想要、最搶手的排前面；同時段的備案放在所有第一志願後面。
          </p>
          {OFFICIAL_QA_URL && (
            <a
              href={OFFICIAL_QA_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center text-sm font-bold text-mist-ink underline underline-offset-2"
            >
              看學校的分發規則
            </a>
          )}
        </div>

        {list.length === 0 ? (
          <div className="well rounded-2xl p-3 text-sm text-base-content/80">
            目前沒有需要排序登記的課。
          </div>
        ) : (
          <ul aria-label="志願順序清單" className="space-y-1.5">
            {list.map((entry, index) => {
              const stage = registrationStage(entry.course, rules).stage;
              const when = candidateScheduleSummary(entry.course, DAY_LABELS) || '時間未定';
              const blocked = selfRegistrationBlock(entry.course.restrictionText ?? '');
              const isDropTarget = overIndex === index && dragKey !== null && dragKey !== entry.course.key;
              return (
                <li
                  key={entry.course.key}
                  draggable
                  onDragStart={(event) => {
                    setDragKey(entry.course.key);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', entry.course.key);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setOverIndex(index);
                  }}
                  onDragLeave={() => setOverIndex((prev) => (prev === index ? null : prev))}
                  onDrop={(event) => {
                    event.preventDefault();
                    const dragged = dragKey ?? event.dataTransfer.getData('text/plain');
                    setDragKey(null);
                    setOverIndex(null);
                    if (dragged && dragged !== entry.course.key) onMove(dragged, index);
                  }}
                  onDragEnd={() => {
                    setDragKey(null);
                    setOverIndex(null);
                  }}
                  className={`raised grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2.5 py-1.5 text-sm ${
                    isDropTarget ? 'ring-2 ring-mist-ink' : ''
                  }`}
                >
                  <span className="tabular flex items-center justify-center gap-0.5 text-sm font-bold text-mist-ink">
                    <GripVertical className="hidden size-3.5 text-base-content/40 md:inline" aria-hidden="true" />
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <button
                      type="button"
                      className="inline-flex min-h-11 items-center text-left font-bold hover:text-mist-ink"
                      onClick={() => onOpenCourse(entry.course.key)}
                    >
                      {entry.course.title}
                    </button>
                    {blocked && <span className="block text-xs font-bold text-coral-ink">{blocked}</span>}
                    <span className="tabular block text-xs text-base-content/75">
                      {stage === 1 ? '一階' : '二階'}・{when}・{formatCredits(entry.course.credits)}{isEnglish(entry) ? '・英文班' : ''}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      data-move-up={entry.course.key}
                      className="btn btn-sm min-h-11 min-w-11 px-2"
                      disabled={index === 0}
                      aria-label={`${entry.course.title}往前`}
                      onClick={(event) => {
                        const row = event.currentTarget.parentElement;
                        onMove(entry.course.key, index - 1);
                        if (index - 1 === 0) {
                          setTimeout(() => row?.querySelector<HTMLButtonElement>('[data-move-down]')?.focus(), 0);
                        }
                      }}
                    >
                      <ChevronUp className="size-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-move-down={entry.course.key}
                      className="btn btn-sm min-h-11 min-w-11 px-2"
                      disabled={index === list.length - 1}
                      aria-label={`${entry.course.title}往後`}
                      onClick={(event) => {
                        const row = event.currentTarget.parentElement;
                        onMove(entry.course.key, index + 1);
                        if (index + 1 === list.length - 1) {
                          setTimeout(() => row?.querySelector<HTMLButtonElement>('[data-move-up]')?.focus(), 0);
                        }
                      }}
                    >
                      <ChevronDown className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {fixed.length > 0 && (
          <div className="well rounded-xl px-3 py-2 text-xs text-base-content/80">
            <strong className="text-base-content">不用登記（固定保留）：</strong>
            {fixed.map((e) => e.course.title).join('、')}
          </div>
        )}
        {confirmFirst.length > 0 && (
          <div className="well rounded-xl px-3 py-2 text-xs text-base-content/80">
            <strong className="text-base-content">登記那天先看選課清單，沒有才登記：</strong>
            {confirmFirst.map((e) => e.course.title).join('、')}
          </div>
        )}
      </div>

      <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
        <button type="button" className="btn btn-sm min-h-11 text-sm" disabled={list.length < 2} onClick={onRelayer}>
          依預設排法重排
        </button>
      </div>
    </div>
  );
}
