import { describe, expect, test } from 'vitest';
import {
  extractOfficialInsights,
  extractPracticeMeetings,
  extractSyllabusInsights,
  mergeCourseInsights,
  rankCourseChips,
  validateAiSummaryAgainstSyllabus,
  type CourseChip,
} from '../src/courseInsights.ts';
import type { Course } from '../src/official/course.ts';
import { parseClassName } from '../src/schedule/classPlan.ts';
import type { SyllabusEntry } from '../src/syllabus.ts';

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    term: '1151',
    code: '306049001',
    title: '程式設計一',
    teacher: '合成教師',
    credits: 2,
    scheduleText: '一56',
    classroom: '資訊大樓',
    meetings: [{ day: 1, start: 850, end: 960, label: '一56' }],
    restrictionText: '',
    notes: { eligibilityRules: [], scheduleNotes: [], deliveryNotes: [], examEvents: [], programTags: [], informationNotes: [] },
    official: {
      semesterSpan: '單學期科目',
      degreeLevel: '學士班',
      fee: '免費',
      targetGroup: '資管一',
      requirementKind: '必修',
      generalEducation: '',
      language: '中文',
      enrollmentType: '一般',
      remoteMode: '',
      core: false,
      emi: false,
    },
    links: {},
    syllabus: { status: 'available', url: '', checkedAt: null },
    delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
    events: [],
    ...overrides,
  };
}

describe('extractOfficialInsights (fixed rules from official fields & notes)', () => {
  test('extracts clock-based practice meetings (e.g. 程式設計一)', () => {
    const course = makeCourse({
      restrictionText: '實習時間為星期一下午16：10-17：00於逸仙樓五樓資管系電腦教室(0502教室)',
    });
    const info = extractOfficialInsights(course);
    expect(info.extraMeetings).toEqual([{ day: 1, start: 970, end: 1020, label: '實習 一7' }]);
    expect(info.chips.some((chip) => chip.kind === 'note' && chip.label.includes('實習'))).toBe(true);

    // 鐘點格式不會同時被節次規則誤判成 16 節
    const clockOnly = extractOfficialInsights(makeCourse({ restrictionText: '實習課時間：週一 16:10-17:00' }));
    expect(clockOnly.extraMeetings).toEqual([{ day: 1, start: 970, end: 1020, label: '實習 一7' }]);
  });

  test('extracts period-based practice meetings (實習課:一C, 實習課為四、78, 五4為實習課)', () => {
    const c1 = extractOfficialInsights(makeCourse({ restrictionText: '財政一甲、企管一乙，實習課:一C。' }));
    expect(c1.extraMeetings).toEqual([{ day: 1, start: 730, end: 780, label: '實習 一C' }]);

    const c2 = extractOfficialInsights(makeCourse({ restrictionText: '實習課為四、78，商院各系優先' }));
    expect(c2.extraMeetings).toEqual([{ day: 4, start: 970, end: 1080, label: '實習 四78' }]);

    const c3 = extractOfficialInsights(makeCourse({ restrictionText: '五4為實習課，應數一優先' }));
    expect(c3.extraMeetings).toEqual([{ day: 5, start: 670, end: 720, label: '實習 五4' }]);

    const c4 = extractOfficialInsights(makeCourse({ restrictionText: '本課程有實習課。' }));
    expect(c4.extraMeetings).toEqual([]);
    expect(c4.chips.some((chip) => chip.kind === 'note' && chip.label === '有實習課')).toBe(true);
  });

  test('extracts weekend unified exam events and marks as note chip', () => {
    const course = makeCourse({
      code: '000314071',
      title: '初級會計學（一）',
      restrictionText: '資管一乙，第一堂課請務必出席。本課程於115.12.19(六)下午舉行期末會考，修課學生皆須參加，無法參加同學請勿修讀。',
    });
    const info = extractOfficialInsights(course);
    expect(info.extraEvents.length).toBe(1);
    expect(info.extraEvents[0]?.date).toBe('12/19');
    expect(info.extraEvents[0]?.day).toBe(6);
    expect(info.extraEvents[0]?.label).toContain('期末會考');
    expect(info.chips.some((chip) => chip.kind === 'note' && chip.label.includes('會考'))).toBe(true);
    expect(info.chips.some((chip) => chip.kind === 'note' && chip.label === '第一堂必到')).toBe(true);
  });

  test('extracts no-graduation-credit warning and matches student department', () => {
    const course = makeCourse({
      code: '000358021',
      title: '資料分析與程式設計入門',
      restrictionText: '資管系同學修習不計入畢業學分。不開放加簽。',
    });
    const forMis = extractOfficialInsights(course, parseClassName('資管一乙'));
    expect(forMis.noCreditWarning).toContain('不計入畢業學分');
    expect(forMis.chips.some((chip) => chip.kind === 'bad' && chip.label.includes('不計入畢業學分'))).toBe(true);
    expect(forMis.chips.some((chip) => chip.kind === 'note' && chip.label === '不開放加簽')).toBe(true);

    const forEcon = extractOfficialInsights(course, parseClassName('經濟一'));
    expect(forEcon.noCreditWarning).toBeNull();
    // Still mentions the rule as a note for awareness, not coral bad for non-matching department
    expect(forEcon.chips.some((chip) => chip.kind === 'bad')).toBe(false);
  });

  test('extracts English instruction, remote, fee, and department priority chips', () => {
    const course = makeCourse({
      restrictionText: '財政系學生優先，本課程為英語授課',
      official: {
        semesterSpan: '全學年科目',
        degreeLevel: '學士班',
        fee: '收費',
        targetGroup: '經濟系',
        requirementKind: '選修',
        generalEducation: '',
        language: '英文',
        enrollmentType: '一般',
        remoteMode: '同步遠距',
        core: false,
        emi: true,
      },
    });
    const info = extractOfficialInsights(course);
    const labels = info.chips.map((c) => c.label);
    expect(labels).toContain('英文授課');
    expect(labels).toContain('遠距');
    expect(labels).toContain('收費');
    expect(labels).toContain('財政系優先');
  });
});

describe('extractSyllabusInsights (deterministic grading & burden parsing with quotes)', () => {
  const baseSyllabus = (overrides: Partial<SyllabusEntry> = {}): SyllabusEntry => ({
    code: '090101001',
    title: '西歐歷史建築',
    description: '從希臘、羅馬講到巴洛克的歐洲建築風格，認識各時期經典建築案例。',
    objectives: '',
    grading: '',
    prerequisite: '',
    weekly: [],
    weeklyText: '',
    hash: 'abc123',
    ...overrides,
  });

  test('detects no-exam report-heavy courses with verified quotes', () => {
    const s = baseSyllabus({
      grading: '期中報告 50%\n期末報告 50%\n每次上課點名，曠課超過三次扣考。',
    });
    const info = extractSyllabusInsights(s);
    expect(info.hasExam).toBe('none');
    expect(info.reportHeavy).toBe(true);
    expect(info.attendanceTracked).toBe(true);
    expect(info.chips.some((c) => c.kind === 'good' && c.label === '沒有考試')).toBe(true);
    expect(info.gradingItems.length).toBeGreaterThan(0);
    info.gradingItems.forEach((item) => {
      expect(item.quote.length).toBeLessThanOrEqual(40);
      expect(s.grading).toContain(item.quote);
    });
  });

  test('keeps readable grading labels for English items instead of cutting words apart', () => {
    const s = baseSyllabus({
      grading: '1. Problem Sets (20%)\n2. Weekly Reading Responses and Reflections 20%\n3. 課堂討論與分享心得 30%\n1.5 倍加權練習 30%',
    });
    const info = extractSyllabusInsights(s);
    const labels = info.gradingItems.map((item) => item.label);
    expect(labels).toContain('Problem Sets');
    expect(labels).toContain('Weekly Reading Responses');
    expect(labels).toContain('1.5倍加權練習');
    expect(labels).not.toContain('1.Proble');
    expect(labels.some((label) => /^\d{1,2}\.\s*[A-Za-z]/.test(label))).toBe(false);
    labels.forEach((label) => {
      expect(label.length).toBeLessThanOrEqual(24);
      expect(/[A-Za-z]{2,}[A-Z][a-z]/.test(label)).toBe(false);
    });
  });

  test('detects exam courses and extracts percentages without marking 沒有考試', () => {
    const s = baseSyllabus({
      grading: '期中考 40%\n期末考 50%\n課堂出席 10%',
    });
    const info = extractSyllabusInsights(s);
    expect(info.hasExam).toBe('yes');
    expect(info.chips.some((c) => c.label === '沒有考試')).toBe(false);
    expect(info.chips.some((c) => c.kind === 'neutral' && c.label.includes('考試 90%'))).toBe(true);
  });

  test('never marks placeholder syllabi or courses with official unified exams as 沒有考試', () => {
    const placeholder = extractSyllabusInsights(baseSyllabus({
      description: 'Please see the attached syllabus',
      grading: 'Please see the attached syllabus',
    }));
    expect(placeholder.hasExam).toBe('unknown');
    expect(placeholder.chips.some((c) => c.label === '沒有考試')).toBe(false);

    const official = extractOfficialInsights(makeCourse({
      restrictionText: '115.12.19(六)上午舉行期末會考',
    }));
    const merged = mergeCourseInsights(official, { ...placeholder, hasExam: 'none', chips: [{ label: '沒有考試', kind: 'good' }] });
    expect(merged.hasExam).toBe('yes');
    expect(merged.chips.some((c) => c.label === '沒有考試')).toBe(false);
  });

  test('does not misread "No exam grades are dropped", 筆試, or weekly exams as 沒有考試, and truncates English cleanly', () => {
    const prog = extractSyllabusInsights(baseSyllabus({
      description: 'First programming course for MIS majors, designed for students with little or no programming experience.',
      grading: 'All exams heavily reflect the labs and assignments. No exam grades are dropped.',
      weekly: [{ week: 7, topic: 'Exam 1' }, { week: 12, topic: 'Exam 2' }],
    }));
    expect(prog.hasExam).toBe('yes');
    expect(prog.chips.some((c) => c.label === '沒有考試')).toBe(false);
    expect(prog.summaryText).not.toMatch(/programmi$/);

    const written = extractSyllabusInsights(baseSyllabus({
      grading: '筆試:25% 小組報告:25% 期末作業:25% 平時成績:25%',
    }));
    expect(written.hasExam).toBe('yes');
    expect(written.chips.some((c) => c.label === '沒有考試')).toBe(false);

    const essayExam = extractSyllabusInsights(baseSyllabus({
      grading: '一、期中評量 50%。二、期末評量 50%。採申論題的形式測試同學。',
    }));
    expect(essayExam.hasExam).toBe('yes');
    expect(essayExam.chips.some((c) => c.label === '沒有考試')).toBe(false);

    // Partial no-exam ("無期中考，期末考 50%") MUST remain hasExam: 'yes'
    const partialNoExam = extractSyllabusInsights(baseSyllabus({
      grading: '無期中考\n期末考 50%\n報告 50%',
    }));
    expect(partialNoExam.hasExam).toBe('yes');
    expect(partialNoExam.chips.some((c) => c.label === '沒有考試')).toBe(false);
  });

  test('handles noon practice clock, multi-period practice, 非本系 no-credit, and NFKC contact info', () => {
    const noon = extractPracticeMeetings('實習時間為星期一中午12:10-2:00');
    expect(noon.meetings).toHaveLength(1);
    expect(noon.meetings[0]).toMatchObject({ day: 1, start: 730, end: 840 });

    const multi = extractPracticeMeetings('實習課：四7、8');
    expect(multi.meetings).toHaveLength(1);
    expect(multi.meetings[0]!.label).toBe('實習 四78');

    const nonDept = extractOfficialInsights(
      makeCourse({ restrictionText: '非本系生不計入畢業學分' }),
      parseClassName('資管一乙'),
    );
    expect(nonDept.noCreditWarning).toContain('非本系生不計入畢業學分');

    expect(() =>
      validateAiSummaryAgainstSyllabus(
        {
          code: '090106001',
          syllabusHash: 'hash-v1',
          updatedAt: '2026-12-18',
          summary: { value: '請聯絡 ｐｒｏｆ＠ｅｘａｍｐｌｅ．ｃｏｍ', quote: '介紹牙齒保健' },
          tags: [],
        },
        baseSyllabus({ code: '090106001', description: '介紹牙齒保健', hash: 'hash-v1' }),
      ),
    ).toThrow(/聯絡資訊/);
  });

  test('detects group work and no-group-work hints', () => {
    const grouped = extractSyllabusInsights(baseSyllabus({ grading: '分組報告 60%\n個人作業 40%' }));
    expect(grouped.groupWork).toBe('yes');
    expect(grouped.chips.some((c) => c.label === '分組')).toBe(true);

    const solo = extractSyllabusInsights(baseSyllabus({ grading: '個人書面報告 70%（無分組）\n出席 30%' }));
    expect(solo.groupWork).toBe('none');
  });

  test('returns unknown exam state when grading is empty', () => {
    const info = extractSyllabusInsights(baseSyllabus({ grading: '' }));
    expect(info.hasExam).toBe('unknown');
    expect(info.chips.some((c) => c.label === '沒有考試')).toBe(false);
  });
});

describe('AI pre-summary guard & chip ranking', () => {
  const syllabus: SyllabusEntry = {
    code: '090106001',
    title: '健康與生活',
    description: '介紹牙齒保健、營養、菸酒毒防治與心理健康。',
    objectives: '',
    grading: '平時成績 60%\n專題報告(含課堂簡報、書面報告) 40%',
    prerequisite: '',
    weekly: [],
    weeklyText: '',
    hash: 'hash-v1',
  };

  test('drops unverified quotes, strips URLs/HTML, rejects contact leaks, and flags stale hashes', () => {
    const checked = validateAiSummaryAgainstSyllabus(
      {
        code: '090106001',
        syllabusHash: 'hash-v1',
        updatedAt: '2026-12-18',
        summary: { value: '介紹生活健康與心理保健，看 <b>https://evil.test</b> 簡報與平時分。', quote: '介紹牙齒保健、營養、菸酒毒防治與心理健康。' },
        workload: { value: '專題報告 40%', quote: '專題報告(含課堂簡報、書面報告) 40%' },
        hallucinatedField: undefined,
        exams: { value: '沒有考試', quote: '這句根本不在課綱裡' },
        tags: ['健康', '不存在的標籤'],
      },
      syllabus,
    );
    expect(checked.stale).toBe(false);
    expect(checked.summary?.value).not.toContain('https://');
    expect(checked.summary?.value).not.toContain('<b>');
    // Unverified quote is cleared!
    expect(checked.exams).toBeUndefined();
    // Only allowlisted tags kept
    expect(checked.tags).toEqual(['健康']);

    // Contact info leak rejected completely
    expect(() =>
      validateAiSummaryAgainstSyllabus(
        {
          code: '090106001',
          syllabusHash: 'hash-v1',
          updatedAt: '2026-12-18',
          summary: { value: '寄信給 prof@example.com 報名', quote: '介紹牙齒保健' },
          tags: [],
        },
        syllabus,
      ),
    ).toThrow(/聯絡/);

    // Stale hash flagged
    const stale = validateAiSummaryAgainstSyllabus(
      { code: '090106001', syllabusHash: 'old-hash', updatedAt: '2026-12-01', tags: [] },
      syllabus,
    );
    expect(stale.stale).toBe(true);
  });

  test('rankCourseChips orders bad → note → good → neutral', () => {
    const chips: CourseChip[] = [
      { label: '考試 90%', kind: 'neutral' },
      { label: '沒有考試', kind: 'good' },
      { label: '英文授課', kind: 'note' },
      { label: '不計入畢業學分', kind: 'bad' },
    ];
    expect(rankCourseChips(chips).map((c) => c.kind)).toEqual(['bad', 'note', 'good', 'neutral']);
  });

  test('mergeCourseInsights combines official and syllabus chips without duplicates', () => {
    const official = extractOfficialInsights(makeCourse({ restrictionText: '不開放加簽' }));
    const syl = extractSyllabusInsights(syllabus);
    const merged = mergeCourseInsights(official, syl);
    expect(merged.chips[0]?.kind).toBe('note');
    expect(merged.chips.some((c) => c.label === '沒有考試')).toBe(true);
    expect(merged.summaryText.length).toBeGreaterThan(0);
  });
});
