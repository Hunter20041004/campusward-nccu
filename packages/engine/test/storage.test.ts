import { describe, expect, test } from 'vitest';
import { createPlannerState } from '../src/plans.ts';
import {
  BACKUP_KEY,
  CORRUPT_KEY,
  PRE_IMPORT_KEY,
  clearPreImportCopy,
  readPreImportCopy,
  savePreImportCopy,
  STORAGE_KEY,
  StorageWriteError,
  applyImport,
  createEmptyData,
  exportTransfer,
  loadStoredData,
  plannedTerms,
  previewImport,
  readExternalChange,
  saveStoredData,
  type StorageLike,
  type StoredData,
} from '../src/storage.ts';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { values: Record<string, string> } {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => { values[key] = value; },
  };
}

function sampleData(): StoredData {
  const data = createEmptyData();
  const planner = createPlannerState();
  planner.candidates = ['1151:900123001', 'manual-1'];
  planner.plans[0]!.items = [{ key: '1151:900123001', attendance: 'sync', status: 'registered', locked: true }];
  data.profile = { level: 'undergrad', year: 3, additionalMajor: 'double', conditionIds: ['program:innovation'] };
  data.terms['1151'] = {
    planner,
    manualCourses: [{
      key: 'manual-1', title: '攝影社', itemType: 'club', credits: 0, source: 'manual',
      meetings: [{ day: 7, start: 840, end: 960, label: '週日 14:00–16:00' }], events: [],
      delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' }, eligibility: {}, note: '自訂每週行程',
    }],
    deletedKeys: [],
  };
  return data;
}

describe('stored data', () => {
  test('round-trips the stored data', () => {
    const storage = memoryStorage();
    saveStoredData(storage, sampleData());
    expect(loadStoredData(storage)).toEqual({ data: sampleData(), source: 'main' });
  });

  test('starts new visitors empty', () => {
    expect(loadStoredData(memoryStorage())).toEqual({ data: createEmptyData(), source: 'empty' });
  });

  test('falls back to the backup when stored data is corrupt or tampered with', () => {
    const storage = memoryStorage({ [STORAGE_KEY]: '{bad json' });
    saveStoredData(storage, sampleData(), BACKUP_KEY);
    expect(loadStoredData(storage)).toMatchObject({ data: sampleData(), source: 'backup', error: 'INVALID_JSON' });

    const tampered = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ format: 'campusward', version: 1, data: { ...sampleData(), extra: '<script>' } }) });
    expect(loadStoredData(tampered)).toMatchObject({ data: createEmptyData(), source: 'empty', error: 'INVALID_STATE' });
  });

  test('keeps data from a newer version untouched and reports it', () => {
    const raw = JSON.stringify({ format: 'campusward', version: 99, data: {} });
    const storage = memoryStorage({ [STORAGE_KEY]: raw });
    expect(loadStoredData(storage)).toMatchObject({ source: 'empty', error: 'UNSUPPORTED_VERSION' });
    expect(storage.values[STORAGE_KEY]).toBe(raw);
  });

  test.each([
    ['__proto__ keys', '{"format":"campusward","version":1,"data":{"profile":{},"customConditions":[],"terms":{"__proto__":{}}}}'],
    ['constructor keys', '{"format":"campusward","version":1,"data":{"profile":{"constructor":{}},"customConditions":[],"terms":{}}}'],
    ['unsafe keys', JSON.stringify({ format: 'campusward', version: 1, data: { ...createEmptyData(), profile: { conditionIds: ['<img src=x>'] } } })],
    ['oversized strings', JSON.stringify({ format: 'campusward', version: 1, data: { ...createEmptyData(), customConditions: [{ id: 'custom:a', label: '長'.repeat(500), category: 'other', description: '', source: 'custom' }] } })],
  ])('rejects %s', (_, raw) => {
    expect(loadStoredData(memoryStorage({ [STORAGE_KEY]: raw })).error).toBe('INVALID_STATE');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('rejects data over the size limit before parsing', () => {
    expect(loadStoredData(memoryStorage({ [STORAGE_KEY]: ' '.repeat(2_000_001) })).error).toBe('TOO_LARGE');
  });
});

describe('export', () => {
  test('exports a versioned document that previews back to the same data', () => {
    const raw = exportTransfer(sampleData(), '2026-10-28T00:00:00.000Z');
    expect(JSON.parse(raw)).toMatchObject({ format: 'campusward-export', version: 2, exportedAt: '2026-10-28T00:00:00.000Z' });
    const preview = previewImport(raw, createEmptyData());
    expect(preview.valid && preview.data).toEqual(sampleData());
  });

  test('never exports a key or other unknown fields smuggled into the data', () => {
    const data = sampleData() as StoredData & Record<string, unknown>;
    data.apiKey = 'AIzaFAKEKEYFORTESTONLY';
    (data.profile as Record<string, unknown>).profileText = '私人自我介紹';
    const raw = exportTransfer(data, '2026-10-28T00:00:00.000Z');
    expect(raw).not.toMatch(/AIzaFAKE|私人自我介紹/);
  });
});

describe('import', () => {
  test('backs up current data before importing and can undo', () => {
    const storage = memoryStorage();
    const current = createEmptyData();
    current.profile = { year: 2 };
    saveStoredData(storage, current);
    const preview = previewImport(exportTransfer(sampleData(), '2026-10-28T00:00:00.000Z'), current);
    if (!preview.valid) throw new Error(preview.error.code);
    const { previous } = applyImport(storage, preview, current);
    expect(loadStoredData(storage).data).toEqual(sampleData());
    expect(loadStoredData({ getItem: (key) => storage.getItem(key === STORAGE_KEY ? BACKUP_KEY : key), setItem: () => {} }).data).toEqual(current);
    saveStoredData(storage, previous);
    expect(loadStoredData(storage).data).toEqual(current);
  });

  test('summarizes what an import replaces', () => {
    const preview = previewImport(exportTransfer(sampleData(), '2026-10-28T00:00:00.000Z'), createEmptyData());
    expect(preview.valid && preview.summary).toEqual({ terms: ['1151'], candidates: 2, scheduled: 1, manualCourses: 1, skippedCourses: 0, replacesSettings: true });
  });
});

// 移植自舊專案 tests/planner-transfer.test.mjs：舊站匯出檔（sunbreak-planner v1）的驗證規則
describe('legacy transfer files', () => {
  const legacy = (state: unknown, version: unknown = 1) => JSON.stringify({ format: 'sunbreak-planner', version, state });
  const preview = (raw: string) => previewImport(raw, createEmptyData(), { legacyTerm: '1151' });
  const code = (raw: string) => {
    const result = preview(raw);
    return result.valid ? 'VALID' : result.error.code;
  };

  test('rejects malformed transfer JSON without changing current planner data', () => {
    const storage = memoryStorage();
    saveStoredData(storage, sampleData());
    const result = preview('{bad json');
    expect(result.valid).toBe(false);
    expect(code('{bad json')).toBe('INVALID_JSON');
    expect(loadStoredData(storage).data).toEqual(sampleData());
  });

  test('rejects an unrelated JSON document', () => {
    expect(code(JSON.stringify({ format: 'other', version: 1, state: {} }))).toBe('INVALID_FORMAT');
  });

  test('rejects an unsupported transfer version', () => {
    expect(code(legacy({}, 99))).toBe('UNSUPPORTED_VERSION');
  });

  test('rejects invalid planner field types and unsafe ids', () => {
    expect(code(legacy({ selectedIds: 'course-a' }))).toBe('INVALID_STATE');
    expect(code(legacy({ selectedIds: ['<script>'] }))).toBe('INVALID_STATE');
  });

  test('rejects imported internship settings with an invalid target', () => {
    expect(code(legacy({ internshipSettings: { targetDays: -1, start: '09:00', end: '18:00', mode: 'auto' } }))).toBe('INVALID_STATE');
  });

  test('rejects imported internship settings with missing or malformed times without throwing', () => {
    for (const internshipSettings of [
      { targetDays: 2.5, end: '18:00', mode: 'auto' },
      { targetDays: 2.5, start: '09:00', mode: 'auto' },
      { targetDays: 2.5, start: true, end: '18:00', mode: 'auto' },
      { targetDays: 2.5, start: '09:00', end: [], mode: 'auto' },
    ]) {
      expect(code(legacy({ internshipSettings }))).toBe('INVALID_STATE');
    }
  });

  test('rejects non-numeric imported internship targets instead of coercing them', () => {
    for (const targetDays of [true, false, [2.5], '2.5']) {
      expect(code(legacy({ internshipSettings: { targetDays, start: '09:00', end: '18:00', mode: 'auto' } }))).toBe('INVALID_STATE');
    }
  });

  test('rejects imported internship settings with an invalid mode or fixed-day shape', () => {
    const base = { targetDays: 2.5, start: '09:00', end: '18:00' };
    for (const internshipSettings of [
      base,
      { ...base, mode: 'sometimes' },
      { ...base, mode: 'fixed', fixedDays: [] },
      { ...base, mode: 'fixed', fixedDays: { 2: 'overnight' } },
      { ...base, mode: 'fixed', fixedDays: { 8: 'full' } },
    ]) {
      expect(code(legacy({ internshipSettings }))).toBe('INVALID_STATE');
    }
  });

  test('requires the caller to name the semester of legacy data', () => {
    const result = previewImport(legacy({}), createEmptyData());
    expect(result.valid ? 'VALID' : result.error.code).toBe('LEGACY_TERM_REQUIRED');
  });

  test('converts a legacy transfer into the new format', () => {
    const result = preview(legacy({
      selectedIds: ['ai-900055001', 'manual-1', 'built-in-demo'],
      attendance: { 'ai-900055001': 'async' },
      lockedCourseIds: ['ai-900055001'],
      addedCourses: [
        { id: 'ai-900055001', title: '人機互動', sectionCode: '900055001', source: 'nccu-verified-import' },
        { id: 'manual-1', title: '社團', itemType: 'club', credits: 0, source: 'manual', schedule: { day: 7, start: 840, end: 960, label: '週日 14:00–16:00' } },
        { id: 'manual-1', title: '重複社團', source: 'manual' },
      ],
      profile: { level: 'undergrad', year: 3, programs: ['innovation'], prerequisites: ['statistics'] },
      internshipSettings: { targetDays: 3, start: '09:00', end: '18:00', mode: 'auto' },
      deletedCourseIds: ['ai-900099001'],
    }));
    if (!result.valid) throw new Error(result.error.code);
    const workspace = result.data.terms['1151']!;
    expect(workspace.planner.candidates).toEqual(['1151:900055001', 'manual-1']);
    expect(workspace.planner.plans[0]!.items).toEqual([
      { key: '1151:900055001', attendance: 'async', status: 'planned', locked: true },
      { key: 'manual-1', attendance: 'sync', status: 'planned', locked: false },
    ]);
    expect(workspace.manualCourses.map(({ key, title, itemType, meetings }) => ({ key, title, itemType, meetings }))).toEqual([
      { key: 'manual-1', title: '社團', itemType: 'club', meetings: [{ day: 7, start: 840, end: 960, label: '週日 14:00–16:00' }] },
    ]);
    expect(workspace.planner.preferences.internship.targetDays).toBe(3);
    expect(workspace.deletedKeys).toEqual(['1151:900099001']);
    // 移植自 planner-storage：舊版 programs/prerequisites 轉為通用條件 id
    expect(result.data.profile).toEqual({
      level: 'undergrad', year: 3, programs: ['innovation'], prerequisites: ['statistics'],
      conditionIds: ['program:innovation', 'prerequisite:statistics'],
    });
    expect(result.summary).toMatchObject({ scheduled: 2, skippedCourses: 2 });
  });
});

// 換學期後匯入舊站存檔（2026-12-23）：舊站存檔沒有統一的學期欄位，不能一律當成目前學期。
describe('which semester a legacy file belongs to', () => {
  const file = (state: Record<string, unknown>, extra: Record<string, unknown> = {}) => JSON.stringify({ format: 'sunbreak-planner', version: 1, state, ...extra });
  const added = (code: string, title: string, extra: Record<string, unknown> = {}) => ({ id: `ai-${code}`, title, sectionCode: code, source: 'nccu-verified-import', ...extra });
  const termCourses = {
    '1151': [{ code: '900055001', title: '人機互動' }, { code: '900056001', title: '統計學（一）' }, { code: '900057001', title: '體育' }],
    '1152': [{ code: '900057001', title: '體育' }, { code: '900055001', title: '服務設計' }, { code: '900058001', title: '統計學（二）' }],
  };
  const read = (raw: string, options: Parameters<typeof previewImport>[2] = { legacyTerm: '1152', termCourses }) => {
    const result = previewImport(raw, createEmptyData(), options);
    if (!result.valid) throw new Error(result.error.code);
    return { terms: Object.keys(result.data.terms), legacyTerm: result.summary.legacyTerm, data: result.data };
  };

  test('uses the semester whose courses match by code and title', () => {
    const result = read(file({ selectedIds: ['ai-900055001'], addedCourses: [added('900055001', '人機互動'), added('900056001', '統計學(一)'), added('900057001', '體育')] }));
    expect(result.terms).toEqual(['1151']);
    expect(result.legacyTerm).toEqual({ term: '1151', source: 'courses' });
    expect(result.data.terms['1151']!.planner.plans[0]!.items.map(({ key }) => key)).toEqual(['1151:900055001']);
  });

  test('uses a semester written in the file before anything else', () => {
    const courses = [added('900057001', '體育')];
    expect(read(file({ addedCourses: courses }, { term: '115-1' })).legacyTerm).toEqual({ term: '1151', source: 'file' });
    expect(read(file({ addedCourses: courses, semester: '1151' })).legacyTerm).toEqual({ term: '1151', source: 'file' });
    expect(read(file({ addedCourses: [added('900057001', '體育', { term: '115-1' })] })).legacyTerm).toEqual({ term: '1151', source: 'file' });
    expect(read(file({ addedCourses: [added('900057001', '體育', { syllabusUrl: 'https://newdoc.nccu.edu.tw/teaschm/1151/schmPrv.jsp-yy=115&smt=1&num=900057&gop=00&s=1.html' })] })).legacyTerm)
      .toEqual({ term: '1151', source: 'file' });
  });

  test('says it only assumed the semester when the file does not tell', () => {
    // 兩學期都有的課、只有手動行程、課號兩邊都對不上、兩個學期的課混在一起。
    expect(read(file({ addedCourses: [added('900057001', '體育')] })).legacyTerm).toEqual({ term: '1152', source: 'assumed' });
    expect(read(file({ selectedIds: ['manual-1'], addedCourses: [{ id: 'manual-1', title: '社團', source: 'manual' }] })).legacyTerm).toEqual({ term: '1152', source: 'assumed' });
    expect(read(file({ addedCourses: [added('900099001', '不存在的課')] })).legacyTerm).toEqual({ term: '1152', source: 'assumed' });
    expect(read(file({ addedCourses: [added('900056001', '統計學（一）', { term: '1151' }), added('900058001', '統計學（二）', { term: '1152' })] })).legacyTerm).toEqual({ term: '1152', source: 'assumed' });
  });

  test('a few coincidental matches are not enough', () => {
    const courses = [added('900055001', '人機互動'), added('900091001', '甲'), added('900092001', '乙'), added('900093001', '丙')];
    expect(read(file({ addedCourses: courses })).legacyTerm).toEqual({ term: '1152', source: 'assumed' });
  });

  test('the student can name the semester: without course lists the given one is used', () => {
    const raw = file({ addedCourses: [added('900057001', '體育')] });
    expect(read(raw, { legacyTerm: '1151' })).toMatchObject({ terms: ['1151'], legacyTerm: { term: '1151', source: 'assumed' } });
  });

  test('a file that tells its own semester needs no fallback; others still ask', () => {
    const known = previewImport(file({ addedCourses: [added('900055001', '人機互動')] }), createEmptyData(), { termCourses });
    expect(known.valid && known.summary.legacyTerm).toEqual({ term: '1151', source: 'courses' });
    const unknown = previewImport(file({ addedCourses: [added('900057001', '體育')] }), createEmptyData(), { termCourses });
    expect(unknown.valid ? 'VALID' : unknown.error.code).toBe('LEGACY_TERM_REQUIRED');
  });

  test('files from this site already carry their semesters', () => {
    const result = previewImport(exportTransfer(sampleData(), '2026-10-28T00:00:00.000Z'), createEmptyData(), { legacyTerm: '1152', termCourses });
    expect(result.valid && result.summary.legacyTerm).toBeUndefined();
    expect(result.valid && Object.keys(result.data.terms)).toEqual(['1151']);
  });
});

// 換學期（2026-12-23）：每個學期的課表各存各的。
describe('each semester keeps its own timetable', () => {
  const nextTerm = (): StoredData['terms'][string] => {
    const planner = createPlannerState();
    planner.candidates = ['1152:900123002'];
    planner.plans[0]!.items = [{ key: '1152:900123002', attendance: 'sync', status: 'planned', locked: false }];
    return { planner, manualCourses: [], deletedKeys: [] };
  };

  test('planning the new semester leaves the old one exactly as it was, through save, load, export and import', () => {
    const storage = memoryStorage();
    const data = sampleData();
    saveStoredData(storage, { ...data, terms: { ...data.terms, '1152': nextTerm() } });
    const loaded = loadStoredData(storage).data;
    expect(loaded.terms['1151']).toEqual(sampleData().terms['1151']);
    expect(loaded.terms['1152']).toEqual(nextTerm());
    const imported = previewImport(exportTransfer(loaded, '2026-12-23T00:00:00.000Z'), createEmptyData());
    expect(imported.valid && imported.data).toEqual(loaded);
  });

  test('plannedTerms lists the semesters with courses on a plan, newest first', () => {
    const data = sampleData();
    expect(plannedTerms(createEmptyData())).toEqual([]);
    expect(plannedTerms(data)).toEqual(['1151']);
    data.terms['1152'] = nextTerm();
    data.terms['1142'] = { planner: createPlannerState(), manualCourses: [], deletedKeys: [] };
    expect(plannedTerms(data)).toEqual(['1152', '1151']);
  });

  test('plannedTerms ignores automatic backups and courses that are only candidates', () => {
    const data = createEmptyData();
    const planner = createPlannerState();
    planner.candidates = ['1151:900123001'];
    planner.plans.push({ id: 'plan-2', name: '自動備案 1（改動前）', auto: true, items: [{ key: '1151:900123001', attendance: 'sync', status: 'planned', locked: false }] });
    data.terms['1151'] = { planner, manualCourses: [], deletedKeys: [] };
    expect(plannedTerms(data)).toEqual([]);
    planner.plans.push({ id: 'plan-3', name: '第二份', auto: false, items: [{ key: '1151:900123001', attendance: 'sync', status: 'planned', locked: false }] });
    expect(plannedTerms(data)).toEqual(['1151']);
  });
});

// 移植自舊專案 tests/planner-storage.test.mjs：舊站存在瀏覽器的資料（version 3–6）
describe('legacy browser storage', () => {
  test('imports a saved version-three to six state', () => {
    for (const version of [3, 4, 5, 6]) {
      const raw = JSON.stringify({ version, state: { selectedIds: ['manual-1'], addedCourses: [{ id: 'manual-1', title: '社團', source: 'manual', schedule: null }] } });
      const result = previewImport(raw, createEmptyData(), { legacyTerm: '1151' });
      expect(result.valid && result.data.terms['1151']?.planner.candidates).toEqual(['manual-1']);
    }
  });

  test('returns an error for corrupt or incompatible storage', () => {
    expect(previewImport('{"version":1,"state":{}}', createEmptyData(), { legacyTerm: '1151' }).valid).toBe(false);
  });
});

describe('two tabs', () => {
  test('loads the newest data written by another tab', () => {
    const raw = JSON.stringify({ format: 'campusward', version: 1, data: sampleData() });
    expect(readExternalChange({ key: STORAGE_KEY, newValue: raw })).toEqual({ data: sampleData(), notice: '另一個分頁更新了你的課表，已載入最新版本。' });
  });

  test('ignores unrelated keys and invalid data', () => {
    expect(readExternalChange({ key: 'other', newValue: '{}' })).toBeNull();
    expect(readExternalChange({ key: STORAGE_KEY, newValue: '{bad' })).toBeNull();
    expect(readExternalChange({ key: STORAGE_KEY, newValue: null })).toBeNull();
  });
});

// 程式碼審查修正：舊資料裡單一壞掉的手動課程只略過該課，不讓整份匯入失敗
test('skips a malformed legacy manual course instead of failing the whole import', () => {
  const raw = JSON.stringify({ format: 'sunbreak-planner', version: 1, state: {
    selectedIds: ['manual-1', 'manual-2'],
    addedCourses: [
      { id: 'manual-1', title: '壞課', source: 'manual', schedule: { day: '週二', start: 'x', end: 0 } },
      { id: 'manual-2', title: '好課', source: 'manual', schedule: { day: 2, start: 550, end: 720, label: '週二 234' } },
    ],
  } });
  const result = previewImport(raw, createEmptyData(), { legacyTerm: '1151' });
  if (!result.valid) throw new Error(result.error.code);
  expect(result.data.terms['1151']?.manualCourses.map(({ key }) => key)).toEqual(['manual-2']);
  expect(result.summary.skippedCourses).toBe(2);
});

// 獨立審查修正（2026-11-01，G1）：寫入前用讀取時同一套規則檢查；讀不了的主資料先另存，不被覆蓋。
describe('write-time validation', () => {
  test('refuses to write data that could not be read back and leaves storage untouched', () => {
    const storage = memoryStorage();
    saveStoredData(storage, sampleData());
    const before = storage.values[STORAGE_KEY];
    const tooMany = sampleData();
    const planner = tooMany.terms['1151']!.planner;
    planner.plans = Array.from({ length: 31 }, (_, index) => ({ id: `plan-${index + 1}`, name: `方案 ${index + 1}`, auto: false, items: [] }));
    planner.activePlanId = 'plan-1';
    expect(() => saveStoredData(storage, tooMany)).toThrow(StorageWriteError);
    expect(storage.values[STORAGE_KEY]).toBe(before);
  });

  test('keeps an unreadable main copy aside before anything can overwrite it', () => {
    const raw = JSON.stringify({ format: 'campusward', version: 1, data: { ...sampleData(), extra: true } });
    const storage = memoryStorage({ [STORAGE_KEY]: raw });
    loadStoredData(storage);
    expect(storage.values[CORRUPT_KEY]).toBe(raw);
  });

  test('does not replace an earlier preserved copy', () => {
    const storage = memoryStorage({ [STORAGE_KEY]: '{second', [CORRUPT_KEY]: '{first' });
    loadStoredData(storage);
    expect(storage.values[CORRUPT_KEY]).toBe('{first');
  });
});

// 獨立審查修正（2026-11-01，G2）：匯入可以還原。
// 2026-12-23 改成回到「最近一次」匯入前：原本固定回到第一次匯入前，兩次匯入中間加的課會永久消失（x-corners 第 1 項）。
describe('restoring data from before an import', () => {
  /** 和畫面的「確認匯入」同一個順序：先留匯入前的資料，再換成匯入的資料。 */
  const importInto = (storage: StorageLike, next: StoredData) => {
    savePreImportCopy(storage, loadStoredData(storage).data, next);
    saveStoredData(storage, next);
  };
  const addCourseTo = (data: StoredData, key: string): StoredData => {
    const next = JSON.parse(JSON.stringify(data)) as StoredData;
    next.terms['1151']!.planner.plans[0]!.items.push({ key, attendance: 'sync', status: 'planned', locked: false });
    return next;
  };

  test('goes back to just before the latest import, so a course added between two imports is not lost', () => {
    const storage = memoryStorage();
    saveStoredData(storage, { ...createEmptyData(), profile: { year: 2 } });
    importInto(storage, sampleData());
    const edited = addCourseTo(sampleData(), '1151:000211012');
    saveStoredData(storage, edited);
    importInto(storage, sampleData());
    expect(readPreImportCopy(storage)).toEqual(edited);
  });

  test('a different file imported right after: still the data on screen just before it', () => {
    const storage = memoryStorage();
    saveStoredData(storage, { ...createEmptyData(), profile: { year: 2 } });
    importInto(storage, sampleData());
    importInto(storage, { ...createEmptyData(), profile: { year: 4 } });
    expect(readPreImportCopy(storage)).toEqual(sampleData());
  });

  test('importing the same file twice changes nothing, so the original data stays restorable', () => {
    const storage = memoryStorage();
    const original: StoredData = { ...createEmptyData(), profile: { year: 2 } };
    saveStoredData(storage, original);
    importInto(storage, sampleData());
    importInto(storage, sampleData());
    expect(readPreImportCopy(storage)).toEqual(original);
  });

  test('without knowing what is being imported it keeps the current data', () => {
    const storage = memoryStorage();
    savePreImportCopy(storage, sampleData());
    savePreImportCopy(storage, createEmptyData());
    expect(readPreImportCopy(storage)).toEqual(createEmptyData());
  });

  test('forgets the copy once restored so the next import keeps a fresh one', () => {
    const storage = memoryStorage();
    savePreImportCopy(storage, sampleData());
    clearPreImportCopy(storage);
    expect(readPreImportCopy(storage)).toBeNull();
    savePreImportCopy(storage, createEmptyData());
    expect(readPreImportCopy(storage)).toEqual(createEmptyData());
  });

  test('returns nothing for a missing or unreadable copy', () => {
    expect(readPreImportCopy(memoryStorage())).toBeNull();
    expect(readPreImportCopy(memoryStorage({ [PRE_IMPORT_KEY]: '{bad' }))).toBeNull();
  });
});

// 本班必修與偏好（2026-11-01 易用性審查第 1、2 名）：系級與「不要早八」存在本機，舊資料沒有這兩欄照樣讀得回來。
describe('class name and the no-early preference', () => {
  test('round-trips the class name and noEarly', () => {
    const storage = memoryStorage();
    const data = sampleData();
    data.profile = { ...data.profile, className: '會計二甲' };
    data.terms['1151']!.planner.preferences.noEarly = true;
    saveStoredData(storage, data);
    const loaded = loadStoredData(storage).data;
    expect(loaded.profile.className).toBe('會計二甲');
    expect(loaded.terms['1151']!.planner.preferences.noEarly).toBe(true);
  });

  test('rejects a class name that is not short Chinese text', () => {
    const storage = memoryStorage();
    const data = sampleData();
    data.profile = { ...data.profile, className: '<script>' };
    expect(() => saveStoredData(storage, data)).toThrow();
  });
});

// 第二期（規格第 9 節、裁判 §3.6）：v2 儲存結果標記並同步雙寫去掉 result 的 v1，確保退回 a2920ac 不會讀檔失敗或空白。
describe('v2 storage with dual-write v1 compatibility', () => {
  test('saves v2 with result/stage1Result while writing strict v1 copy without them (a2920ac readable)', async () => {
    const mod = await import('../src/storage.ts');
    const storage = memoryStorage();
    const data = sampleData();
    data.terms['1151']!.planner.plans[0]!.items[0] = {
      key: '1151:900123001',
      attendance: 'sync',
      status: 'planned',
      locked: false,
      stage1Result: 'got',
      result: 'wait',
    };
    saveStoredData(storage, data);

    // v2 copy preserves result and stage1Result
    expect(storage.values[mod.STORAGE_V2_KEY]).toBeTruthy();
    const v2Envelope = JSON.parse(storage.values[mod.STORAGE_V2_KEY]!);
    expect(v2Envelope.version).toBe(2);
    expect(typeof v2Envelope.v1Fingerprint).toBe('string');

    // v1 copy MUST satisfy strict a2920ac v1 format (version 1, no result/stage1Result keys!)
    const v1Raw = storage.values[STORAGE_KEY]!;
    const v1Envelope = JSON.parse(v1Raw);
    expect(v1Envelope.version).toBe(1);
    const v1Item = v1Envelope.data.terms['1151'].planner.plans[0].items[0];
    expect(Object.keys(v1Item).sort()).toEqual(['attendance', 'key', 'locked', 'status']);
    expect('result' in v1Item).toBe(false);
    expect('stage1Result' in v1Item).toBe(false);

    // Loading back restores result & stage1Result from v2
    const loaded = loadStoredData(storage);
    expect(loaded.source).toBe('main');
    expect(loaded.data.terms['1151']!.planner.plans[0]!.items[0]!.stage1Result).toBe('got');
    expect(loaded.data.terms['1151']!.planner.plans[0]!.items[0]!.result).toBe('wait');
  });

  test('reconciles when v1 was edited by older version (fingerprint mismatch): uses v1 order/courses and re-attaches result', async () => {
    const storage = memoryStorage();
    const data = sampleData();
    data.terms['1151']!.planner.plans[0]!.items = [
      { key: '1151:900123001', attendance: 'sync', status: 'planned', locked: false, stage1Result: 'got', result: 'got' },
    ];
    saveStoredData(storage, data);

    // Simulate a2920ac old version adding a course directly to campusward:v1
    const v1 = JSON.parse(storage.values[STORAGE_KEY]!);
    v1.data.terms['1151'].planner.plans[0].items.push({
      key: '1151:900999001', attendance: 'sync', status: 'planned', locked: false,
    });
    storage.values[STORAGE_KEY] = JSON.stringify(v1);

    const loaded = loadStoredData(storage);
    expect(loaded.source).toBe('main');
    expect(loaded.reconciled).toBe(true);
    const items = loaded.data.terms['1151']!.planner.plans[0]!.items;
    expect(items.map((i) => i.key)).toEqual(['1151:900123001', '1151:900999001']);
    expect(items[0]!.result).toBe('got');
    expect(items[0]!.stage1Result).toBe('got');
  });

  test('exports v2 and previews both v1 and v2 exports; sync reads v2 events', async () => {
    const mod = await import('../src/storage.ts');
    const data = sampleData();
    data.terms['1151']!.planner.plans[0]!.items[0]!.result = 'wait';
    const rawV2 = exportTransfer(data, '2026-12-13T00:00:00.000Z');
    expect(JSON.parse(rawV2)).toMatchObject({ format: 'campusward-export', version: 2 });
    const parsedV2 = previewImport(rawV2, createEmptyData());
    expect(parsedV2.valid && parsedV2.data.terms['1151']!.planner.plans[0]!.items[0]!.result).toBe('wait');

    // Old v1 export still imports cleanly
    const v1Payload = JSON.stringify({ format: 'campusward-export', version: 1, exportedAt: '2026-11-01T00:00:00.000Z', data: sampleData() });
    const parsedV1 = previewImport(v1Payload, createEmptyData());
    expect(parsedV1.valid).toBe(true);

    // External storage event on v2 key works
    const storage = memoryStorage();
    saveStoredData(storage, data);
    const ext = readExternalChange({ key: mod.STORAGE_V2_KEY, newValue: storage.values[mod.STORAGE_V2_KEY]! });
    expect(ext?.data.terms['1151']!.planner.plans[0]!.items[0]!.result).toBe('wait');
  });

  test('storage v2 edge cases: cleared v1 pre-import copy, corrupt v2 fallback error, and v1 external event reconciliation', async () => {
    const mod = await import('../src/storage.ts');
    // 1. Old v1 clears PRE_IMPORT_KEY to '' -> readPreImportCopy must NOT return stale PRE_IMPORT_V2_KEY
    const storage1 = memoryStorage();
    savePreImportCopy(storage1, sampleData());
    storage1.values[mod.PRE_IMPORT_KEY] = '';
    expect(readPreImportCopy(storage1)).toBeNull();

    // 2. Corrupt v2 falls back to v1 WITH error flag preserved
    const storage2 = memoryStorage();
    saveStoredData(storage2, sampleData());
    storage2.values[mod.STORAGE_V2_KEY] = '{not valid json';
    const loaded = loadStoredData(storage2);
    expect(loaded.source).toBe('main');
    expect(loaded.error).toBe('INVALID_JSON');

    // 3. External v1 change reconciles with current v2 results when current data provided
    const current = sampleData();
    current.terms['1151']!.planner.plans[0]!.items[0]!.result = 'wait';
    const storage3 = memoryStorage();
    saveStoredData(storage3, current);
    const extV1 = readExternalChange({ key: STORAGE_KEY, newValue: storage3.values[STORAGE_KEY]! }, current);
    expect(extV1?.data.terms['1151']!.planner.plans[0]!.items[0]!.result).toBe('wait');
  });
});
