import { describe, expect, test } from 'vitest';
import snapshot from '../../../data/snapshots/1151/courses.json' with { type: 'json' };
import nextSnapshot from '../../../data/snapshots/1152/courses.json' with { type: 'json' };
import type { Course } from '../src/official/course.ts';
import { toScheduleCourse } from '../src/schedule/catalog.ts';
import { autoEnrollInfo, classOptions, classRequiredCourses, formatClassName, offeredClassName, parseClassName, resolveClassName } from '../src/schedule/classPlan.ts';

// 真實的 115-1 開課快照（公開的官方資料）：系級選單裡的每個值存起來再讀回來，都要是同一個系級。
const courses = snapshot as unknown as Course[];

describe('classOptions on the real snapshot', () => {
  const options = classOptions(courses);

  test('every value parses back to the same department, grade and section', () => {
    const broken = options.filter((option) => {
      const parsed = parseClassName(option.value);
      return !parsed || formatClassName(parsed) !== option.value
        || parsed.department !== option.department || parsed.grade !== option.grade || parsed.section !== option.section;
    });
    expect(broken.map(({ value }) => value)).toEqual([]);
  });

  test('the stored value finds the same required courses as the option itself', () => {
    options.forEach((option) => {
      const direct = classRequiredCourses(courses, option).required.map(({ id }) => id);
      expect(classRequiredCourses(courses, parseClassName(option.value)!).required.map(({ id }) => id), option.value).toEqual(direct);
    });
  });

  test('offers the 地政 tracks', () => {
    expect(options.map(({ value }) => value)).toEqual(expect.arrayContaining(['地政二土管', '地政二土資', '地政二土測']));
  });
});

// 2026-11-18：真實資料裡這幾個系級原本選不到（低年級必修的開課班級只寫系名）。
describe('classOptions on the real snapshot: every year of a four-year department', () => {
  const values = classOptions(courses).map(({ value }) => value);

  test('offers 經濟一、國貿一、金融一、財管一、財管二、歷史四', () => {
    expect(values).toEqual(expect.arrayContaining(['經濟一', '國貿一', '金融一', '財管一', '財管二', '歷史四']));
  });

  test('does not invent 新聞一 or 傳院三', () => {
    expect(values).not.toContain('新聞一');
    expect(values).not.toContain('廣告二');
    expect(values).not.toContain('傳院三');
  });

  test('資科二 is read as 資訊二, which is on the menu', () => {
    expect(values).toContain(formatClassName(parseClassName('資科二')!));
  });

  test('經濟一 is not shown an empty list: the department courses are offered as "maybe"', () => {
    const list = classRequiredCourses(courses, parseClassName('經濟一')!);
    expect(list.maybe.map(({ title }) => title)).toEqual(expect.arrayContaining(['經濟學']));
  });
});

// 2026-11-18：外系開、班級寫在官方備註裡的課（真實資料）。
describe('classes named in the official note, on the real snapshot', () => {
  const titles = (name: string) => {
    const { required, maybe, noted } = classRequiredCourses(courses, parseClassName(name)!);
    return { required: required.map(({ title }) => title), maybe: maybe.map(({ title }) => title), noted: noted.map(({ title }) => title) };
  };

  test('統計一 is required to take the 統計學（一） section its department enrols', () => {
    expect(titles('統計一').required).toEqual(expect.arrayContaining(['線性代數', '統計學（一）']));
  });

  test('財政一甲 is shown 初級會計學（一） and 民法概要, which other departments open for it', () => {
    expect(titles('財政一甲').noted).toEqual(expect.arrayContaining(['初級會計學（一）', '民法概要']));
  });

  test('財管一 and 會計一 get the statistics section enrolled for them', () => {
    expect(titles('財管一').required).toContain('統計學（一）');
    expect(titles('會計一').required).toContain('統計學（一）');
  });

  test('a note never puts a course in two lists', () => {
    // 用科目（代碼＋課名）比，不用課名：真實資料裡有同名但不同科目代碼的課。
    for (const option of classOptions(courses)) {
      const { required, maybe, noted } = classRequiredCourses(courses, option);
      const all = [...required, ...maybe, ...noted].map(({ id }) => id);
      expect(new Set(all).size, option.value).toBe(all.length);
    }
  });
});

// 商院單字系級簡稱（會一甲/乙、企一甲/乙、貿一甲/乙、會二甲/乙）救回 10 門商院共同必修，且不誤配財務管理（初會一學年）。
describe('single-character commerce abbreviations on the 115-1 snapshot', () => {
  const notedCodes = (name: string) => classRequiredCourses(courses, parseClassName(name)!).noted
    .flatMap(({ courses: groupCourses }) => groupCourses.map(({ code }) => code));

  test('resolves all 10 commerce shared required courses to their exact class sections', () => {
    expect(notedCodes('會計一甲')).toEqual(expect.arrayContaining(['000219521', '000314131']));
    expect(notedCodes('會計一甲')).not.toEqual(expect.arrayContaining(['000219531', '000219551', '000219571', '000314141', '000347041']));

    expect(notedCodes('會計一乙')).toEqual(expect.arrayContaining(['000219571', '000314141']));
    expect(notedCodes('會計一乙')).not.toEqual(expect.arrayContaining(['000219521', '000219531', '000219551', '000314131', '000347041']));

    expect(notedCodes('企管一甲')).toEqual(expect.arrayContaining(['000219551']));
    expect(notedCodes('企管一甲')).not.toEqual(expect.arrayContaining(['000219521', '000219531', '000219571']));

    expect(notedCodes('企管一乙')).toEqual(expect.arrayContaining(['000219531']));
    expect(notedCodes('企管一乙')).not.toEqual(expect.arrayContaining(['000219521', '000219551', '000219571']));

    expect(notedCodes('國貿一甲')).toEqual(expect.arrayContaining(['000219521']));
    expect(notedCodes('國貿一甲')).not.toEqual(expect.arrayContaining(['000219531', '000219551', '000219571']));

    expect(notedCodes('國貿一乙')).toEqual(expect.arrayContaining(['000219531']));
    expect(notedCodes('國貿一乙')).not.toEqual(expect.arrayContaining(['000219521', '000219551', '000219571']));

    expect(notedCodes('會計二甲')).toEqual(expect.arrayContaining(['000323021', '000337011']));
    expect(notedCodes('會計二甲')).not.toEqual(expect.arrayContaining(['000323041', '000337021']));

    expect(notedCodes('會計二乙')).toEqual(expect.arrayContaining(['000323041', '000337021']));
    expect(notedCodes('會計二乙')).not.toEqual(expect.arrayContaining(['000323021', '000337011']));
  });

  test('student-typed short forms with 系 map to real offered class options', () => {
    const options = classOptions(courses);
    expect(offeredClassName('外交系一', options)).toBe('外交一');
    expect(offeredClassName('心理系一', options)).toBe('心理一');
    expect(offeredClassName('企管系一甲', options)).toBe('企管一甲');
    expect(offeredClassName('會計系二甲', options)).toBe('會計二甲');
  });
});

// 115-2 換學期（2026-12-23）：會計一不再分甲乙，全學年課改成「上下轉檔」。
describe('moving from the 115-1 snapshot to 115-2', () => {
  const next = nextSnapshot as unknown as Course[];
  const nextValues = classOptions(next).map(({ value }) => value);

  test('every class a student could have saved in 115-1 still resolves to a 115-2 class', () => {
    const saved = classOptions(courses).map(({ value }) => value);
    expect(saved.filter((value) => !nextValues.includes(value))).toEqual(['會計一甲', '會計一乙']);
    expect(saved.filter((value) => resolveClassName(value, nextValues) === null)).toEqual([]);
    expect(resolveClassName('會計一甲', nextValues)).toBe('會計一');
  });

  test('a saved 會計一甲 gets the required courses of 會計一', () => {
    const ids = (name: string) => classRequiredCourses(next, parseClassName(name)!).required.map(({ id }) => id);
    expect(ids('會計一').length).toBeGreaterThan(0);
    expect(ids('會計一甲')).toEqual(ids('會計一'));
  });

  test('no rollover course is called automatic without a class, and never for certain', () => {
    const rollovers = next.filter(({ official }) => official.enrollmentType.includes('轉檔')).map(toScheduleCourse);
    expect(rollovers.length).toBeGreaterThan(200);
    expect(rollovers.filter((course) => autoEnrollInfo(course, null) !== null)).toEqual([]);
    const politics4 = parseClassName('政治四')!;
    const politics = rollovers.find(({ code }) => code === '000211012')!;
    expect(autoEnrollInfo(politics, politics4)).toBeNull();
    nextValues.forEach((value) => {
      const className = parseClassName(value)!;
      expect(rollovers.filter((course) => autoEnrollInfo(course, className)?.conditional === false).map(({ code }) => code), value).toEqual([]);
    });
  });
});
