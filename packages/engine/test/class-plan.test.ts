import { describe, expect, test } from 'vitest';
import { searchCourses } from '../src/catalog.ts';
import { rowToCourse, type Course } from '../src/official/course.ts';
import {
  autoEnrollInfo,
  autoEnrollReason,
  chooseSections,
  classNoteMatch,
  classOptions,
  classRequiredCourses,
  classUnitMatch,
  formatClassName,
  freeStretch,
  isAutoEnrolledForStudent,
  offeredClassName,
  parseClassName,
  resolveClassName,
  rolloverHint,
  suggestSectionSwap,
} from '../src/schedule/classPlan.ts';
import { toScheduleCourse } from '../src/schedule/catalog.ts';
import { addCourse, findConflicts, type ScheduleCourse, type ScheduleEntry } from '../src/schedule/selection.ts';
import { officialRow, TERM } from './fixtures/synthetic/official-rows.ts';

const make = (overrides: Record<string, unknown>): Course => {
  const { course } = rowToCourse(officialRow(overrides), TERM);
  if (!course) throw new Error('row rejected');
  return course;
};
const entry = (course: Course | ScheduleCourse): ScheduleEntry => {
  const scheduled = 'official' in course && 'term' in course ? toScheduleCourse(course as Course) : course as ScheduleCourse;
  return { course: scheduled, item: addCourse([], scheduled)[0]! };
};
const keyOf = (course: Course) => toScheduleCourse(course).key;

// 形狀照 115-1 快照：資訊二四門必修各一班（其中一門時間未定）、資管二三科各兩班、會計二分甲乙班、經濟系必修只寫系。
const catalog = [
  make({ subNum: '703007001', subNam: '離散數學', subGde: '資訊二', subTime: '二234' }),
  make({ subNum: '703008001', subNam: '資料結構', subGde: '資訊二', subTime: '四234' }),
  make({ subNum: '703017001', subNam: '機率論', subGde: '資訊二', subTime: '三D56' }),
  make({ subNum: '703056001', subNam: '程式能力檢定', subGde: '資訊二', subTime: '未定或彈性' }),
  make({ subNum: '703813001', subNam: '人工智慧導論', subGde: '資訊二', subTime: '一D56', subKind: '選修' }),
  make({ subNum: '306009001', subNam: '系統分析與設計', subGde: '資管二甲資管二乙', subTime: '二D56' }),
  make({ subNum: '306009011', subNam: '系統分析與設計', subGde: '資管二甲資管二乙', subTime: '五D56' }),
  make({ subNum: '306013001', subNam: '資料結構', subGde: '資管二甲資管二乙', subTime: '四234' }),
  make({ subNum: '306013011', subNam: '資料結構', subGde: '資管二甲資管二乙', subTime: '四D56' }),
  make({ subNum: '306047001', subNam: '資訊管理', subGde: '資管二甲資管二乙', subTime: '二234' }),
  make({ subNum: '306047011', subNam: '資訊管理', subGde: '資管二甲資管二乙', subTime: '三234' }),
  make({ subNum: '303013001', subNam: '稅務法規', subGde: '會計二甲', subTime: '三D56' }),
  make({ subNum: '303013011', subNam: '稅務法規', subGde: '會計二乙', subTime: '四D56' }),
  make({ subNum: '000356001', subNam: '個體經濟學', subGde: '經濟系', subTime: '一234' }),
  make({ subNum: '000357001', subNam: '總體經濟學', subGde: '經濟系', subTime: '三234' }),
  make({ subNum: '000358001', subNam: '經濟數學（一）', subGde: '經濟二', subTime: '五234' }),
  make({ subNum: '258901001', subNam: '計量經濟學', subGde: '經濟碩一', subTime: '二D56', gdeType: '碩士班' }),
];

describe('parseClassName / formatClassName', () => {
  test('reads the short official form with an optional class letter', () => {
    expect(parseClassName('資訊二')).toEqual({ department: '資訊', grade: '二', section: '' });
    expect(parseClassName('會計二甲')).toEqual({ department: '會計', grade: '二', section: '甲' });
    expect(formatClassName({ department: '會計', grade: '二', section: '甲' })).toBe('會計二甲');
  });

  test('accepts the long form students type', () => {
    expect(parseClassName('資訊系 二年級')).toEqual({ department: '資訊', grade: '二', section: '' });
    expect(parseClassName('會計系二年級甲班')).toEqual({ department: '會計', grade: '二', section: '甲' });
  });

  test('rejects graduate classes and text without a year', () => {
    expect(parseClassName('經濟碩一')).toBeNull();
    expect(parseClassName('經濟系')).toBeNull();
    expect(parseClassName('')).toBeNull();
  });

  test('the long form never turns a graduate or in-service programme into an undergraduate class', () => {
    ['法律碩士一年級', '法律碩士班一年級', '碩專一年級', 'EMBA一年級', '資訊博士班二年級', 'EMBA一'].forEach((text) => {
      expect(parseClassName(text), text).toBeNull();
    });
  });

  test('the long form drops 科學系／學系／系 and reads 大一 as 一年級', () => {
    expect(parseClassName('資訊科學系二年級')).toEqual({ department: '資訊', grade: '二', section: '' });
    expect(parseClassName('會計學系二年級甲班')).toEqual({ department: '會計', grade: '二', section: '甲' });
    expect(parseClassName('哲學系二年級')).toEqual({ department: '哲學', grade: '二', section: '' });
    expect(parseClassName('資訊大一')).toEqual({ department: '資訊', grade: '一', section: '' });
  });

  test('language tracks: the stored value, the official abbreviation and the long form all read the same class', () => {
    const french = { department: '歐文學', grade: '法二', section: '' };
    expect(parseClassName('歐文學法二')).toEqual(french);
    expect(parseClassName('歐文法二')).toEqual(french);
    expect(parseClassName('東南亞語越一')).toEqual({ department: '東南亞語', grade: '越一', section: '' });
    expect(parseClassName('東南越一')).toEqual({ department: '東南亞語', grade: '越一', section: '' });
  });

  test('地政 tracks (土管／土資／土測) are kept as the section', () => {
    expect(parseClassName('地政二土管')).toEqual({ department: '地政', grade: '二', section: '土管' });
    expect(parseClassName('地二土測')).toEqual({ department: '地政', grade: '二', section: '土測' });
    expect(formatClassName({ department: '地政', grade: '二', section: '土資' })).toBe('地政二土資');
  });
});

// 語別與地政分組：形狀照 115-1 快照（歐文法二、東南越一、地二土管地二土資地二土測）。
const tracked = [
  make({ subNum: '561001001', subNam: '法語語法（二）', subGde: '歐文法二', subTime: '一234' }),
  make({ subNum: '565001001', subNam: '越南語（一）', subGde: '東南越一', subTime: '二234' }),
  make({ subNum: '207094001', subNam: '土地法（一）', subGde: '地二土管地二土資地二土測', subTime: '三234' }),
  make({ subNum: '207004001', subNam: '土地經濟學', subGde: '地二土管地二土資', subTime: '二D56' }),
  make({ subNum: '207054001', subNam: '大地測量學', subGde: '地二土測', subTime: '三D56' }),
  make({ subNum: '207071001', subNam: '都市土地使用計畫', subGde: '地二土資', subTime: '二34' }),
  make({ subNum: '207120001', subNam: '地政講座', subGde: '地政二', subTime: '五234' }),
];

describe('language tracks and 地政 tracks', () => {
  test('every option reads back as the same class, and finds the same required courses', () => {
    const options = classOptions(tracked);
    expect(options.map(({ value }) => value)).toEqual(expect.arrayContaining(['歐文學法二', '東南亞語越一', '地政二', '地政二土管', '地政二土資', '地政二土測']));
    options.forEach((option) => {
      const parsed = parseClassName(option.value);
      expect(parsed, option.value).toEqual({ department: option.department, grade: option.grade, section: option.section });
      expect(formatClassName(parsed!)).toBe(option.value);
    });
    expect(classRequiredCourses(tracked, parseClassName('歐文學法二')!).required.map(({ title }) => title)).toEqual(['法語語法（二）']);
    expect(classRequiredCourses(tracked, parseClassName('東南亞語越一')!).required.map(({ title }) => title)).toEqual(['越南語（一）']);
  });

  test('a 地政 track is labelled as 組', () => {
    expect(classOptions(tracked).find(({ value }) => value === '地政二土管')?.label).toBe('地政 二年級土管組');
  });

  test('地政二 without a track: courses for all three tracks are required, single-track courses are only "maybe"', () => {
    const { required, maybe } = classRequiredCourses(tracked, parseClassName('地政二')!);
    expect(required.map(({ title }) => title)).toEqual(['土地法（一）', '地政講座']);
    expect(maybe.map(({ title }) => title)).toEqual(['土地經濟學', '大地測量學', '都市土地使用計畫']);
  });

  test('地政二土管: its own track plus the shared courses; other tracks are left out', () => {
    const { required, maybe } = classRequiredCourses(tracked, parseClassName('地政二土管')!);
    expect(required.map(({ title }) => title)).toEqual(['土地法（一）', '土地經濟學', '地政講座']);
    expect(maybe).toEqual([]);
  });
});

describe('classOptions', () => {
  test('lists undergraduate classes from the official 開課班級, with class letters when the data splits them', () => {
    const values = classOptions(catalog).map(({ value }) => value);
    expect(values).toEqual(expect.arrayContaining(['資訊二', '資管二', '資管二甲', '資管二乙', '會計二', '會計二甲', '會計二乙', '經濟二']));
    expect(values).not.toContain('經濟碩一');
    expect(new Set(values).size).toBe(values.length);
  });

  test('labels use the department name and the year in words', () => {
    const option = classOptions(catalog).find(({ value }) => value === '會計二甲');
    expect(option?.label).toBe('會計 二年級甲班');
  });
});

describe('offeredClassName', () => {
  const options = classOptions([...catalog, ...tracked]);

  test('returns the option value for any form of a class that is offered', () => {
    expect(offeredClassName('會計系二年級甲班', options)).toBe('會計二甲');
    expect(offeredClassName('歐文法二', options)).toBe('歐文學法二');
    expect(offeredClassName('地二土管', options)).toBe('地政二土管');
  });

  test('a section the catalog does not split falls back to the class without it', () => {
    expect(offeredClassName('資訊二乙', options)).toBe('資訊二');
  });

  test('graduate classes, unknown classes and made-up names give undefined', () => {
    ['資科碩一', '哲學三', '法律碩士一年級', '資訊科學系九年級', ''].forEach((text) => expect(offeredClassName(text, options), text).toBeUndefined());
  });

  // 2026-11-18 起：同一個系有任何年級就列出四個年級，所以經濟三（資料只有經濟二）現在對得到。
  test('a year the data does not name is still offered when the department has other years', () => {
    expect(offeredClassName('經濟三', options)).toBe('經濟三');
  });
});

describe('classRequiredCourses', () => {
  test('資訊二: the four official 必修 of that class, not its electives', () => {
    const { required, maybe } = classRequiredCourses(catalog, parseClassName('資訊二')!);
    expect(required.map(({ title }) => title)).toEqual(['離散數學', '資料結構', '機率論', '程式能力檢定']);
    expect(required.every(({ courses }) => courses.length === 1)).toBe(true);
    expect(maybe).toEqual([]);
  });

  test('資管二: three subjects, each with both sections grouped together', () => {
    const { required } = classRequiredCourses(catalog, parseClassName('資管二')!);
    expect(required.map(({ title, courses }) => [title, courses.map(({ code }) => code)])).toEqual([
      ['系統分析與設計', ['306009001', '306009011']],
      ['資料結構', ['306013001', '306013011']],
      ['資訊管理', ['306047001', '306047011']],
    ]);
  });

  test('會計二甲 only gets the 甲 section; 會計二 (no letter) gets both', () => {
    expect(classRequiredCourses(catalog, parseClassName('會計二甲')!).required[0]!.courses.map(({ code }) => code)).toEqual(['303013001']);
    expect(classRequiredCourses(catalog, parseClassName('會計二')!).required[0]!.courses.map(({ code }) => code)).toEqual(['303013001', '303013011']);
  });

  test('經濟二: courses whose 開課班級 names only the department go to "maybe", never "required"', () => {
    const { required, maybe } = classRequiredCourses(catalog, parseClassName('經濟二')!);
    expect(required.map(({ title }) => title)).toEqual(['經濟數學（一）']);
    expect(maybe.map(({ title }) => title)).toEqual(['個體經濟學', '總體經濟學']);
  });
});

describe('chooseSections', () => {
  const groupsFor = (className: string) => classRequiredCourses(catalog, parseClassName(className)!).required
    .map(({ id, courses }) => ({ id, options: courses.map(toScheduleCourse) }));

  test('picks one section per subject with no clash among them or with the timetable', () => {
    // 已排一門週二 234 的課：資訊管理只能選週三那班，系統分析選哪班都可以。
    const fixed = [entry(make({ subNum: '900001001', subNam: '已排的課', subGde: '合成系', subTime: '二234' }))];
    const result = chooseSections(groupsFor('資管二'), fixed, {});
    expect(result.unplaced).toEqual([]);
    expect(result.truncated).toBe(false);
    const picked = result.picks.map(({ key }) => key.split(':')[1]);
    expect(picked).toContain('306047011');
    const entries = [...fixed, ...result.picks.map(({ key }) => entry(catalog.find((course) => keyOf(course) === key)!))];
    expect(findConflicts(entries)).toEqual([]);
  });

  test('avoids free days and early periods when another section fits', () => {
    const groups = [{
      id: 'stats',
      options: [
        toScheduleCourse(make({ subNum: '900201001', subNam: '統計學', subTime: '五234' })),
        toScheduleCourse(make({ subNum: '900201011', subNam: '統計學', subTime: '一12' })),
        toScheduleCourse(make({ subNum: '900201021', subNam: '統計學', subTime: '三D56' })),
      ],
    }];
    expect(chooseSections(groups, [], { freeDays: [5], noEarly: true }).picks[0]!.key).toBe('1151:900201021');
    // 沒有偏好時照第一個可行的班（依星期與時間排序，結果固定）。
    expect(chooseSections(groups, [], {}).picks[0]!.key).toBe('1151:900201011');
  });

  // 節次跳號的課（五2356 → 五23、五56）在同一天有兩段，仍然只占掉一個空堂日。
  test('two blocks on the same day cost one free day, not two', () => {
    const groups = [{ id: 'x', options: [
      make({ subNum: '900101001', subNam: '實習', subGde: '資訊二', subTime: '三12五12' }),
      make({ subNum: '900101011', subNam: '實習', subGde: '資訊二', subTime: '五2356' }),
    ].map(toScheduleCourse) }];
    expect(chooseSections(groups, [], { freeDays: [3, 5] }).picks.map(({ key }) => key.split(':')[1])).toEqual(['900101011']);
  });

  test('is deterministic', () => {
    const first = chooseSections(groupsFor('資管二'), [], { noEarly: true });
    const second = chooseSections(groupsFor('資管二'), [], { noEarly: true });
    expect(second).toEqual(first);
  });

  test('reports a subject it cannot place and which courses block it, instead of adding a clash', () => {
    const fixed = [entry(make({ subNum: '900001001', subNam: '已鎖的課', subGde: '合成系', subTime: '三D56' }))];
    const result = chooseSections(groupsFor('資訊二'), fixed, {});
    expect(result.picks.map(({ key }) => key.split(':')[1])).toEqual(['703007001', '703008001', '703056001']);
    expect(result.unplaced).toEqual([{ groupId: expect.stringContaining('703017'), clashesWith: ['1151:900001001'] }]);
  });

  test('when two required subjects only clash with each other, places one and reports the other', () => {
    const groups = [
      { id: 'a', options: [toScheduleCourse(make({ subNum: '900301001', subNam: '甲課', subTime: '二234' }))] },
      { id: 'b', options: [toScheduleCourse(make({ subNum: '900302001', subNam: '乙課', subTime: '二34' }))] },
    ];
    const result = chooseSections(groups, [], {});
    expect(result.picks).toEqual([{ groupId: 'a', key: '1151:900301001' }]);
    expect(result.unplaced).toEqual([{ groupId: 'b', clashesWith: ['1151:900301001'] }]);
  });

  test('is bounded: a huge search stops at the limit, says so, and still returns a clash-free choice', () => {
    const days = ['一', '二', '三', '四', '五'];
    const groups = Array.from({ length: 12 }, (_, index) => ({
      id: `g${index}`,
      // 每科 4 班，大多數組合都會衝堂，逼搜尋走很多步。
      options: days.slice(0, 4).map((day, section) => toScheduleCourse(make({
        subNum: `9${String(index).padStart(2, '0')}40${section}001`.slice(0, 9),
        subNam: `科目${index}`,
        subTime: `${days[(index + section) % 5]}${['1', '2', '3', '4', 'D', '5', '6', '7'][index % 8]}`,
      }))),
    }));
    const result = chooseSections(groups, [], { freeDays: [1, 2, 3], noEarly: true }, { limit: 200 });
    expect(result.explored).toBeLessThanOrEqual(200);
    expect(result.truncated).toBe(true);
    const chosen = result.picks.map(({ groupId, key }) => groups.find(({ id }) => id === groupId)!.options.find((option) => option.key === key)!);
    expect(findConflicts(chosen.map(entry))).toEqual([]);
    expect(result.picks.length + result.unplaced.length).toBe(12);
  });

  test('the default limit is a few thousand combinations', () => {
    const groups = Array.from({ length: 10 }, (_, index) => ({
      id: `g${index}`,
      options: ['一', '二', '三', '四'].map((day, section) => toScheduleCourse(make({ subNum: `91${index}50${section}001`.slice(0, 9), subNam: `科${index}`, subTime: `${day}${index % 2 ? '34' : '23'}` }))),
    }));
    const result = chooseSections(groups, [], { freeDays: [1] });
    expect(result.explored).toBeLessThanOrEqual(5000);
  });
});

describe('freeStretch', () => {
  const fixed = [
    entry(make({ subNum: '900001001', subNam: '早上的課', subTime: '一234' })),
    entry(make({ subNum: '900002001', subNam: '下午的課', subTime: '一67' })),
  ];

  test('extends the clicked free period to the whole run of free periods that day', () => {
    expect(freeStretch(fixed, 1, 'D')).toEqual({ day: 1, period: 'D', start: 730, end: 900, codes: ['C', 'D', '5'] });
  });

  test('an empty day is free from the first to the last period', () => {
    const stretch = freeStretch([], 3, '5');
    expect(stretch?.codes[0]).toBe('A');
    expect(stretch?.codes.at(-1)).toBe('H');
  });

  test('a period that already has a course is not free', () => {
    expect(freeStretch(fixed, 1, '3')).toBeNull();
  });
});

describe('searchCourses within a free stretch and outside free days', () => {
  const courses = [
    make({ subNum: '900401001', subNam: '剛好塞得下', subTime: '一C' }),
    make({ subNam: '跨出空堂', subNum: '900402001', subTime: '一D56' }),
    make({ subNam: '別天', subNum: '900403001', subTime: '二C' }),
    make({ subNam: '兩天上課', subNum: '900404001', subTime: '一D五34' }),
  ];
  const codes = (found: Course[]) => found.map(({ code }) => code);

  test('within keeps courses whose meeting that day touches the clicked period and stays inside the stretch', () => {
    const within = { day: 1, start: 730, end: 840, period: 'D' };
    expect(codes(searchCourses(courses, { within }))).toEqual(['900404001']);
    expect(codes(searchCourses(courses, { within: { ...within, period: 'C' } }))).toEqual(['900401001']);
  });

  test('excludeDays drops courses that meet on any of those days', () => {
    expect(codes(searchCourses(courses, { text: '', excludeDays: [5] }))).toEqual(['900401001', '900402001', '900403001']);
  });
});

describe('suggestSectionSwap', () => {
  const taiwan = make({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E' });
  const civilA = make({ subNum: '000603001', subNam: '民法概要', subTime: '三78' });
  const civilB = make({ subNum: '000603011', subNam: '民法概要', subTime: '一D56' });
  const civilC = make({ subNum: '000603021', subNam: '民法概要', subTime: '三E' });
  const all = [taiwan, civilA, civilB, civilC].map(toScheduleCourse);

  test('offers the first course in the given order that has a clash-free section', () => {
    const entries = [entry(taiwan), entry(civilA)];
    const swap = suggestSectionSwap(entries, [keyOf(civilA), keyOf(taiwan)], all);
    expect(swap).toEqual({ key: keyOf(civilA), sections: [expect.objectContaining({ key: keyOf(civilB) })] });
  });

  test('skips locked courses and returns null when nothing can move', () => {
    const locked = entry(civilA);
    locked.item.locked = true;
    expect(suggestSectionSwap([entry(taiwan), locked], [keyOf(civilA), keyOf(taiwan)], all)).toBeNull();
  });
});

// 2026-11-18 審查裁判用真實資料查到：經濟一、國貿一、金融一、財管一／二選不到。
// 原因：選單只收「有課明寫給那個年級」的系級，而這幾系低年級的必修開課班級只寫系名。
describe('classOptions fills in the years a department really has', () => {
  const rows = [
    make({ subNum: '900201001', subNam: '經濟學', subGde: '經濟系', subKind: '必修' }),
    make({ subNum: '900202001', subNam: '個體經濟學', subGde: '經濟二甲', subKind: '必修' }),
    make({ subNum: '900203001', subNam: '財務管理', subGde: '財管三', subKind: '必修' }),
    make({ subNum: '900204001', subNam: '史學方法', subGde: '歷史一', subKind: '必修' }),
    make({ subNum: '900205001', subNam: '傳播概論', subGde: '傳院一甲', subKind: '必修' }),
    make({ subNum: '900206001', subNam: '新聞採寫', subGde: '新聞三', subKind: '必修' }),
    make({ subNum: '900207001', subNam: '大學英文', subGde: '外文中心', subKind: '選修' }),
    make({ subNum: '900208001', subNam: '法文', subGde: '歐文法二', subKind: '必修' }),
  ];
  const values = classOptions(rows).map(({ value }) => value);

  test('a four-year department gets all four years even when only some are named this term', () => {
    expect(values).toEqual(expect.arrayContaining(['經濟一', '經濟二', '經濟三', '經濟四', '財管一', '財管二', '財管三', '財管四', '歷史一', '歷史四']));
  });

  test('class letters are only offered for the years the data splits', () => {
    expect(values).toContain('經濟二甲');
    expect(values).not.toContain('經濟一甲');
  });

  test('a filled-in year still shows the department courses as "maybe", so the list is not empty', () => {
    const list = classRequiredCourses(rows, parseClassName('經濟一')!);
    expect(list.required).toEqual([]);
    expect(list.maybe.map(({ title }) => title)).toEqual(['經濟學']);
  });

  // 傳播學院大一大二不分系（開課班級寫傳院一、傳院二），三年級才分新聞、廣告、廣電。
  test('傳院 only has years one and two; 新聞／廣告／廣電 only three and four', () => {
    expect(values).toEqual(expect.arrayContaining(['傳院一', '傳院二', '新聞三', '新聞四']));
    expect(values).not.toContain('傳院三');
    expect(values).not.toContain('新聞一');
    expect(values).not.toContain('新聞二');
  });

  test('a language track gets all four years of that language', () => {
    expect(values).toEqual(expect.arrayContaining(['歐文學法一', '歐文學法二', '歐文學法三', '歐文學法四']));
  });

  test('a unit with no class of its own (a centre) is still not a class', () => {
    expect(values.some((value) => value.startsWith('外文'))).toBe(false);
  });

  test('every filled-in option reads back as itself', () => {
    classOptions(rows).forEach((option) => expect(formatClassName(parseClassName(option.value)!), option.value).toBe(option.value));
  });
});

describe('parseClassName accepts the names students actually use', () => {
  test.each([
    ['資科二', '資訊二'],
    ['資訊科學系二年級', '資訊二'],
    ['企業管理學系一年級甲班', '企管一甲'],
    ['財務管理學系三年級', '財管三'],
    ['國際經營與貿易學系二年級', '國貿二'],
    ['風險管理與保險學系四年級', '風管四'],
    ['資訊管理學系二年級甲班', '資管二甲'],
    ['公共行政學系一年級', '公行一'],
    ['應用數學系三年級', '應數三'],
    ['阿語三', '阿文三'],
    ['阿拉伯語文學系三年級', '阿文三'],
    ['日語一', '日文一'],
    ['韓語二', '韓文二'],
    ['土語四', '土文四'],
    ['英語一甲', '英文一甲'],
    ['中國文學系二年級乙班', '中文二乙'],
    ['傳播學院一年級', '傳院一'],
    ['外交系一', '外交一'],
    ['心理系一', '心理一'],
    ['企管系一甲', '企管一甲'],
    ['會計系二甲', '會計二甲'],
    ['地政系二土管', '地政二土管'],
    ['資科系二', '資訊二'],
    ['經濟系大一', '經濟一'],
    ['歐文系法二', '歐文學法二'],
  ])('%s → %s', (typed, stored) => {
    expect(formatClassName(parseClassName(typed)!)).toBe(stored);
  });

  test('department-only or graduate strings with 系 still return null', () => {
    expect(parseClassName('法律系')).toBeNull();
    expect(parseClassName('法律系碩一')).toBeNull();
  });

  test('a name that is already the official short form is left alone', () => {
    expect(formatClassName(parseClassName('資訊二')!)).toBe('資訊二');
    expect(formatClassName(parseClassName('資管二')!)).toBe('資管二');
  });
});

// 2026-11-18 審查裁判查到：商學院大一的必修多由外系開，班級寫在官方備註裡（開課班級只寫開課的系），本班必修清單會漏。
// 真實資料的寫法：「財政一甲、企管一乙，實習課:一C」「會計系一年級及財政系一年級優先」「統計系一年級學生灌檔」「企管系二年級乙班優先」。
describe('classNoteMatch: the official note names the class', () => {
  const at = (text: string | undefined, name: string) => classNoteMatch(text, parseClassName(name)!);

  test('a short class list names each class, with its letter', () => {
    const note = '財政一甲、企管一乙，實習課:一C。本課程於期末舉行會考。';
    expect(at(note, '財政一甲')).toBe('named');
    expect(at(note, '企管一乙')).toBe('named');
    expect(at(note, '財政一乙')).toBeNull();
    expect(at(note, '企管一甲')).toBeNull();
    expect(at(note, '財政二甲')).toBeNull();
    expect(at(note, '會計一')).toBeNull();
  });

  test('a student who has not picked a letter still matches a note with one, and the other way round', () => {
    expect(at('財政一甲、企管一乙', '財政一')).toBe('named');
    expect(at('風管一，加簽規則請參照教學大綱', '風管一')).toBe('named');
  });

  test('reads the long form 「X系N年級」 and 「X系N年級乙班」', () => {
    expect(at('會計系一年級及財政系一年級優先。', '會計一')).toBe('named');
    expect(at('會計系一年級及財政系一年級優先。', '財政一甲')).toBe('named');
    expect(at('企管系二年級乙班優先', '企管二乙')).toBe('named');
    expect(at('企管系二年級乙班優先', '企管二甲')).toBeNull();
  });

  test('「灌檔」 in the same sentence means the department enrols the class itself', () => {
    const note = '實習課為四、78。統計系一年級學生灌檔；商院各系、地政系及其他系優先。';
    expect(at(note, '統計一')).toBe('enrolled');
    expect(at(note, '統計二')).toBeNull();
    expect(at('財一甲灌檔科目', '財政一甲')).toBeNull();
  });

  test('does not read a prohibition or an ordinary word as naming the class', () => {
    expect(at('資訊一不得選修本課程', '資訊一')).toBeNull();
    expect(at('統計二請勿選課', '統計二')).toBeNull();
    expect(at('本課程為資訊一般課程', '資訊一')).toBeNull();
    expect(at('', '資訊一')).toBeNull();
    expect(at(undefined, '資訊一')).toBeNull();
  });

  test('a department with no year is not enough', () => {
    expect(at('國貿系優先。', '國貿一')).toBeNull();
    expect(at('外交及資管系學生優先', '資管二')).toBeNull();
  });

  test('reads single-character commerce abbreviations with grade and section while ignoring ordinary words and exclusions', () => {
    expect(at('貿一甲、會一甲、風管系優先。115.12.19上午舉行會考，修課學生皆須參加，無法參加同學請勿修讀。', '國貿一甲')).toBe('named');
    expect(at('貿一甲、會一甲、風管系優先。', '會計一甲')).toBe('named');
    expect(at('貿一甲、會一甲、風管系優先。', '國貿一乙')).toBeNull();
    expect(at('貿一甲、會一甲、風管系優先。', '風管一')).toBeNull();
    expect(at('貿一乙、企一乙、外語學程優先。', '國貿一乙')).toBe('named');
    expect(at('貿一乙、企一乙、外語學程優先。', '企管一乙')).toBe('named');
    expect(at('企一甲優先，英語授課。', '企管一甲')).toBe('named');
    expect(at('統計系，會一乙優先。', '會計一乙')).toBe('named');
    expect(at('會二甲，擋修初會(一)、初會(二)，擋修者請勿選修，不簽同意修課單。', '會計二甲')).toBe('named');
    expect(at('先修經濟、初會一學年；英語授課，不開放加簽，企管二甲優先', '企管二甲')).toBe('named');
    expect(at('先修經濟、初會一學年', '會計一')).toBeNull();
    expect(at('本課程會議一小時，談企業一學期及貿易一般問題', '會計一')).toBeNull();
    expect(at('本課程會議一小時，談企業一學期及貿易一般問題', '企管一')).toBeNull();
    expect(at('本課程會議一小時，談企業一學期及貿易一般問題', '國貿一')).toBeNull();
    expect(at('由助教統一加簽，統一選課', '統計一')).toBeNull();
    expect(at('會一甲不得選修本課程', '會計一甲')).toBeNull();
    expect(at('企二乙請勿選課', '企管二乙')).toBeNull();
  });
});

describe('classRequiredCourses with classes named in the note', () => {
  const outside = [
    make({ subNum: '000314021', subNam: '初級會計學（一）', subGde: '會計系', subKind: '必修', subTime: '二234', note: '＠備註:財政一甲、企管一乙，實習課:一C' }),
    make({ subNum: '000314031', subNam: '初級會計學（一）', subGde: '會計系', subKind: '必修', subTime: '三234', note: '＠備註:風管一，加簽規則請參照教學大綱' }),
    make({ subNum: '000359011', subNam: '統計學（一）', subGde: '統計系', subKind: '必修', subTime: '二234', note: '＠備註:統計系一年級學生灌檔；商院各系優先' }),
    make({ subNum: '000359021', subNam: '統計學（一）', subGde: '統計系', subKind: '必修', subTime: '四234', note: '＠備註:會計系一年級學生灌檔' }),
    make({ subNum: '304004001', subNam: '線性代數', subGde: '統計一', subKind: '必修', subTime: '四D56' }),
    make({ subNum: '000603001', subNam: '民法概要', subGde: '法律系', subKind: '選修', subTime: '五234', note: '＠備註:會計系一年級及財政系一年級優先' }),
    make({ subNum: '205001001', subNam: '財政學', subGde: '財政系', subKind: '必修', subTime: '一234' }),
  ];
  const lists = (name: string) => {
    const { required, maybe, noted } = classRequiredCourses(outside, parseClassName(name)!);
    return { required: required.map(({ title }) => title), maybe: maybe.map(({ title }) => title), noted: noted.map(({ title }) => title) };
  };

  test('統計一: the section the department enrols is required, next to the class courses', () => {
    const { required } = classRequiredCourses(outside, parseClassName('統計一')!);
    expect(required.map(({ title }) => title).sort()).toEqual(['線性代數', '統計學（一）'].sort());
    expect(required.find(({ title }) => title === '統計學（一）')!.courses.map(({ code }) => code)).toEqual(['000359011']);
  });

  test('財政一甲: courses another department opens for the class are listed as "noted", not added on their own', () => {
    expect(lists('財政一甲')).toEqual({ required: [], maybe: ['財政學'], noted: ['初級會計學（一）', '民法概要'] });
    const { noted } = classRequiredCourses(outside, parseClassName('財政一甲')!);
    expect(noted[0]!.courses.map(({ code }) => code)).toEqual(['000314021']);
  });

  test('a class the notes do not mention gets nothing extra', () => {
    expect(lists('資訊二')).toEqual({ required: [], maybe: [], noted: [] });
  });

  test('the same subject is listed once: required wins over noted', () => {
    const both = [...outside, make({ subNum: '000359031', subNam: '統計學（一）', subGde: '統計系', subKind: '必修', subTime: '五234', note: '＠備註:統計一優先' })];
    const { required, noted } = classRequiredCourses(both, parseClassName('統計一')!);
    expect(required.map(({ title }) => title)).toContain('統計學（一）');
    expect(noted.map(({ title }) => title)).not.toContain('統計學（一）');
  });
});

// 上下轉檔：學校只替上學期有修的人放好。網站不知道他上學期有沒有修，所以連年級都對上才說「有修過就會自動放好」。
describe('autoEnrollInfo: rollover courses depend on last semester', () => {
  const rollover = (subGde: string, extra: Record<string, unknown> = {}) => toScheduleCourse(make({
    subNum: '000211012', subNam: '政治學', subGde, subKind: '必修', tranTpe: '上下轉檔', ...extra,
  }));

  test('no class set: the student has to register', () => {
    expect(autoEnrollInfo(rollover('政治系'), null)).toBeNull();
    expect(autoEnrollInfo(rollover('政治一'), null, { level: 'undergrad', year: 1 })).toBeNull();
    expect(autoEnrollInfo(rollover('統計碩一'), null, { level: 'graduate' })).toBeNull();
  });

  test('a class that only names the department, another year or another department does not count', () => {
    expect(autoEnrollInfo(rollover('政治系'), parseClassName('政治四')!)).toBeNull();
    expect(autoEnrollInfo(rollover('政治一'), parseClassName('政治四')!)).toBeNull();
    expect(autoEnrollInfo(rollover('政治一'), parseClassName('外交一')!)).toBeNull();
    expect(autoEnrollInfo(rollover(''), parseClassName('政治一')!)).toBeNull();
    expect(autoEnrollInfo(rollover('地二土資'), parseClassName('地政二')!)).toBeNull();
  });

  test('the same class and year: automatic only if they took the first half', () => {
    const expected = { reason: '上學期及格的話，學校會自動放好', conditional: true };
    expect(autoEnrollInfo(rollover('政治一'), parseClassName('政治一')!)).toEqual(expected);
    expect(autoEnrollInfo(rollover('財政三甲財政三乙財政四甲財政四乙'), parseClassName('財政三甲')!)).toEqual(expected);
    expect(autoEnrollReason(rollover('政治一'), parseClassName('政治一')!)).toBe(expected.reason);
  });

  test('courses the department really enrols are not conditional', () => {
    const enrolled = toScheduleCourse(make({ subNum: '303013001', subNam: '稅務法規', subGde: '會計二甲', tranTpe: '必修灌檔' }));
    const assigned = toScheduleCourse(make({ subNum: '303013011', subNam: '稅務法規', subGde: '會計二乙', tranTpe: '分派' }));
    const english = toScheduleCourse(make({ subNum: '032001011', subNam: '大學英文（二）', subGde: '外文中', tranTpe: '必修灌檔' }));
    expect(autoEnrollInfo(enrolled, parseClassName('會計二甲')!)).toEqual({ reason: '灌檔給會計二甲，不用登記', conditional: false });
    expect(autoEnrollInfo(assigned, parseClassName('會計二乙')!)?.conditional).toBe(false);
    expect(autoEnrollInfo(english, null, { level: 'undergrad', year: 1 })?.conditional).toBe(false);
  });

  test('isAutoEnrolledForStudent is only true when it is certain', () => {
    expect(isAutoEnrolledForStudent(rollover('政治一'), parseClassName('政治一')!)).toBe(false);
  });

  test('rolloverHint explains the rule for every rollover course, whoever is asking', () => {
    expect(rolloverHint(rollover('政治系'))).toBe('上學期及格的話，學校會先放好；沒修過或沒過要自己登記，可能要先申請');
    expect(rolloverHint(rollover('統計碩一'))).toBe('上學期及格的話，學校會先放好；沒修過或沒過要自己登記，可能要先申請');
    expect(rolloverHint(rollover('政治系', { tranTpe: '一般' }))).toBeNull();
    expect(rolloverHint({ ...rollover('政治系'), official: undefined } as unknown as ScheduleCourse)).toBeNull();
  });
});

// 115-2 的會計一不分甲乙：115-1 存了「會計一甲」的人要接得上。
describe('resolveClassName: a class letter this term does not split', () => {
  const options = ['會計一', '會計二', '會計二甲', '會計二乙', '地政二', '地政二土管'];

  test('keeps a class that is offered as it is', () => {
    expect(resolveClassName('會計二甲', options)).toBe('會計二甲');
    expect(resolveClassName('會計一', options)).toBe('會計一');
  });

  test('falls back to the same year without the letter', () => {
    expect(resolveClassName('會計一甲', options)).toBe('會計一');
    expect(resolveClassName('會計一乙', options)).toBe('會計一');
    expect(resolveClassName('地政二土資', options)).toBe('地政二');
  });

  test('never picks a letter for the student, another year, or a made-up class', () => {
    expect(resolveClassName('資管一', ['資管一甲', '資管一乙'])).toBeNull();
    expect(resolveClassName('資管一丙', ['資管一甲', '資管一乙'])).toBeNull();
    expect(resolveClassName('會計三甲', options)).toBeNull();
    expect(resolveClassName('', options)).toBeNull();
    expect(resolveClassName('統計碩一', options)).toBeNull();
  });

  test('a saved 會計一甲 still finds the undivided 會計一 courses', () => {
    const undivided = [
      make({ subNum: '303001002', subNam: '會計學（二）', subGde: '會計一', subTime: '二234' }),
      make({ subNum: '303001012', subNam: '會計學（二）', subGde: '會計二甲', subTime: '三234' }),
    ];
    const saved = parseClassName('會計一甲')!;
    expect(classUnitMatch('會計一', saved)).toBe('class');
    expect(classRequiredCourses(undivided, saved).required.map(({ courses }) => courses.map(({ code }) => code))).toEqual([['303001002']]);
  });
});

describe('autoEnrollReason & isAutoEnrolledForStudent (wishlist §4.3 / M7)', () => {
  // 分派的選修（資管三的「AI驅動軟體工程與開源實作」）只有系上挑的人才有，不能說全班都不用登記。
  test('an elective the department assigns is conditional; only an assigned required course is certain', () => {
    const className = parseClassName('資管三甲')!;
    const assigned = (subKind: string) => toScheduleCourse(make({ subNum: '306711001', subNam: '合成選修', subGde: '資管三甲資管三乙資管四甲資管四乙', subKind, tranTpe: '分派' }));
    expect(autoEnrollInfo(assigned('選修'), className)).toEqual({ reason: '系上可能會先幫你選上', conditional: true });
    expect(autoEnrollInfo(assigned('必修'), className)?.conditional).toBe(false);
  });

  test('recognizes 必修灌檔, 分派, 上下轉檔, and 大一大學英文', async () => {
    const mod = await import('../src/schedule/classPlan.ts');
    const mis1b = parseClassName('資管一乙')!;
    const assigned = toScheduleCourse(make({
      subNum: '000314071', subNam: '初級會計學（一）', subGde: '會計系', subKind: '必修', tranTpe: '分派',
      note: '＠備註:資管一乙，第一堂課請務必出席。',
    }));
    expect(mod.autoEnrollReason(assigned, mis1b, { level: 'undergrad', year: 1, className: '資管一乙' })).toContain('分派');
    expect(mod.isAutoEnrolledForStudent(assigned, mis1b, { level: 'undergrad', year: 1, className: '資管一乙' })).toBe(true);
    // Different class is NOT auto-enrolled for this assigned section
    expect(mod.isAutoEnrolledForStudent(assigned, parseClassName('企管一甲')!, { level: 'undergrad', year: 1, className: '企管一甲' })).toBe(false);

    const rollover = toScheduleCourse(make({
      subNum: '306050001', subNam: '程式設計二', subGde: '資管一乙', subKind: '必修', tranTpe: '上下轉檔',
    }));
    expect(mod.autoEnrollReason(rollover, mis1b, { level: 'undergrad', year: 1, className: '資管一乙' })).toBe('上學期及格的話，學校會自動放好');

    const english = toScheduleCourse(make({
      subNum: '032001011', subNam: '大學英文（一）', subGde: '外文中', subKind: '必修', tranTpe: '必修灌檔', lmtKind: '外文通識',
    }));
    expect(mod.autoEnrollReason(english, mis1b, { level: 'undergrad', year: 1, className: '資管一乙' })).toContain('外文中心');
    expect(mod.autoEnrollReason(english, parseClassName('資管二')!, { level: 'undergrad', year: 2, className: '資管二' })).toBeNull();
  });
});
