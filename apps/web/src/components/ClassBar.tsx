import {
  candidateScheduleSummary,
  chooseSections,
  classOptions,
  classRequiredCourses,
  classYear,
  formatClassName,
  parseClassName,
  resolveClassName,
  toScheduleCourse,
  type ClassName,
  type ClassOption,
  type Course,
  type CourseGroup,
  type IdentityProfile,
  type ScheduleEntry,
} from '@campusward/engine';
import { BookCheck, ChevronDown, GraduationCap, Plus, Search, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { DAY_LABELS } from './labels.ts';

export interface ClassBarProps {
  courses: readonly Course[];
  profile: IdentityProfile;
  onProfile: (profile: IdentityProfile) => void;
  /** 目前方案的課：挑班要避開它們。 */
  entries: readonly ScheduleEntry[];
  preferences: { freeDays: readonly number[]; noEarly?: boolean };
  /** 全人系統匯出檔讀到的系級（學生按一次確認才寫入）。 */
  suggested?: { className: string; profile: Pick<IdentityProfile, 'level' | 'year' | 'additionalMajor'> } | null;
  /** 一次加入多門課（一筆可復原的修改）。 */
  onAddCourses: (keys: string[], label: string) => void;
  /** 排不進去的必修：搜這門課讓學生自己挑班。 */
  onSearch: (text: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** 桌機系級設定收成按鈕，打開才顯示輸入框、年級與必修清單。 */
  compact?: boolean;
}

const YEARS = [
  { year: 1, label: '大一' },
  { year: 2, label: '大二' },
  { year: 3, label: '大三' },
  { year: 4, label: '大四' },
] as const;
const YEAR_CHARS = '一二三四五六七';

const keyOf = (course: Course) => toScheduleCourse(course).key;
const when = (course: Course) => candidateScheduleSummary(toScheduleCourse(course), DAY_LABELS);
const without = (profile: IdentityProfile, ...fields: (keyof IdentityProfile)[]) => {
  const next = { ...profile };
  fields.forEach((field) => delete next[field]);
  return next;
};

/**
 * 課表上方的系級（2026-11-01 易用性審查第 1 名，使用者核可）：選一次系級，就列出本班本學期必修、自動挑不衝堂的班一鍵排入；
 * 年級也決定學分上下限。只依官方開課班級與修別，不從課名猜，畫面寫明「以系上公告為準」。
 */
export function ClassBar(props: ClassBarProps) {
  const shell = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 易用性審查 #5：按「全部排入」時記下當下的課表；課表真的變了（修改有套用）才收起面板，不蓋住剛排進去的課，焦點回到系級鈕。
  const closeAfterAdd = useRef<readonly ScheduleEntry[] | null>(null);
  useEffect(() => {
    if (!closeAfterAdd.current || closeAfterAdd.current === props.entries) return;
    closeAfterAdd.current = null;
    setSettingsOpen(false);
    trigger.current?.focus();
  }, [props.entries]);
  // 面板不管怎麼收起來（Escape、點外面、按系級鈕），都忘掉這次「全部排入」：之後別處改課表不會把焦點搶回系級鈕。
  useEffect(() => {
    if (!settingsOpen) closeAfterAdd.current = null;
  }, [settingsOpen]);
  useEffect(() => {
    if (!props.compact) return;
    const outside = (event: PointerEvent) => {
      if (shell.current && !shell.current.contains(event.target as Node)) setSettingsOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [props.compact]);
  if (!props.compact) return <ClassBarContent {...props} />;
  return (
    <div ref={shell} data-class-settings className="contents" onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && shell.current) {
        setSettingsOpen(false);
        shell.current.querySelector<HTMLElement>('button')?.focus();
      }
    }}>
      <button ref={trigger} type="button" aria-expanded={settingsOpen} aria-controls="class-settings-panel" onClick={() => { closeAfterAdd.current = null; setSettingsOpen(!settingsOpen); }} aria-label={`系級設定：${props.profile.className ?? '我的系級'}`} className="btn btn-sm min-h-11 list-none gap-1.5 px-3 text-xs [&::-webkit-details-marker]:hidden">
        <GraduationCap className="size-4 text-mist-ink" aria-hidden="true" />
        {props.profile.className ?? '我的系級'}<ChevronDown className="size-3.5" aria-hidden="true" />
      </button>
      <div id="class-settings-panel" hidden={!settingsOpen} className="relief absolute inset-x-0 top-full z-30 mt-1 max-h-[calc(100dvh-12rem)] overflow-auto p-2">
        <ClassBarContent {...props} compact={false} onAddAll={() => { closeAfterAdd.current = props.entries; }} />
      </div>
    </div>
  );
}

function ClassBarContent({ courses, profile, onProfile, entries, preferences, suggested, onAddCourses, onSearch, inputRef, compact = false, onAddAll }: ClassBarProps & { /** 按下「全部排入」（或排入勾選的）時通知外層。 */ onAddAll?: () => void }) {
  const options = useMemo(() => classOptions(courses), [courses]);
  const [draft, setDraft] = useState(profile.className ?? '');
  useEffect(() => setDraft(profile.className ?? ''), [profile.className]);
  const className = useMemo(() => (profile.className ? parseClassName(profile.className) : null), [profile.className]);

  const optionValues = useMemo(() => options.map(({ value }) => value), [options]);

  // 框裡的文字對得到選單上的哪個系級（對不到是 null）。這學期不分班的（會計一甲→會計一）也算對到，留著學生打的班別。
  const resolve = (value: string) => {
    const parsed = parseClassName(value);
    const name = parsed ? formatClassName(parsed) : '';
    return parsed && resolveClassName(name, optionValues) ? { parsed, name } : null;
  };
  // 系級框和下面的必修清單講的要是同一個系級：框裡的字還沒對到已存的系級時，先不列必修、不能一鍵排入。
  const typed = draft.trim();
  const settled = !typed || (resolve(draft) !== null && resolve(draft)?.name === profile.className);
  // 打到一半（「資訊」→「資訊二」）不算錯；選單裡沒有任何系級是這樣開頭的才提醒。
  const starts = typed && !resolve(draft) ? options.filter((option) => option.value.startsWith(typed)) : [];
  const unknown = typed && !resolve(draft) && starts.length === 0;
  // 只打了系名（「資管」）：直接列出這個系的班讓他按，不用自己想完整寫法。
  const suggestions = homeClasses(starts, profile.level === 'undergrad' && !profile.className ? profile.year : undefined).slice(0, 12);
  // 按了年級還沒選系：列出那個年級的班，不讓他卡在「設定好了但什麼都沒排」。
  const yearClasses = !profile.className && !typed && profile.level === 'undergrad' && profile.year ? homeClasses(options, profile.year) : [];
  const [reverted, setReverted] = useState('');

  const commit = (value: string) => {
    setDraft(value);
    setReverted('');
    if (!value.trim()) {
      if (profile.className) onProfile(without(profile, 'className'));
      return;
    }
    const match = resolve(value);
    // 打到一半只在選單裡有這個系級時才寫入，免得每打一個字就改一次身分。
    if (!match || match.name === profile.className) return;
    onProfile({ ...profile, className: match.name, level: 'undergrad', year: classYear(match.parsed) });
  };
  // 離開輸入框時還對不到選單：文字改回已存的系級，並說明沒有改。
  const blur = () => {
    // 還沒設過系級、下面正列著可以按的班：留著他打的字。
    if (settled || (suggestions.length > 0 && !profile.className)) return;
    setReverted(draft.trim());
    setDraft(profile.className ?? '');
  };

  const setYear = (year: number) => {
    const next = className ? formatClassName({ ...className, grade: `${className.grade.slice(0, -1)}${YEAR_CHARS[year - 1]}` }) : undefined;
    onProfile({ ...profile, ...(next ? { className: next } : {}), level: 'undergrad', year });
  };

  const showSuggestion = suggested && parseClassName(suggested.className) && suggested.className !== profile.className;
  const showRequired = Boolean(className && profile.className && settled);
  const hasExpansion = Boolean(unknown || reverted || showSuggestion || showRequired || suggestions.length || yearClasses.length);

  return (
    <section
      aria-label="我的系級"
      className={compact
        ? (hasExpansion ? 'well w-full space-y-2 rounded-2xl px-3 py-2' : 'flex min-w-0 flex-wrap items-center gap-1.5')
        : 'well space-y-2 rounded-2xl px-3 py-2'}
    >
      <div className={`flex flex-wrap items-center ${compact ? 'gap-1.5' : 'gap-2'}`}>
        <label className={`flex min-w-0 items-center text-sm font-bold ${compact ? 'gap-1.5' : 'flex-1 basis-48 gap-2'}`}>
          <GraduationCap className="size-4 shrink-0 text-mist-ink" aria-hidden="true" />
          <span className={compact ? 'sr-only' : 'shrink-0'}>我的系級</span>
          <input
            ref={inputRef}
            id="identity-class"
            aria-label="系級"
            list="class-options"
            className={`input input-sm min-h-11 font-normal ${compact ? 'w-[7rem] px-2.5 text-xs' : 'min-w-0 flex-1'}`}
            placeholder={compact ? '系級，例：資訊二' : '例：資訊二、會計二甲'}
            value={draft}
            onChange={(event) => commit(event.target.value)}
            onBlur={blur}
            onFocus={() => setReverted('')}
            aria-describedby="identity-class-message"
            autoComplete="off"
          />
          <datalist id="class-options">
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </datalist>
        </label>
        <YearChoice compact={compact} profile={profile} onYear={setYear} onGraduate={() => onProfile({ ...without(profile, 'className', 'year'), level: 'graduate' })} />
      </div>
      <p id="identity-class-message" aria-live="polite" className="text-sm text-coral-ink empty:hidden">
        {unknown ? `找不到「${draft.trim()}」這個系級，請從清單選（例：資訊二、會計二甲）。`
          : reverted ? `找不到「${reverted}」這個系級，${profile.className ? `系級維持「${profile.className}」` : '系級還沒設定'}；請從清單選。` : ''}
      </p>
      {suggestions.length > 0 && (
        <div role="group" aria-label="選你的班" className="flex flex-wrap gap-1.5">
          {suggestions.map(({ value }) => (
            <button key={value} type="button" className="btn btn-sm min-h-11" onMouseDown={(event) => event.preventDefault()} onClick={() => commit(value)}>
              {value}
            </button>
          ))}
        </div>
      )}
      {yearClasses.length > 0 && (
        <label className="block text-sm font-bold">
          <span className="mb-1 block">再選你的班，就能把必修排進來</span>
          <select className="select min-h-11 w-full font-normal" value="" onChange={(event) => commit(event.target.value)}>
            <option value="">大{YEAR_CHARS[(profile.year ?? 1) - 1]}，哪一系？</option>
            {yearClasses.map(({ value, label }) => <option key={value} value={value}>{value}（{label}）</option>)}
          </select>
        </label>
      )}
      {showSuggestion && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span>全人系統資料是「{suggested.className}」，要用這個系級嗎？</span>
          <button type="button" className="btn btn-sm min-h-11" onClick={() => onProfile({ ...profile, ...suggested.profile, className: suggested.className })}>
            用這個系級
          </button>
        </p>
      )}
      {showRequired && className && profile.className && (
        <RequiredCourses
          key={profile.className}
          className={className}
          name={profile.className}
          courses={courses}
          entries={entries}
          preferences={preferences}
          onAddCourses={onAddCourses}
          onSearch={onSearch}
          {...(onAddAll ? { onAddAll } : {})}
        />
      )}
    </section>
  );
}

/** 給人選的班：指定年級時只留那個年級；同一系同年級有分班時，不列沒寫班別的那個。 */
function homeClasses(options: readonly ClassOption[], year?: number): ClassOption[] {
  const split = new Set(options.filter(({ section, label }) => section && label.endsWith('班')).map(({ department, grade }) => `${department}${grade}`));
  return options.filter(({ value, department, grade, section }) => {
    const parsed = parseClassName(value);
    if (!parsed || (year !== undefined && classYear(parsed) !== year)) return false;
    return Boolean(section) || !split.has(`${department}${grade}`);
  });
}

/** 年級：單選（一個 Tab 停留點，左右鍵切換），延畢的學生選大四（學分下限相同）。 */
function YearChoice({ profile, onYear, onGraduate, compact = false }: { profile: IdentityProfile; onYear: (year: number) => void; onGraduate: () => void; compact?: boolean }) {
  const choices = [...YEARS.map(({ year, label }) => ({ id: String(year), label })), { id: 'graduate', label: '研究所' }];
  const selected = profile.level === 'graduate' ? 'graduate'
    : profile.level === 'undergrad' && profile.year ? String(Math.min(profile.year, 4)) : '';
  const choose = (id: string) => (id === 'graduate' ? onGraduate() : onYear(Number(id)));
  const move = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = choices[(index + step + choices.length) % choices.length]!;
    choose(next.id);
    (event.currentTarget.parentElement?.children[(index + step + choices.length) % choices.length] as HTMLElement | undefined)?.focus();
  };
  return (
    // 手機：系級已經選好（系級裡就有年級）時不另外列這一排，省一列；桌機照舊。
    <div role="radiogroup" aria-label="年級" className={`flex flex-wrap ${compact ? 'gap-0.5' : 'gap-1'} ${profile.className ? 'max-md:hidden' : ''}`}>
      {choices.map(({ id, label }, index) => {
        const checked = selected === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked || (!selected && index === 0) ? 0 : -1}
            onClick={() => choose(id)}
            onKeyDown={(event) => move(event, index)}
            className={`btn btn-sm min-h-11 min-w-11 ${compact ? 'px-1.5 text-xs' : 'px-2.5'} ${checked ? 'tab-selected text-mist-ink' : ''}`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function RequiredCourses({ className, name, courses, entries, preferences, onAddCourses, onSearch, onAddAll }: {
  className: ClassName;
  name: string;
  onAddAll?: () => void;
} & Pick<ClassBarProps, 'courses' | 'entries' | 'preferences' | 'onAddCourses' | 'onSearch'>) {
  const { required, maybe, noted } = useMemo(() => classRequiredCourses(courses, className), [className, courses]);
  // 上面那個數字不是全部時，在同一句講清楚還有哪些要學生自己確認。
  const more = [maybe.length > 0 ? `${maybe.length} 門系上必修沒標年級` : '', noted.length > 0 ? `${noted.length} 門別系開給你們班的課` : ''].filter(Boolean).join('、');
  const scheduled = useMemo(() => new Set(entries.map(({ course }) => course.key)), [entries]);
  const isScheduled = (group: CourseGroup) => group.courses.some((course) => scheduled.has(keyOf(course)));
  const pending = useMemo(() => required.filter((group) => !group.courses.some((course) => scheduled.has(keyOf(course)))), [required, scheduled]);
  const choice = useMemo(
    () => chooseSections(pending.map(({ id, courses: sections }) => ({ id, options: sections.map(toScheduleCourse) })), entries, preferences),
    [entries, pending, preferences],
  );
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const titleOfKey = (key: string) => entries.find(({ course }) => course.key === key)?.course.title
    ?? courses.find((course) => keyOf(course) === key)?.title ?? '課程';
  const chosen = choice.picks.filter(({ groupId }) => !unticked.has(groupId));
  const heading = `${name}，我們找到的必修`;
  // 「全部排入」按下後按鈕自己消失：焦點移到「都在課表上」那一行（還有沒排的就移到清單開頭），不掉回整頁開頭。
  const summary = useRef<HTMLParagraphElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    summary.current?.focus();
  }, [pending.length]);

  return (
    <section aria-label={heading} className="space-y-1.5 border-t border-base-300 pt-2 text-sm">
      {required.length === 0 ? (
        <p className="text-base-content/80">{maybe.length + noted.length > 0
          ? `學校沒標明哪些是${name}的必修；下面 ${maybe.length + noted.length} 門看看哪些是你要修的，再對一次系上的必修科目表。`
          : `查不到${name}的必修，請看系上的必修科目表。`}</p>
      ) : pending.length === 0 ? (
        <p ref={summary} tabIndex={-1} className="flex items-center gap-1.5">
          <BookCheck className="size-4 text-mist-ink" aria-hidden="true" />
          <span><strong>{name}</strong> 我們找到的必修 {required.length} 門都在課表上{more && `，另有 ${more}`}。<span className="text-xs text-base-content/75">再對一次系上的必修科目表。</span></span>
        </p>
      ) : (
        <>
          <p ref={summary} tabIndex={-1}>
            <strong>{name}</strong> 我們找到的必修 {required.length} 門{more && `，另有 ${more}`}。
            <span className="text-xs text-base-content/75">再對一次系上的必修科目表。</span>
          </p>
          <ul className="space-y-0.5">
            {required.map((group) => {
              if (isScheduled(group)) {
                return <li key={group.id} className="flex min-h-11 items-center gap-2 pl-1 text-base-content/75"><BookCheck className="size-4" aria-hidden="true" />{group.title}・已在課表</li>;
              }
              const pick = choice.picks.find(({ groupId }) => groupId === group.id);
              const course = pick ? group.courses.find((section) => keyOf(section) === pick.key) : undefined;
              if (!course) {
                const blockers = choice.unplaced.find(({ groupId }) => groupId === group.id)?.clashesWith ?? [];
                return (
                  <li key={group.id} className="flex flex-wrap items-center gap-2 pl-1">
                    <TriangleAlert className="size-4 shrink-0 text-coral-ink" aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-coral-ink">{group.title}：每一班都和{blockers.map((key) => `「${titleOfKey(key)}」`).join('、') || '其他課'}衝堂</span>
                    <button type="button" className="btn btn-sm min-h-11 gap-1" aria-label={`搜尋${group.title}`} onClick={() => onSearch(group.title)}>
                      <Search className="size-4" aria-hidden="true" />自己選班
                    </button>
                  </li>
                );
              }
              const checked = !unticked.has(group.id);
              return (
                <li key={group.id}>
                  <label className="flex min-h-11 items-center gap-2 pl-1">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      checked={checked}
                      onChange={() => setUnticked((previous) => {
                        const next = new Set(previous);
                        if (next.has(group.id)) next.delete(group.id);
                        else next.add(group.id);
                        return next;
                      })}
                    />
                    <span className="min-w-0 flex-1">
                      {group.title}
                      <span className="tabular ml-2 text-xs text-base-content/75">{when(course)}{group.courses.length > 1 ? `・${group.courses.length} 班中挑不衝堂的這班` : ''}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {choice.picks.length > 0 && (
            <button
              type="button"
              className="btn btn-primary btn-sm min-h-11 gap-1"
              disabled={chosen.length === 0}
              onClick={() => {
                added.current = true;
                onAddAll?.();
                onAddCourses(chosen.map(({ key }) => key), `已排入${name}必修 ${chosen.length} 門`);
              }}
            >
              <Plus className="size-4" aria-hidden="true" />
              {chosen.length === choice.picks.length ? '全部排入' : `排入勾選的 ${chosen.length} 門`}
            </button>
          )}
        </>
      )}
      {noted.length > 0 && <MaybeCourses label="別系開給你們班的課" hint="別系開、官方備註寫給你們班的課，是你要修的再加：" groups={noted} entries={entries} preferences={preferences} scheduled={scheduled} onAddCourses={onAddCourses} />}
      {maybe.length > 0 && <MaybeCourses label="沒標年級的系上必修" hint="沒標年級的系上必修，是你要修的再加：" groups={maybe} entries={entries} preferences={preferences} scheduled={scheduled} onAddCourses={onAddCourses} />}
    </section>
  );
}

function MaybeCourses({ label, hint, groups, entries, preferences, scheduled, onAddCourses }: {
  label: string;
  hint: string;
  groups: readonly CourseGroup[];
  scheduled: ReadonlySet<string>;
} & Pick<ClassBarProps, 'entries' | 'preferences' | 'onAddCourses'>) {
  return (
    // 預設打開：收起來時學生會以為必修只有上面那幾門。仍然一門一門自己加，不會被「全部排入」帶進去。
    <div role="group" aria-label={label} className="space-y-0.5">
      <p className="text-xs text-base-content/75">{hint}</p>
      <ul className="space-y-0.5 pl-1">
        {groups.map((group) => {
          if (group.courses.some((course) => scheduled.has(keyOf(course)))) {
            return <li key={group.id} className="flex min-h-11 items-center gap-2 text-base-content/75"><BookCheck className="size-4" aria-hidden="true" />{group.title}・已在課表</li>;
          }
          const pick = chooseSections([{ id: group.id, options: group.courses.map(toScheduleCourse) }], entries, preferences).picks[0];
          const course = pick ? group.courses.find((section) => keyOf(section) === pick.key) : undefined;
          return (
            <li key={group.id} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">{group.title}{course && <span className="tabular ml-2 text-xs text-base-content/75">{when(course)}</span>}</span>
              {course ? (
                <button type="button" className="btn btn-sm min-h-11 gap-1" aria-label={`加入${group.title}（${when(course)}）`} onClick={() => onAddCourses([keyOf(course)], `已加入「${group.title}」`)}>
                  <Plus className="size-4" aria-hidden="true" />加入
                </button>
              ) : (
                <span className="text-xs text-coral-ink">每一班都會衝堂</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
