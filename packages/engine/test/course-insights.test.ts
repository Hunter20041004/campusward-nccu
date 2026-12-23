import { describe, expect, test } from 'vitest';
import {
  extractOfficialInsights,
  extractPracticeMeetings,
  extractSyllabusInsights,
  mergeCourseInsights,
  NO_EXAM_LABEL,
  rankCourseChips,
  selfRegistrationBlock,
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

    // 兩段寫在一起時兩段都要抓到，不然會漏報撞課
    const two = extractPracticeMeetings('實習課時間為二、C與四、E。會計系一年級學生灌檔。');
    expect(two.meetings.map(({ label }) => label)).toEqual(['實習 二C', '實習 四E']);
    expect(extractPracticeMeetings('實習課時間為三、7與四、7。').meetings.map(({ label }) => label)).toEqual(['實習 三7', '實習 四7']);
    expect(extractPracticeMeetings('實習課：一C及三D').meetings.map(({ label }) => label)).toEqual(['實習 一C', '實習 三D']);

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
    expect(info.chips.some((c) => c.kind === 'good' && c.label === NO_EXAM_LABEL)).toBe(true);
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

  test('detects exam courses and extracts percentages without the no-exam chip', () => {
    const s = baseSyllabus({
      grading: '期中考 40%\n期末考 50%\n課堂出席 10%',
    });
    const info = extractSyllabusInsights(s);
    expect(info.hasExam).toBe('yes');
    expect(info.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);
    expect(info.chips.some((c) => c.kind === 'neutral' && c.label.includes('考試 90%'))).toBe(true);
  });

  test('never marks placeholder syllabi or courses with official unified exams as having no exam', () => {
    const placeholder = extractSyllabusInsights(baseSyllabus({
      description: 'Please see the attached syllabus',
      grading: 'Please see the attached syllabus',
    }));
    expect(placeholder.hasExam).toBe('unknown');
    expect(placeholder.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);

    const official = extractOfficialInsights(makeCourse({
      restrictionText: '115.12.19(六)上午舉行期末會考',
    }));
    const merged = mergeCourseInsights(official, { ...placeholder, hasExam: 'none', chips: [{ label: NO_EXAM_LABEL, kind: 'good' }] });
    expect(merged.hasExam).toBe('yes');
    expect(merged.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);
  });

  test('does not misread "No exam grades are dropped", 筆試, or weekly exams as having no exam, and truncates English cleanly', () => {
    const prog = extractSyllabusInsights(baseSyllabus({
      description: 'First programming course for MIS majors, designed for students with little or no programming experience.',
      grading: 'All exams heavily reflect the labs and assignments. No exam grades are dropped.',
      weekly: [{ week: 7, topic: 'Exam 1' }, { week: 12, topic: 'Exam 2' }],
    }));
    expect(prog.hasExam).toBe('yes');
    expect(prog.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);
    expect(prog.summaryText).not.toMatch(/programmi$/);

    const written = extractSyllabusInsights(baseSyllabus({
      grading: '筆試:25% 小組報告:25% 期末作業:25% 平時成績:25%',
    }));
    expect(written.hasExam).toBe('yes');
    expect(written.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);

    const essayExam = extractSyllabusInsights(baseSyllabus({
      grading: '一、期中評量 50%。二、期末評量 50%。採申論題的形式測試同學。',
    }));
    expect(essayExam.hasExam).toBe('yes');
    expect(essayExam.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);

    // Partial no-exam ("無期中考，期末考 50%") MUST remain hasExam: 'yes'
    const partialNoExam = extractSyllabusInsights(baseSyllabus({
      grading: '無期中考\n期末考 50%\n報告 50%',
    }));
    expect(partialNoExam.hasExam).toBe('yes');
    expect(partialNoExam.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);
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
    // 「不分組」不再當標籤：課綱沒提到分組的課太多，標了反而像其他課都要分組
    expect(solo.chips.some((c) => c.label.includes('不分組'))).toBe(false);
  });

  test('returns unknown exam state when grading is empty', () => {
    const info = extractSyllabusInsights(baseSyllabus({ grading: '' }));
    expect(info.hasExam).toBe('unknown');
    expect(info.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(false);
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
      { label: NO_EXAM_LABEL, kind: 'good' },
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
    expect(merged.chips.some((c) => c.label === NO_EXAM_LABEL)).toBe(true);
    expect(merged.summaryText.length).toBeGreaterThan(0);
  });
});

// 題目取自 115-2 公開課綱的評分短句（兩批人工標記 proposal/重做評估/名額資料/gold*-out.json），只留判斷要用的字。
describe('hasExam：有考試、沒寫到、不確定', () => {
  const syllabus = (grading: string, rest: Partial<SyllabusEntry> = {}): SyllabusEntry => ({
    code: '900001001', title: '合成課程', description: '', objectives: '', grading, prerequisite: '', weekly: [], weeklyText: '', hash: 'h', ...rest,
  });
  const verdict = (grading: string, rest: Partial<SyllabusEntry> = {}) => extractSyllabusInsights(syllabus(grading, rest)).hasExam;

  // 115-2 真實課綱的寫法：整理課綱時交叉比對抓到的。
  test('一句話把期中、期末和筆試一起否定，不算有考試', () => {
    expect(verdict('1.本課程沒有期中期末考\n2.四次平時作業 80%\n3.出席狀況與上課問答 20%')).toBe('none');
    expect(verdict('本課程不安排期中考、期末考或任何筆試，成績完全依兩項書面作業評定：\n期中文獻回顧報告 40%\n期末研究計畫 60%')).toBe('none');
    expect(verdict('沒有期中\n期末考 50%\n報告 50%')).toBe('yes');
    expect(verdict('無期中考 期末考 50%\n報告 50%')).toBe('yes');
  });

  test('「平常考」就是小考', () => {
    expect(verdict('1. 平常考6~8次：50%\n2. 口頭報告：20%\n3. 書面小組報告：30%')).toBe('yes');
    expect(verdict('報告 100%（平常考量出席）')).toBe('none');
  });

  test.each([
    ['期中考50%\n期末考50%'],
    ['學期測驗:30%\n學期展演作品:70%'],
    ['1. Quizzes: 20%\n2. Midterm: 30%\n3. Final: 50%'],
    ['出席 60%\n期中測試 40%'],
    ['術科測驗 50%\n出席 50%'],
    ['站姿平衡測試 20%\n出席 80%'],
    ['三次隨堂抽考 15%\n報告 85%'],
    ['平時成績30% (包含出席、小考、作業)\n報告 70%'],
    ['Tests (2 exams) 40%\nHomework 60%'],
    ['Pop Quizzes (8 times) 40%\nEssay 60%'],
  ])('grading %j → yes', (grading) => {
    expect(verdict(grading)).toBe('yes');
  });

  test.each([
    ['俄文', '50% (экзамен)\n50% домашние задания'],
    ['韓文', '중간고사 30%\n출석 70%'],
    ['韓文', '시험 20%\n과제 80%'],
    ['日文', '中間テスト 40%\n期末テスト 60%'],
    ['日文', '中間試験25%\n期末試験25%\n平常点50%'],
    ['法文', 'Examen final 40%\nParticipation 60%'],
    ['德文', 'Klausur 50%\nMitarbeit 50%'],
    ['德文', 'Mündliche Prüfung 50%\nMitarbeit 50%'],
    ['西文', 'EXAMEN FINAL 40%\nTareas 60%'],
    ['西文', 'Dos exámenes 40%\nTareas 60%'],
    ['阿拉伯文', 'امتحان نهائي 50%\nواجبات 50%'],
    ['土耳其文', 'Dönem sonu sınavı 60%\nÖdev 40%'],
    ['越南文', 'Kiểm tra giữa kỳ 40%\nBài tập 60%'],
    ['越南文', 'Thi cuối kỳ 60%\nBài tập 40%'],
  ])('reads exam words in %s: %j', (_language, grading) => {
    expect(verdict(grading)).toBe('yes');
  });

  test.each([
    ['課堂出席30%\n課堂表現10%\n期末報告60%'],
    ['規劃小型專案 40%\n專案製作成果 50%\n上課討論與表現 10%'],
    ['Midterm Presentation 30%\nFinal Paper 50%\nParticipation 20%'],
    ['出席 40%\n報告 60%\n缺課三次者扣考。'],
    ['出席 40%\n期末報告 60%\n本課程不考試。'],
    ['討論 40%\n期末報告 60%\nNo midterm or final exam.'],
    ['討論 40%\n期末報告 60%\n沒有期中考與期末考'],
    ['作業 40%\n軟體測試報告 60%'],
  ])('grading adds up and never mentions an exam: %j → none', (grading) => {
    expect(verdict(grading)).toBe('none');
  });

  const NO_EXAM_GRADING = '出席 40%\n期末報告 60%';
  test.each([
    ['每週進度', { weekly: [{ week: 8, topic: '期中考' }] }],
    ['每週進度的外文', { weekly: [{ week: 8, topic: '중간고사' }] }],
    ['進度的整段文字', { weeklyText: '第 9 週 隨堂測驗' }],
    ['介紹', { description: '每次上課會有小考。' }],
    ['目標', { objectives: '能通過期末的體能測試' }],
    ['目標（英文）', { objectives: 'Students will take a short quiz every week.' }],
  ] as [string, Partial<SyllabusEntry>][])('an exam mentioned only in %s → unknown, not none', (_where, rest) => {
    expect(verdict(NO_EXAM_GRADING, rest)).toBe('unknown');
  });

  test.each([
    ['出席 40%\n期末報告 60%\n成績說明：會視抽考結果調整。', 'yes'],
    ['出席 40%\n期末報告 60%\n測試結果列入參考。', 'unknown'],
  ])('an exam mentioned in the grading notes %j → %s', (grading, expected) => {
    expect(verdict(grading)).toBe(expected);
  });

  test.each([
    ['期中評量 50%\n期末評量 50%'],
    ['Midterm 40%\nFinal 60%'],
    ['出席 40%\n報告 30%'],
    ['依參與活動的表現評分'],
    ['Участие 40%\nДомашние задания и проекты 60%'],
    [''],
  ])('unclear grading %j → unknown', (grading) => {
    expect(verdict(grading)).toBe('unknown');
  });

  test('an exam week in the school calendar or an exam-themed topic is not an exam', () => {
    expect(verdict(NO_EXAM_GRADING, { weekly: [{ week: 8, topic: '期中考週' }, { week: 9, topic: '國家考試制度' }] })).toBe('none');
    expect(verdict(NO_EXAM_GRADING, { objectives: '介紹心理測驗的編製與軟體測試、hypothesis testing 與 t-test' })).toBe('none');
    // 編號黏在後面也要認得；進度只寫 Midterm 看不出是考試還是報告，不能說沒寫到。
    expect(verdict('Homework 25%\nExamination1 20%\nExamination2 20%\nFinal Report 35%')).toBe('yes');
    expect(verdict(NO_EXAM_GRADING, { weekly: [{ week: 8, topic: 'Midterm' }] })).toBe('unknown');
    expect(verdict(NO_EXAM_GRADING, { weekly: [{ week: 8, topic: 'Midterm Presentation' }] })).toBe('none');
    expect(verdict(NO_EXAM_GRADING, { weekly: [{ week: 5, topic: '原型與測試' }, { week: 6, topic: '新藥與臨床試驗' }], description: '設計思考：Prototype / Test' })).toBe('none');
  });

  test('says 課綱沒寫到考試 instead of promising there is no exam', () => {
    const chips = extractSyllabusInsights(syllabus(NO_EXAM_GRADING)).chips.map(({ label }) => label);
    expect(NO_EXAM_LABEL).toBe('課綱沒寫到考試');
    expect(chips).toContain('課綱沒寫到考試');
    expect(chips).not.toContain('沒有考試');
  });
});

describe('gradingTotalOk：百分比加起來對了才顯示數字', () => {
  const info = (grading: string) => extractSyllabusInsights({
    code: '900001001', title: '合成課程', description: '', objectives: '', grading, prerequisite: '', weekly: [], weeklyText: '', hash: 'h',
  });

  test.each([
    ['期中考 40%\n期末考 50%\n出席 10%', true],
    ['期中考 40%\n期末考 50%\n出席 5%', true],
    ['筆試:25% 小組報告:25% 期末作業:25% 平時成績:25%', true],
    ['期中考 50%\n報告 50%\n合計 100%', true],
    ['期中考 40%\n出席 10%', false],
    ['考試 60%\n期中考 30%\n期末考 30%\n報告 40%', false],
    ['依課堂表現評分', false],
    ['', false],
  ])('%j → %s', (grading, ok) => {
    expect(info(grading).gradingTotalOk).toBe(ok);
  });

  test('hides every percentage when the total is off, but keeps what is graded', () => {
    const off = info('期中考 40%\n報告 80%\n出席 10%');
    expect(off.gradingTotalOk).toBe(false);
    expect(off.chips.map(({ label }) => label).join()).not.toContain('%');
    expect(off.chips.map(({ label }) => label)).toContain('有考試');
    expect(off.gradingItems.map(({ label }) => label)).toEqual(['考試', '報告／作業', '出席／參與']);
    expect(off.gradingItems.every(({ weight }) => weight === undefined)).toBe(true);
  });

  test('one line with several items is split into one item each', () => {
    const items = info('筆試:25% 小組報告:25% 期末作業:25% 平時成績:25%').gradingItems;
    expect(items.map(({ label, weight }) => `${label} ${weight}`)).toEqual(['考試 25%', '報告／作業 25%', '期末作業 25%', '平時成績 25%']);
  });

  test('is carried over to the merged insights', () => {
    const official = extractOfficialInsights(makeCourse());
    expect(mergeCourseInsights(official, info('期中考 50%\n報告 50%')).gradingTotalOk).toBe(true);
    expect(mergeCourseInsights(official).gradingTotalOk).toBe(false);
  });
});

// 備註都是 115-1、115-2 官方開課資料裡的寫法。
describe('selfRegistrationBlock：整門課不讓學生自己登記', () => {
  test.each([
    ['歐盟學程課號，僅限歐盟學程學生修課，不開放登記選課，只開放加簽。', '這門只收加簽'],
    ['碩士班群修，博士班選修。本課程僅開放加簽階段辦理加簽，請有意修課同學來信說明修課動機。', '這門只收加簽'],
    ['英文授課/不開放線上遞補，僅開放教師手動加簽。/請學生避免重複修習。', '這門只收加簽'],
    ['本課程不開放線上加選，以加簽方式選課', '這門只收加簽'],
    ['本課程為專題研究，須先自行找本系專題指導老師，並填寫專題指導同意書辦理人工加簽。', '這門只收加簽'],
    ['本課程不開放系統選課，僅接受修習「商事法總論與公司法」課程之同學加簽。開學後由助教統一加簽。', '這門只收加簽'],
    ['本課程不開放選課，欲修習同學第一堂務必出席，加簽方式請見授課大綱。', '這門只收加簽'],
    ['採報名徵選制，不開放選課，報名時間12/18至12/27。', '這門要先報名，不能自己登記'],
    ['本課程採徵選制，已完成徵選作業，故不開放選課。', '這門不開放自己登記'],
    ['因其特殊屬性，將依開課/選課日程表進行選課名單之灌檔分派，不開放加選。', '這門由系上幫你加，不能自己登記'],
    ['寒假移地教學課程，由系辦公室灌檔選課。', '這門由系上幫你加，不能自己登記'],
    ['碩博選。同學如擬選修，經授課老師同意後，交由本所統一加選。', '這門由系上幫你加，不能自己登記'],
    ['考過後之次學期由系辦登錄選課，亦可提出證明至系辦登記選課。', '這門由系上幫你加，不能自己登記'],
    ['2.本課不開放自行選課，由專班辦公室輸入選課名單。', '這門由系上幫你加，不能自己登記'],
    ['不開放線上選課，有意修課者請mail詢問授課教師', '這門不開放自己登記'],
    ['選課名單由任課教師篩選，不開放線上選課；欲選課者，第一次上課務必到課。', '這門不開放自己登記'],
    ['此課程為寒假海外移地教學課程，採分派，不開放選修。', '這門由系上幫你加，不能自己登記'],
    ['本課程屬認證課程，不開放自由選課。', '這門不開放自己登記'],
    ['2.不開放電腦選課，僅限運動學程學生修習，第一堂課務必出席。', '這門不開放自己登記'],
    ['請詳參課程大綱之選課條件(以審核灌檔方式選課，不開放自行選課)', '這門由系上幫你加，不能自己登記'],
  ])('%s → %s', (note, reason) => {
    expect(selfRegistrationBlock(note)).toBe(reason);
  });

  test.each([
    [''],
    ['本課程不開放加簽。'],
    ['不開放人工加簽，請依選課系統進行選課及遞補。現場或來信詢問加簽者，恕不受理。'],
    ['選課一律透過系統，不開放遞補，也不開放加簽。'],
    ['選課一律透過選課系統，不開放遞補，開放加簽。'],
    ['法律系不開放加選。'],
    ['本課程不開放會計系學生選課，擋修審計學（一）。'],
    ['會計系學生不開放選課。'],
    ['不開放外系生修讀，需先修國際關係。'],
    ['本課程為原專班學生選修課，不開放非原專班學生修課'],
    ['不開放同時修習電腦動畫'],
    ['3.需於本校選課，不開放跨校選課'],
    ['僅開放5位加簽名額，須出席首次上課並抽籤決定。'],
    ['僅開放第一堂出席同學加簽，學生總人數不超過120位'],
    ['只加簽10名，第一週必須要到課'],
    ['碩一導師擔任授課教師。外所同學如需加簽，經授課老師同意後，交由本所統一加選。'],
    ['不分系大一學生由系所分派，其他學生需自行選課'],
    ['※請有報名遊學的學生自行於系統中選課。'],
    ['此為人文創新學程專屬課號，初選僅開放學程生選修，加退選開放全校同學選修'],
    ['選課前需取得授課教師同意'],
    ['開放加簽'],
    ['選讀「商事法總論與公司法」課程者，必須同時選讀「公司法案例研習（一）」，公司法案例研習（一）課程於開學後，依照商事法總論與公司法課程選課名單由助教統一加簽。'],
  ])('does not block: %s', (note) => {
    expect(selfRegistrationBlock(note)).toBeNull();
  });

  test('the course card warns about it', () => {
    const labels = (note: string) => extractOfficialInsights(makeCourse({ restrictionText: note })).chips.map(({ label }) => label);
    expect(labels('不開放登記選課，只開放加簽。')).toContain('只收加簽');
    expect(labels('本課程不開放選課')).toContain('不能自己登記');
    expect(labels('本課程不開放加簽')).not.toContain('不能自己登記');
  });
});
