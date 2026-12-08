import type { StudentRecord } from '@campusward/engine';

/** 純合成畢業審查範例的系所與班級（不含任何真實個資或學號，方便沒有全人檔的訪客體驗）。 */
export const SAMPLE_MAJOR = '示範學系';
export const SAMPLE_CLASS_NAME = '示範學系四甲';

export const SAMPLE_GRADUATION_RECORD: StudentRecord = {
  enrollment: {
    major: SAMPLE_MAJOR,
    doubleMajor: '',
    minors: [],
    programs: [],
    className: SAMPLE_CLASS_NAME,
  },
  suggestedProfile: {
    level: 'undergrad',
    year: 4,
    additionalMajor: 'none',
  },
  courses: [
    {
      term: '1091',
      code: '900001001',
      title: '示範導論（一）',
      credits: 3,
      kind: 'required',
      generalEducation: [],
      result: 'passed',
    },
    {
      term: '1091',
      code: '900002001',
      title: '示範社會通識',
      credits: 2,
      kind: 'other',
      generalEducation: ['社會'],
      result: 'passed',
    },
    {
      term: '1092',
      code: '900003001',
      title: '體育[男女合班]—示範球類',
      credits: 1,
      kind: 'required',
      generalEducation: [],
      result: 'passed',
    },
  ],
  skippedCourseRows: 0,
  audit: {
    curriculumYear: '110',
    checkedAt: '2026-10-01',
    graduationCredits: 128,
    earnedCredits: 110,
    remainingCredits: 18,
    requiredCredits: 48,
    groupCredits: 15,
    missingRequired: [
      { label: '經濟學', count: 1 },
      { label: '統計學（一）', count: 1 },
    ],
    gaps: [
      { area: 'pe', label: '體育', text: '[體育欠1門]', items: [{ label: '體育', count: 1, unit: '門' }] },
      { area: 'general', label: '一般通識', text: '[一般通識欠3學分]', items: [{ label: '一般通識', count: 3, unit: '學分' }] },
    ],
    unparsed: [],
  },
};

/** 判斷目前載入的修課資料是否為純合成範例（不依賴額外欄位，重新整理後仍可辨識）。 */
export function isSampleGraduationRecord(record: StudentRecord | null): boolean {
  return record !== null
    && record.enrollment.major === SAMPLE_MAJOR
    && record.enrollment.className === SAMPLE_CLASS_NAME;
}
