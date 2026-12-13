import { parseStudentExport, satisfiedPrerequisiteIds, toScheduleCourse, type Course, type IdentityProfile, type StudentRecord } from '@campusward/engine';
import { FileUp, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

export interface StudentRecordCardProps {
  record: StudentRecord | null;
  onRecord: (record: StudentRecord | null) => void;
  /** 本學期課程：找出已通過的課符合哪些擋修條件。 */
  courses: readonly Course[];
  profile: IdentityProfile;
  onProfile: (profile: IdentityProfile) => void;
  /**
   * 完整說明在別處（「畢業缺口」）時給：這裡不重複說明與步驟，只留一行指引，按了打開那一頁。
   * 沒給就完整顯示（例如畢業缺口本身，或沒有畢業缺口分頁時）。
   */
  onShowHelp?: () => void;
}

const action = 'btn btn-sm min-h-11 gap-1.5';

/**
 * 全人系統資料（2026-11-01 使用者要求匯入一次、各功能共用）：條件（身分、擋修）、重修提醒、搜課「已修過」、畢業缺口都讀這一份。
 * 匯入時 App 自動帶入身分（提示列可復原，易用性審查第 6 名），這裡不再要學生按「套用」。
 * 原始檔讀完即丟，只留白名單解析結果；存在這台瀏覽器，不送 AI、不進匯出檔，清除本機資料時一起清掉。
 */
export function StudentRecordCard({ record, onRecord, courses, profile, onProfile, onShowHelp }: StudentRecordCardProps) {
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const readFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    setError('');
    setMessage('');
    if (!file) return;
    const result = parseStudentExport(await file.text());
    input.value = '';
    if (result.ok) {
      onRecord(result.record);
      setMessage('已匯入。下載的原始檔含大量個資，用完請自己刪除。');
    } else {
      setError(result.error.message);
    }
  };

  const prerequisiteIds = useMemo(() => {
    if (!record) return [];
    const offered = new Set(courses.flatMap((course) => toScheduleCourse(course).eligibility.eligibilityRules?.map(({ conditionId }) => conditionId) ?? []));
    const accepted = new Set(profile.conditionIds ?? []);
    return satisfiedPrerequisiteIds(record).filter((id) => offered.has(id) && !accepted.has(id));
  }, [courses, profile.conditionIds, record]);

  const passed = record?.courses.filter(({ result }) => result === 'passed').length ?? 0;

  return (
    <div className="space-y-2 text-sm">
      {!onShowHelp && (
        <p className="text-xs text-base-content/75">
          匯入全人系統的檔案，自動標出修過的課和畢業還缺什麼。只留在這台裝置、不含分數，不送 AI。
        </p>
      )}
      {onShowHelp && !record && (
        <p className="flex flex-wrap items-center gap-x-1 text-xs text-base-content/75">
          匯入後自動標出修過的課和畢業還缺什麼，只留在這台裝置、不含分數、不送 AI。
          <button type="button" className="btn btn-ghost btn-xs min-h-11 px-2 text-mist-ink underline" onClick={onShowHelp}>怎麼取得檔案？看「畢業缺口」</button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <label className={`${action} cursor-pointer`}>
          <FileUp className="size-4" aria-hidden="true" />{record ? '重新匯入全人系統資料' : '匯入全人系統資料'}
          <input type="file" accept=".json,application/json" className="sr-only" aria-label="上傳全人系統匯出檔" onChange={(event) => void readFile(event.currentTarget)} />
        </label>
        {record && (
          <button type="button" className={action} onClick={() => { onRecord(null); setMessage('已清除匯入的修課資料。'); }}>
            <Trash2 className="size-4" aria-hidden="true" />清除修課資料
          </button>
        )}
      </div>
      {!record && !onShowHelp && (
        <div className="space-y-1 text-xs text-base-content/75">
          <p className="font-medium text-base-content/85">如何取得全人系統檔案：</p>
          <ol aria-label="取得全人系統檔案步驟" className="list-decimal space-y-0.5 pl-5">
            <li>登入政大全人系統。</li>
            <li>匯出個人資料 JSON 檔（檔名通常為 <code className="font-mono">exportStudentData.json</code>）。</li>
            <li>點上方按鈕匯入；所有解析只在這台裝置完成、不送 AI，用完請自行刪除原始下載檔。</li>
          </ol>
        </div>
      )}
      {error && <p role="alert" className="text-coral-ink">{error}</p>}
      {message && <p role="status">{message}</p>}
      {record && (
        <p className="text-xs">
          {[record.enrollment.major, record.enrollment.className].filter(Boolean).join(' · ')}
          {` · 已通過 ${passed} 門`}
          {record.audit.checkedAt && ` · 學校審查資料日期 ${record.audit.checkedAt}`}
          {record.skippedCourseRows > 0 && ` · 有 ${record.skippedCourseRows} 筆修課紀錄格式看不懂，已略過`}
        </p>
      )}
      {prerequisiteIds.length > 0 && (
        <div className="raised rounded-2xl px-3 py-2">
          <p>你已通過的課符合本學期 {prerequisiteIds.length} 項擋修條件（只比對同名課）。</p>
          <button
            type="button"
            className={`${action} mt-2`}
            onClick={() => {
              onProfile({ ...profile, conditionIds: [...(profile.conditionIds ?? []), ...prerequisiteIds] });
              setMessage(`已勾選 ${prerequisiteIds.length} 項擋修條件，可在「修課資格」改回。`);
            }}
          >
            勾選這些擋修條件
          </button>
        </div>
      )}
    </div>
  );
}
