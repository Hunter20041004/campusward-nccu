import { describe, expect, test } from 'vitest';
import snapshot from '../../../data/snapshots/1152/courses.json' with { type: 'json' };
import { searchCourses } from '../src/catalog.ts';
import type { Course } from '../src/official/course.ts';

// 真實的開課快照（公開的官方資料）：學生打系所全名，要找得到那個系開的課。
// 名稱與三碼單位代碼照官方必修科目表抄寫，和程式裡的全名表各自獨立，才驗得出漏掉的系。
const courses = snapshot as unknown as Course[];
const DEPARTMENTS: readonly (readonly [name: string, unit: string])[] = [
  ['中國文學系', '101'], ['教育學系', '102'], ['歷史學系', '103'], ['哲學系', '104'],
  ['政治學系', '202'], ['外交學系', '203'], ['社會學系', '204'], ['財政學系', '205'], ['公共行政學系', '206'],
  ['地政學系', '207'], ['經濟學系', '208'], ['民族學系', '209'],
  ['國際經營與貿易學系', '301'], ['金融學系', '302'], ['會計學系', '303'], ['統計學系', '304'], ['企業管理學系', '305'],
  ['資訊管理學系', '306'], ['財務管理學系', '307'], ['風險管理與保險學系', '308'],
  ['新聞學系', '401'], ['廣告學系', '402'], ['廣播電視學系', '403'], ['傳播學院大一大二不分系', '405'],
  ['英國語文學系', '501'], ['阿拉伯語文學系', '502'], ['斯拉夫語文學系', '504'], ['日本語文學系', '506'], ['韓國語文學系', '507'],
  ['土耳其語文學系', '508'], ['歐洲語文學系', '509'], ['東南亞語文學系', '510'],
  ['法律學系', '601'], ['應用數學系', '701'], ['心理學系', '702'], ['資訊科學系', '703'],
  ['數位內容與科技學士學位學程', '781'], ['電子物理學士學位學程', '782'], ['人工智慧應用學士學位學程', '783'],
  ['運動產業與文化學士學位學程', 'NU1'], ['創新國際學院學士班', 'ZU1'],
];

describe('department full names on the real snapshot', () => {
  test.each(DEPARTMENTS)('%s finds every course the department offers', (name, unit) => {
    const offered = courses.filter(({ code }) => code.startsWith(unit)).map(({ code }) => code);
    const found = new Set(searchCourses(courses, { text: name, matchDetails: true }).map(({ code }) => code));
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((code) => !found.has(code))).toEqual([]);
  });

  test('資管所 lists graduate courses before undergraduate ones', () => {
    const levels = searchCourses(courses, { text: '資管所', matchDetails: true }).map(({ official }) => /碩|博/.test(official.degreeLevel));
    expect(levels[0]).toBe(true);
    expect(levels.lastIndexOf(true)).toBeLessThan(levels.indexOf(false));
  });
});
