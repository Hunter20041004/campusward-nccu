import { describe, expect, test } from 'vitest';
import snapshot from '../../../data/snapshots/1151/courses.json' with { type: 'json' };
import { departmentChoices, departmentFullName, DEPARTMENT_FULL_NAMES, offeringDepartments } from '../src/catalog.ts';
import type { Course } from '../src/official/course.ts';

const courses = snapshot as unknown as Course[];

// 2026-12-13 #14：「開課系所」選單原本只有官方簡稱（企管、外文中），新生看不懂；能查證的換成全名。
describe('department full names', () => {
  test('gives the official full name for abbreviations that were checked', () => {
    expect(departmentFullName('經濟')).toBe('經濟學系');
    expect(departmentFullName('國貿')).toBe('國際經營與貿易學系');
    expect(departmentFullName('外文中心')).toBe('外文中心');
    expect(departmentFullName('生科學程')).toBe('生物科技管理學程');
  });

  test('keeps the raw text for abbreviations that could not be checked', () => {
    expect(departmentFullName('企博產')).toBeUndefined();
    expect(departmentFullName('選研中心')).toBeUndefined();
  });

  test('every abbreviation in the table is a department in the real snapshot (no typos, no stale rows)', () => {
    const departments = new Set(offeringDepartments(courses).map(({ department }) => department));
    expect(Object.keys(DEPARTMENT_FULL_NAMES).filter((key) => !departments.has(key))).toEqual([]);
  });

  test('no department in the real snapshot is a glued run of several units', () => {
    const labels = offeringDepartments(courses).map(({ department }) => department);
    expect(labels).not.toContain('生科學程生科程碩生科程學');
    expect(labels).toContain('生科學程');
  });

  test('full names stay unique so two options never read the same', () => {
    const names = Object.values(DEPARTMENT_FULL_NAMES);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  test('the menu shows full names, keeps the values, sorts by name and never shows two identical names', () => {
    const choices = departmentChoices(courses);
    expect(choices.map(({ department }) => department).sort()).toEqual(offeringDepartments(courses).map(({ department }) => department).sort());
    const names = choices.map(({ name }) => name);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    expect([...names].sort((first, second) => first.localeCompare(second, 'zh-Hant-TW'))).toEqual(names);
    expect(choices.find(({ department }) => department === '企管')?.name).toBe('企業管理學系');
    expect(choices.find(({ department }) => department === '企博產')?.name).toBe('企博產');
    // 「商院」的全名和資料裡另一個「商學院」撞名：補上簡稱分得出來。
    expect(choices.find(({ department }) => department === '商院')?.name).toBe('商學院（商院）');
    expect(choices.find(({ department }) => department === '商學院')?.name).toBe('商學院');
  });
});
