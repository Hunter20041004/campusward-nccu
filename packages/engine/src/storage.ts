// 本機儲存與匯出入：格式有版本、讀寫都經嚴格結構驗證（多餘欄位、長度、筆數、危險鍵一律拒絕），
// 匯入前自動備份、可復原，並能讀入舊站（nccu-course-planner）的存檔與匯出檔。
// 第二期（規格第 9 節）：升至 v2 存於 campusward:v2（含 PlanItem.stage1Result / result），
// 並同時寫一份去掉結果欄位的嚴格 v1 到 campusward:v1 附指紋，確保退回舊版時不讀檔失敗也不遺失課表。
// 儲存經 StorageLike 注入，引擎不直接碰瀏覽器。資料型別中沒有金鑰欄位；寫出前只挑已知欄位，夾帶的欄位不會落地。

import { z } from 'zod';
import { profileConditionIds, type ConditionDefinition, type IdentityProfile } from './eligibility.ts';
import { DEFAULT_INTERNSHIP_SETTINGS, validateInternshipSettings, type InternshipSettings } from './internship.ts';
import { createPlannerState, type Plan, type PlannerState } from './plans.ts';
import { parseUntrustedJson } from './safeJson.ts';
import type { PlanItem, ScheduleCourse } from './schedule/selection.ts';
import { formatTerm, parseTerm } from './term.ts';

export const STORAGE_KEY = 'campusward:v1';
export const STORAGE_V2_KEY = 'campusward:v2';
export const BACKUP_KEY = 'campusward:v1:backup';
export const BACKUP_V2_KEY = 'campusward:v2:backup';
/** 主資料讀不了時，原字串先存到這裡（只存第一次），之後的存檔不會蓋掉它。 */
export const CORRUPT_KEY = 'campusward:v1:corrupt';
export const CORRUPT_V2_KEY = 'campusward:v2:corrupt';
/** 最近一次匯入前的資料；還原後清空（以空字串表示沒有）。 */
export const PRE_IMPORT_KEY = 'campusward:v1:before-import';
export const PRE_IMPORT_V2_KEY = 'campusward:v2:before-import';
const FORMAT = 'campusward';
const EXPORT_FORMAT = 'campusward-export';
const CURRENT_VERSION = 2;
const MAX_RAW_LENGTH = 2_000_000;

export interface TermWorkspace {
  planner: PlannerState;
  manualCourses: ScheduleCourse[];
  /** 學生從候選清單刪掉、重建時不再顯示的官方課程。 */
  deletedKeys: string[];
}

export interface StoredData {
  profile: IdentityProfile;
  customConditions: ConditionDefinition[];
  /** 學期代碼（學年＋學期，四碼）→ 該學期的排課資料。 */
  terms: Record<string, TermWorkspace>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type StorageErrorCode =
  | 'TOO_LARGE' | 'INVALID_JSON' | 'INVALID_FORMAT' | 'UNSUPPORTED_VERSION' | 'INVALID_STATE' | 'LEGACY_TERM_REQUIRED';

const ERROR_MESSAGES: Record<StorageErrorCode, string> = {
  TOO_LARGE: '檔案太大，無法匯入。',
  INVALID_JSON: '匯入檔不是有效的 JSON。',
  INVALID_FORMAT: '這不是 Campusward 排課資料檔。',
  UNSUPPORTED_VERSION: '這個排課資料版本目前不支援。',
  INVALID_STATE: '排課資料欄位不完整或格式不安全。',
  LEGACY_TERM_REQUIRED: '請先選擇舊資料所屬的學期。',
};

export function createEmptyData(): StoredData {
  return { profile: {}, customConditions: [], terms: {} };
}

/** 有排過課的學期（自己的方案裡至少一門課；只在候選清單或自動備案裡的不算），新的在前。換學期後用來說「之前排的還在」。 */
export function plannedTerms(state: StoredData): string[] {
  return Object.entries(state.terms)
    .filter(([, { planner }]) => planner.plans.some(({ auto, items }) => !auto && items.length > 0))
    .map(([term]) => term)
    .sort((first, second) => second.localeCompare(first));
}

/** 純 TypeScript 雙 32-bit FNV-1a 指紋，不依賴 node:crypto，用來偵測 v1 是否被舊版修改。 */
function computeFingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

// ---------- 結構 ----------

const SafeId = z.string().regex(/^[A-Za-z0-9._:-]{1,120}$/);
const CourseKey = z.string().regex(/^(\d{4}:[0-9A-Z]{9}|manual-\d{1,6})$/);
const Minutes = z.number().int().min(0).max(1440);
const Clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const MeetingSchema = z.object({ day: z.number().int().min(1).max(7), start: Minutes, end: Minutes, label: z.string().max(100) }).strict();
const EventSchema = z.object({
  label: z.string().min(1).max(200),
  date: z.string().max(20).optional(),
  week: z.number().int().min(1).max(20).optional(),
  day: z.number().int().min(1).max(7).optional(),
  start: Minutes.optional(),
  end: Minutes.optional(),
}).strict();
const DeliverySchema = z.object({
  mode: z.enum(['in-person', 'asynchronous', 'asynchronous-optional']),
  asyncAllowed: z.boolean(),
  defaultAttendance: z.enum(['sync', 'async']),
}).strict();

const ManualCourseSchema = z.object({
  key: z.string().regex(/^manual-\d{1,6}$/),
  title: z.string().trim().min(1).max(100),
  itemType: z.enum(['course', 'club', 'activity']),
  credits: z.number().min(0).max(12),
  source: z.literal('manual'),
  meetings: z.array(MeetingSchema).max(7),
  events: z.array(EventSchema).max(20),
  delivery: DeliverySchema,
  eligibility: z.object({}).strict(),
  note: z.string().max(100).optional(),
}).strict();

const PlanItemV1Schema = z.object({
  key: CourseKey,
  attendance: z.enum(['sync', 'async']),
  status: z.enum(['planned', 'registered', 'enrolled']),
  locked: z.boolean(),
  correctionId: z.string().max(100).optional(),
}).strict();

const PlanItemV2Schema = PlanItemV1Schema.extend({
  stage1Result: z.enum(['got', 'lost']).optional(),
  result: z.enum(['got', 'wait', 'lost', 'dropped']).optional(),
}).strict();

const InternshipSchema = z.object({
  targetDays: z.number(),
  start: Clock,
  end: Clock,
  mode: z.enum(['auto', 'fixed']),
  fixedDays: z.record(z.string().regex(/^[1-5]$/), z.enum(['none', 'full', 'morning', 'afternoon'])),
}).strict().refine((settings) => validateInternshipSettings(settings) === null);

function makeDataSchema(itemSchema: typeof PlanItemV1Schema | typeof PlanItemV2Schema) {
  const planSchema = z.object({
    id: z.string().regex(/^plan-\d{1,4}$/),
    name: z.string().trim().min(1).max(40),
    auto: z.boolean(),
    items: z.array(itemSchema).max(100),
  }).strict();

  const plannerSchema = z.object({
    candidates: z.array(CourseKey).max(600),
    plans: z.array(planSchema).min(1).max(30),
    activePlanId: z.string().regex(/^plan-\d{1,4}$/),
    preferences: z.object({
      freeDays: z.array(z.number().int().min(1).max(7)).max(7),
      internship: InternshipSchema,
      noEarly: z.boolean().optional(),
    }).strict(),
  }).strict().refine((planner) => planner.plans.some(({ id }) => id === planner.activePlanId));

  const termSchema = z.object({
    planner: plannerSchema,
    manualCourses: z.array(ManualCourseSchema).max(100),
    deletedKeys: z.array(CourseKey).max(600),
  }).strict();

  const IdList = z.array(SafeId).max(100);
  const profileSchema = z.object({
    level: z.enum(['undergrad', 'graduate']).optional(),
    year: z.number().int().min(1).max(7).optional(),
    additionalMajor: z.enum(['none', 'minor', 'double']).optional(),
    /** 系級，例「會計二甲」：只收中文與英文字母（地政系的「土管」、英文班別）。 */
    className: z.string().regex(/^[\p{Script=Han}A-Za-z]{2,20}$/u).optional(),
    programs: IdList.optional(),
    prerequisites: IdList.optional(),
    conditionIds: IdList.optional(),
    rejectedConditionIds: IdList.optional(),
  }).strict();

  const conditionSchema = z.object({
    id: SafeId,
    label: z.string().trim().min(1).max(100),
    category: z.string().max(40),
    description: z.string().max(300),
    source: z.enum(['course', 'custom']),
  }).strict();

  return {
    conditionSchema,
    dataSchema: z.object({
      profile: profileSchema,
      customConditions: z.array(conditionSchema).max(100),
      terms: z.record(z.string().regex(/^\d{4}$/), termSchema),
    }).strict(),
  };
}

const { dataSchema: DataV1Schema } = makeDataSchema(PlanItemV1Schema);
const { conditionSchema: ConditionSchema, dataSchema: DataV2Schema } = makeDataSchema(PlanItemV2Schema);

// ---------- 只挑已知欄位（防止夾帶欄位寫出） ----------

const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

function pickInternship(settings: InternshipSettings): InternshipSettings {
  return { targetDays: settings.targetDays, start: settings.start, end: settings.end, mode: settings.mode, fixedDays: { ...settings.fixedDays } };
}

function pickItem(item: PlanItem, includeResults: boolean): PlanItem {
  return defined({
    key: item.key,
    attendance: item.attendance,
    status: item.status,
    locked: item.locked,
    correctionId: item.correctionId,
    ...(includeResults ? { stage1Result: item.stage1Result, result: item.result } : {}),
  });
}

function pickPlan(plan: Plan, includeResults: boolean): Plan {
  return { id: plan.id, name: plan.name, auto: plan.auto, items: plan.items.map((item) => pickItem(item, includeResults)) };
}

function pickManual(course: ScheduleCourse): ScheduleCourse {
  return defined({
    key: course.key,
    title: course.title,
    itemType: course.itemType,
    credits: course.credits,
    source: course.source,
    meetings: course.meetings.map(({ day, start, end, label }) => ({ day, start, end, label })),
    events: course.events.map((event) => defined({ ...event })),
    delivery: { mode: course.delivery.mode, asyncAllowed: course.delivery.asyncAllowed, defaultAttendance: course.delivery.defaultAttendance },
    eligibility: {},
    note: course.note,
  });
}

function pickData(data: StoredData, includeResults = true): StoredData {
  const profile = data.profile;
  return {
    profile: defined({
      level: profile.level,
      year: profile.year,
      additionalMajor: profile.additionalMajor,
      className: profile.className,
      programs: profile.programs ? [...profile.programs] : undefined,
      prerequisites: profile.prerequisites ? [...profile.prerequisites] : undefined,
      conditionIds: profile.conditionIds ? [...profile.conditionIds] : undefined,
      rejectedConditionIds: profile.rejectedConditionIds ? [...profile.rejectedConditionIds] : undefined,
    }),
    customConditions: data.customConditions.map(({ id, label, category, description, source }) => ({ id, label, category, description, source })),
    terms: Object.fromEntries(Object.entries(data.terms).map(([term, workspace]) => [term, {
      planner: {
        candidates: [...workspace.planner.candidates],
        plans: workspace.planner.plans.map((plan) => pickPlan(plan, includeResults)),
        activePlanId: workspace.planner.activePlanId,
        preferences: {
          freeDays: [...workspace.planner.preferences.freeDays],
          internship: pickInternship(workspace.planner.preferences.internship),
          ...(workspace.planner.preferences.noEarly !== undefined ? { noEarly: workspace.planner.preferences.noEarly } : {}),
        },
      },
      manualCourses: workspace.manualCourses.map(pickManual),
      deletedKeys: [...workspace.deletedKeys],
    }])),
  };
}

// ---------- 讀寫 ----------

type Parsed<T> = { ok: true; value: T } | { ok: false; code: StorageErrorCode };

function parseJson(raw: string): Parsed<unknown> {
  const result = parseUntrustedJson(raw, MAX_RAW_LENGTH);
  if (result.ok) return result;
  return { ok: false, code: result.code === 'PROTOTYPE_KEY' ? 'INVALID_STATE' : result.code };
}

function validateData(value: unknown, version: 1 | 2): Parsed<StoredData> {
  const schema = version === 1 ? DataV1Schema : DataV2Schema;
  const result = schema.safeParse(value);
  return result.success ? { ok: true, value: result.data as StoredData } : { ok: false, code: 'INVALID_STATE' };
}

interface ParsedEnvelope {
  data: StoredData;
  version: 1 | 2;
  v1Fingerprint?: string;
}

function parseEnvelopeDetailed(raw: string, format: string): Parsed<ParsedEnvelope> {
  const json = parseJson(raw);
  if (!json.ok) return json;
  const envelope = json.value as { format?: unknown; version?: unknown; data?: unknown; v1Fingerprint?: unknown } | null;
  if (!envelope || typeof envelope !== 'object' || envelope.format !== format) return { ok: false, code: 'INVALID_FORMAT' };
  if (typeof envelope.version !== 'number' || !Number.isInteger(envelope.version) || envelope.version < 1 || envelope.version > CURRENT_VERSION) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }
  const version = envelope.version as 1 | 2;
  const validated = validateData(envelope.data, version);
  if (!validated.ok) return validated;
  return {
    ok: true,
    value: {
      data: validated.value,
      version,
      ...(typeof envelope.v1Fingerprint === 'string' ? { v1Fingerprint: envelope.v1Fingerprint } : {}),
    },
  };
}

function parseEnvelope(raw: string, format: string): Parsed<StoredData> {
  const detailed = parseEnvelopeDetailed(raw, format);
  return detailed.ok ? { ok: true, value: detailed.value.data } : detailed;
}

/** v1 被舊版改過時：以 v1 的課表、順序與身分為準，再把 v2 裡還對得上的結果標記接回來。 */
function reconcileV1WithV2Results(v1Data: StoredData, v2Data: StoredData): StoredData {
  const mergedTerms: Record<string, TermWorkspace> = {};
  for (const [term, v1Ws] of Object.entries(v1Data.terms)) {
    const v2Ws = v2Data.terms[term];
    if (!v2Ws) {
      mergedTerms[term] = v1Ws;
      continue;
    }
    const v2PlansById = new Map(v2Ws.planner.plans.map((p) => [p.id, p]));
    // 跨方案備用對照（同課在同方案找不到時不亂套，只對同 planId 或同 term 單一主方案）
    const plans = v1Ws.planner.plans.map((v1Plan) => {
      const v2Plan = v2PlansById.get(v1Plan.id);
      if (!v2Plan) return v1Plan;
      const v2ItemsByKey = new Map(v2Plan.items.map((item) => [item.key, item]));
      return {
        ...v1Plan,
        items: v1Plan.items.map((item) => {
          const old = v2ItemsByKey.get(item.key);
          if (!old) return item;
          return defined({
            ...item,
            stage1Result: old.stage1Result,
            result: old.result,
          });
        }),
      };
    });
    mergedTerms[term] = { ...v1Ws, planner: { ...v1Ws.planner, plans } };
  }
  return { ...v1Data, terms: mergedTerms };
}

export function serializeData(data: StoredData): string {
  const v1Json = JSON.stringify({ format: FORMAT, version: 1, data: pickData(data, false) });
  return JSON.stringify({ format: FORMAT, version: CURRENT_VERSION, v1Fingerprint: computeFingerprint(v1Json), data: pickData(data, true) });
}

export class StorageWriteError extends Error {
  constructor(message = '資料超出可保存的範圍，沒有存檔。') {
    super(message);
    this.name = 'StorageWriteError';
  }
}

const V1_TO_V2_KEY: Readonly<Record<string, string>> = {
  [STORAGE_KEY]: STORAGE_V2_KEY,
  [BACKUP_KEY]: BACKUP_V2_KEY,
  [PRE_IMPORT_KEY]: PRE_IMPORT_V2_KEY,
};

/** 寫入前用讀取時同一套規則檢查；不合格就丟出 StorageWriteError，原本的資料不動。同時雙寫 v2 與去掉結果欄位的嚴格 v1。 */
export function saveStoredData(storage: StorageLike, data: StoredData, key = STORAGE_KEY): void {
  const pickedV2 = pickData(data, true);
  const pickedV1 = pickData(data, false);
  if (!DataV2Schema.safeParse(pickedV2).success || !DataV1Schema.safeParse(pickedV1).success) {
    throw new StorageWriteError();
  }
  const v1Json = JSON.stringify({ format: FORMAT, version: 1, data: pickedV1 });
  const v2Json = JSON.stringify({ format: FORMAT, version: CURRENT_VERSION, v1Fingerprint: computeFingerprint(v1Json), data: pickedV2 });
  const pairedV2Key = V1_TO_V2_KEY[key];
  if (pairedV2Key) {
    storage.setItem(key, v1Json);
    storage.setItem(pairedV2Key, v2Json);
  } else {
    storage.setItem(key, v2Json);
  }
}

export interface LoadResult {
  data: StoredData;
  source: 'main' | 'backup' | 'empty';
  /** 主資料無法讀取的原因；主資料不會被清除，可提示使用者。 */
  error?: StorageErrorCode;
  /** 偵測到舊版曾修改過 campusward:v1，已以 v1 課表為準並接回 v2 結果標記。 */
  reconciled?: boolean;
}

function preserveCorrupt(storage: StorageLike, corruptKey: string, raw: string): void {
  try {
    if (!storage.getItem(corruptKey)) storage.setItem(corruptKey, raw);
  } catch {
    // 空間不足時無法另存；主資料本身仍未被動到。
  }
}

export function loadStoredData(storage: StorageLike): LoadResult {
  const mainV2 = storage.getItem(STORAGE_V2_KEY);
  const mainV1 = storage.getItem(STORAGE_KEY);
  const backupV2 = storage.getItem(BACKUP_V2_KEY);
  const backupV1 = storage.getItem(BACKUP_KEY);

  if (mainV2 === null && mainV1 === null && backupV2 === null && backupV1 === null) {
    return { data: createEmptyData(), source: 'empty' };
  }

  let error: StorageErrorCode | undefined;

  if (mainV2 !== null) {
    const parsedV2 = parseEnvelopeDetailed(mainV2, FORMAT);
    if (parsedV2.ok) {
      if (mainV1 !== null && parsedV2.value.v1Fingerprint && computeFingerprint(mainV1) !== parsedV2.value.v1Fingerprint) {
        const parsedV1 = parseEnvelopeDetailed(mainV1, FORMAT);
        if (parsedV1.ok) {
          return {
            data: reconcileV1WithV2Results(parsedV1.value.data, parsedV2.value.data),
            source: 'main',
            reconciled: true,
          };
        }
      }
      return { data: parsedV2.value.data, source: 'main' };
    }
    preserveCorrupt(storage, CORRUPT_V2_KEY, mainV2);
    error = parsedV2.code;
  }

  if (mainV1 !== null) {
    const parsedV1 = parseEnvelope(mainV1, FORMAT);
    if (parsedV1.ok) return { data: parsedV1.value, source: 'main', ...(error ? { error } : {}) };
    preserveCorrupt(storage, CORRUPT_KEY, mainV1);
    error ??= parsedV1.code;
  }

  for (const backup of [backupV2, backupV1]) {
    if (backup === null) continue;
    const parsedBackup = parseEnvelope(backup, FORMAT);
    if (parsedBackup.ok) return { data: parsedBackup.value, source: 'backup', ...(error ? { error } : {}) };
  }

  return { data: createEmptyData(), source: 'empty', ...(error ? { error } : {}) };
}

export function readPreImportCopy(storage: StorageLike): StoredData | null {
  // 若舊版（v1）已透過「還原匯入前資料」把 PRE_IMPORT_KEY 清成空字串，不再回傳過期的 PRE_IMPORT_V2_KEY。
  const rawV1 = storage.getItem(PRE_IMPORT_KEY);
  if (rawV1 === '') return null;
  for (const key of [PRE_IMPORT_V2_KEY, PRE_IMPORT_KEY]) {
    const raw = storage.getItem(key);
    if (!raw) continue;
    const parsed = parseEnvelope(raw, FORMAT);
    if (parsed.ok) return parsed.value;
  }
  return null;
}

const sameData = (first: StoredData, second: StoredData) => JSON.stringify(pickData(first)) === JSON.stringify(pickData(second));

/**
 * 留一份匯入前的資料（data＝目前的資料），還原時回到最近一次匯入前，兩次匯入中間加的課才不會不見。
 * next＝要匯入的資料：和目前一模一樣時（同一個檔案連按兩次）這次匯入不會改變什麼，保留先前那份，不然最初的資料就還原不回來了。
 */
export function savePreImportCopy(storage: StorageLike, data: StoredData, next?: StoredData): void {
  if (next && sameData(data, next) && readPreImportCopy(storage)) return;
  saveStoredData(storage, data, PRE_IMPORT_KEY);
}

export function clearPreImportCopy(storage: StorageLike): void {
  storage.setItem(PRE_IMPORT_KEY, '');
  storage.setItem(PRE_IMPORT_V2_KEY, '');
}

/** 清除 v1 與 v2 所有儲存位置。 */
export function clearAllStoredKeys(storage: StorageLike): void {
  const empty = createEmptyData();
  try {
    saveStoredData(storage, empty, BACKUP_KEY);
    storage.setItem(PRE_IMPORT_KEY, '');
    storage.setItem(PRE_IMPORT_V2_KEY, '');
    storage.setItem(CORRUPT_KEY, '');
    storage.setItem(CORRUPT_V2_KEY, '');
  } catch {
    // 備份位置寫不進去不影響清除主資料。
  }
  saveStoredData(storage, empty, STORAGE_KEY);
}

/** 另一個分頁寫入時（storage 事件）：監聽 v2 與 v1，收到 v1 事件時若提供現行 v2 資料會保留結果標記。 */
export function readExternalChange(
  event: { key: string | null; newValue: string | null },
  currentV2?: StoredData,
): { data: StoredData; notice: string } | null {
  if ((event.key !== STORAGE_V2_KEY && event.key !== STORAGE_KEY) || event.newValue === null) return null;
  const parsed = parseEnvelope(event.newValue, FORMAT);
  if (!parsed.ok) return null;
  const data = event.key === STORAGE_KEY && currentV2
    ? reconcileV1WithV2Results(parsed.value, currentV2)
    : parsed.value;
  return { data, notice: '另一個分頁更新了你的課表，已載入最新版本。' };
}

// ---------- 匯出入 ----------

export function exportTransfer(data: StoredData, exportedAt: string): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: CURRENT_VERSION, exportedAt, data: pickData(data, true) }, null, 2);
}

export interface ImportSummary {
  terms: string[];
  candidates: number;
  scheduled: number;
  manualCourses: number;
  skippedCourses: number;
  replacesSettings: boolean;
  /** 舊站存檔才有：這份資料歸到哪個學期、怎麼判斷的。source 是 assumed 時只是先放在 legacyTerm，畫面要說明並讓學生改。 */
  legacyTerm?: LegacyTerm;
}

export interface LegacyTerm {
  term: string;
  /** file＝存檔裡寫了學期；courses＝課號和課名對得上那個學期的課；assumed＝看不出來，用呼叫端給的學期。 */
  source: 'file' | 'courses' | 'assumed';
}

export interface ImportOptions {
  /** 舊站存檔看不出學期時歸到這個學期。 */
  legacyTerm?: string;
  /** 各學期的官方課程（學期代碼 → 課程），用來比對舊站存檔是哪個學期的；有幾個學期就給幾個。學生自己選了學期時不要給。 */
  termCourses?: Readonly<Record<string, readonly { code: string; title: string }[]>>;
}

export type ImportPreview =
  | { valid: true; data: StoredData; summary: ImportSummary }
  | { valid: false; error: { code: StorageErrorCode; message: string } };

const invalid = (code: StorageErrorCode): ImportPreview => ({ valid: false, error: { code, message: ERROR_MESSAGES[code] } });

function summarize(data: StoredData, skippedCourses: number, replacesSettings: boolean): ImportSummary {
  const workspaces = Object.values(data.terms);
  return {
    terms: Object.keys(data.terms),
    candidates: workspaces.reduce((total, { planner }) => total + planner.candidates.length, 0),
    scheduled: workspaces.reduce((total, { planner }) => total + (planner.plans.find(({ id }) => id === planner.activePlanId)?.items.length ?? 0), 0),
    manualCourses: workspaces.reduce((total, { manualCourses }) => total + manualCourses.length, 0),
    skippedCourses,
    replacesSettings,
  };
}

export function previewImport(raw: string, _current: StoredData, { legacyTerm, termCourses }: ImportOptions = {}): ImportPreview {
  const json = parseJson(raw);
  if (!json.ok) return invalid(json.code);
  const document = json.value as { format?: unknown; version?: unknown; state?: unknown } | null;
  if (!document || typeof document !== 'object' || Array.isArray(document)) return invalid('INVALID_FORMAT');

  if (document.format === EXPORT_FORMAT || document.format === FORMAT) {
    const parsed = parseEnvelope(raw, String(document.format));
    if (!parsed.ok) return invalid(parsed.code);
    return { valid: true, data: parsed.value, summary: summarize(parsed.value, 0, Object.keys(parsed.value.profile).length > 0) };
  }

  const isLegacyTransfer = document.format === 'sunbreak-planner';
  const isLegacyStorage = document.format === undefined && [3, 4, 5, 6].includes(document.version as number) && Boolean(document.state);
  if (!isLegacyTransfer && !isLegacyStorage) return invalid('INVALID_FORMAT');
  if (isLegacyTransfer && document.version !== 1) return invalid('UNSUPPORTED_VERSION');
  if (invalidLegacyState(document.state)) return invalid('INVALID_STATE');
  const state = document.state as Record<string, unknown>;
  const found = legacyTermInFile(document, state) ?? legacyTermByCourses(state, termCourses ?? {});
  if (found) return convertLegacy(state, found);
  if (!legacyTerm || !/^\d{4}$/.test(legacyTerm)) return invalid('LEGACY_TERM_REQUIRED');
  return convertLegacy(state, { term: legacyTerm, source: 'assumed' });
}

/** 匯入前把目前資料備份到 BACKUP_KEY；回傳目前資料，存回去即可復原。 */
export function applyImport(storage: StorageLike, preview: Extract<ImportPreview, { valid: true }>, current: StoredData): { previous: StoredData } {
  saveStoredData(storage, current, BACKUP_KEY);
  saveStoredData(storage, preview.data);
  return { previous: current };
}

// ---------- 舊站資料 ----------

const SAFE_LEGACY_ID = /^[A-Za-z0-9._:-]{1,120}$/;
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isIdList = (value: unknown) => Array.isArray(value) && value.every((id) => typeof id === 'string' && SAFE_LEGACY_ID.test(id));

function invalidLegacyInternship(settings: Record<string, unknown>): boolean {
  if (typeof settings.targetDays !== 'number' || !['auto', 'fixed'].includes(settings.mode as string) || validateInternshipSettings(settings)) return true;
  if (settings.fixedDays === undefined) return false;
  if (!isObject(settings.fixedDays)) return true;
  return Object.entries(settings.fixedDays).some(([day, mode]) => !/^[1-5]$/.test(day) || !['none', 'full', 'morning', 'afternoon'].includes(mode as string));
}

function invalidLegacyState(state: unknown): boolean {
  if (!isObject(state)) return true;
  for (const field of ['selectedIds', 'lockedCourseIds', 'deletedCourseIds']) {
    if (state[field] !== undefined && !isIdList(state[field])) return true;
  }
  if (state.addedCourses !== undefined && !Array.isArray(state.addedCourses)) return true;
  if ((state.addedCourses as unknown[] | undefined)?.some((course) => (
    !isObject(course) || typeof course.id !== 'string' || !SAFE_LEGACY_ID.test(course.id) || typeof course.title !== 'string' || !course.title.trim()
  ))) return true;
  for (const field of ['attendance', 'courseOptions', 'internshipSettings', 'profile']) {
    if (state[field] !== undefined && !isObject(state[field])) return true;
  }
  if (isObject(state.internshipSettings) && invalidLegacyInternship(state.internshipSettings)) return true;
  if (state.customConditions !== undefined && !Array.isArray(state.customConditions)) return true;
  return false;
}

function legacyCode(id: string, sectionCode: unknown): string | undefined {
  return typeof sectionCode === 'string' && /^[0-9A-Z]{9}$/.test(sectionCode) ? sectionCode : /^ai-([0-9A-Z]{9})$/.exec(id)?.[1];
}

function legacyKey(id: string, sectionCode: unknown, term: string): string | null {
  if (/^manual-\d{1,6}$/.test(id)) return id;
  const code = legacyCode(id, sectionCode);
  return code ? `${term}:${code}` : null;
}

const legacyCourses = (state: Record<string, unknown>) => (state.addedCourses as Record<string, unknown>[] | undefined) ?? [];

/** 存檔裡直接寫的學期：學期欄位，或課程附的官方課綱網址（…/teaschm/<學期>/…）。寫了不只一個學期就當作看不出來。 */
function legacyTermInFile(document: object, state: Record<string, unknown>): LegacyTerm | null {
  const courses = legacyCourses(state);
  const written = [document as Record<string, unknown>, state, ...courses]
    .flatMap((source) => [source.term, source.semester, source.termCode])
    .filter((value) => typeof value === 'string' || typeof value === 'number')
    .map(String);
  const linked = [...JSON.stringify(courses).matchAll(/\/teaschm\/(\d{4})\//g)].map(([, term = '']) => term);
  const terms = new Set([...written, ...linked].flatMap((value) => {
    const term = parseTerm(value);
    return term ? [formatTerm(term)] : [];
  }));
  return terms.size === 1 ? { term: [...terms][0]!, source: 'file' } : null;
}

/** 用課號（有課名就連課名）比對各學期的課：超過一半對得上、而且比其他學期都多才算數；少數巧合或兩學期都有的課不算。 */
function legacyTermByCourses(state: Record<string, unknown>, termCourses: NonNullable<ImportOptions['termCourses']>): LegacyTerm | null {
  const plain = (title: string) => title.normalize('NFKC').replace(/\s+/g, '');
  const wanted = new Map<string, string | null>();
  ((state.selectedIds as string[] | undefined) ?? []).forEach((id) => {
    const code = legacyCode(id, undefined);
    if (code) wanted.set(code, null);
  });
  legacyCourses(state).forEach((course) => {
    const code = legacyCode(String(course.id), course.sectionCode);
    if (code) wanted.set(code, plain(String(course.title)));
  });
  const scores = Object.entries(termCourses).map(([term, courses]) => ({
    term,
    hits: courses.filter(({ code, title }) => wanted.has(code) && (wanted.get(code) ?? plain(title)) === plain(title)).length,
  })).sort((first, second) => second.hits - first.hits);
  const [best, next] = scores;
  if (!best || !parseTerm(best.term) || best.hits * 2 <= wanted.size || best.hits === next?.hits) return null;
  return { term: best.term, source: 'courses' };
}

function legacyManualCourse(course: Record<string, unknown>, key: string): ScheduleCourse | null {
  const schedule = isObject(course.schedule) ? course.schedule : null;
  const isAsync = course.attendance === 'async' || course.asyncAllowed === true;
  const itemType = course.itemType === 'course' || course.itemType === undefined ? 'course' : course.itemType === 'club' ? 'club' : 'activity';
  const credits = itemType === 'course' ? Number(course.credits ?? 0) : 0;
  if (!Number.isFinite(credits) || credits < 0 || credits > 12) return null;
  const meeting = schedule && !isAsync
    ? { day: Number(schedule.day), start: Number(schedule.start), end: Number(schedule.end), label: String(schedule.label ?? '').slice(0, 100) }
    : null;
  const minute = (value: number) => Number.isInteger(value) && value >= 0 && value <= 1440;
  if (meeting && !(Number.isInteger(meeting.day) && meeting.day >= 1 && meeting.day <= 7 && minute(meeting.start) && minute(meeting.end) && meeting.start < meeting.end)) {
    return null;
  }
  const meetings = meeting ? [meeting] : [];
  return {
    key,
    title: String(course.title).trim().slice(0, 100),
    itemType,
    credits,
    source: 'manual',
    meetings,
    events: [],
    delivery: isAsync
      ? { mode: 'asynchronous', asyncAllowed: true, defaultAttendance: 'async' }
      : { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
    eligibility: {},
    note: itemType === 'course' ? '手動新增，尚未查證官方資料' : '自訂每週行程',
  };
}

function legacyProfile(profile: unknown): IdentityProfile {
  if (!isObject(profile)) return {};
  const list = (value: unknown) => (isIdList(value) ? [...(value as string[])] : undefined);
  const result: IdentityProfile = defined({
    level: profile.level === 'undergrad' || profile.level === 'graduate' ? profile.level : undefined,
    year: typeof profile.year === 'number' && Number.isInteger(profile.year) && profile.year >= 1 && profile.year <= 7 ? profile.year : undefined,
    programs: list(profile.programs),
    prerequisites: list(profile.prerequisites),
    conditionIds: list(profile.conditionIds),
    rejectedConditionIds: list(profile.rejectedConditionIds),
  });
  const conditionIds = profileConditionIds(result);
  return conditionIds.length ? { ...result, conditionIds } : result;
}

/** state 要先通過 invalidLegacyState。 */
function convertLegacy(legacy: Record<string, unknown>, legacyTerm: LegacyTerm): ImportPreview {
  const { term } = legacyTerm;
  let skipped = 0;
  const idToKey = new Map<string, string>();
  const manualCourses: ScheduleCourse[] = [];
  const candidates: string[] = [];
  legacyCourses(legacy).forEach((course) => {
    const id = String(course.id);
    const key = legacyKey(id, course.sectionCode, term);
    if (!key || idToKey.has(id)) {
      skipped += 1;
      return;
    }
    if (key.startsWith('manual-')) {
      const manual = legacyManualCourse(course, key);
      if (!manual) {
        skipped += 1;
        return;
      }
      manualCourses.push(manual);
    }
    idToKey.set(id, key);
    candidates.push(key);
  });
  const resolve = (id: string) => idToKey.get(id) ?? legacyKey(id, undefined, term);
  const attendance = isObject(legacy.attendance) ? legacy.attendance : {};
  const locked = new Set((legacy.lockedCourseIds as string[] | undefined) ?? []);
  const items: PlanItem[] = [];
  ((legacy.selectedIds as string[] | undefined) ?? []).forEach((id) => {
    const key = resolve(id);
    if (!key || (key.startsWith('manual-') && !idToKey.has(id))) {
      skipped += 1;
      return;
    }
    if (items.some((item) => item.key === key)) return;
    if (!candidates.includes(key)) candidates.push(key);
    items.push({ key, attendance: attendance[id] === 'async' ? 'async' : 'sync', status: 'planned', locked: locked.has(id) });
  });
  const planner = createPlannerState();
  planner.candidates = candidates;
  planner.plans[0]!.items = items;
  if (isObject(legacy.internshipSettings)) {
    const settings = legacy.internshipSettings as unknown as InternshipSettings;
    planner.preferences.internship = { ...DEFAULT_INTERNSHIP_SETTINGS, ...pickInternship({ ...settings, fixedDays: settings.fixedDays ?? {} }) };
  }
  const deletedKeys = ((legacy.deletedCourseIds as string[] | undefined) ?? [])
    .map((id) => legacyKey(id, undefined, term))
    .filter((key): key is string => Boolean(key) && !key!.startsWith('manual-'));
  const customConditions = ((legacy.customConditions as unknown[] | undefined) ?? [])
    .filter((condition) => ConditionSchema.safeParse(condition).success) as ConditionDefinition[];
  const data: StoredData = {
    profile: legacyProfile(legacy.profile),
    customConditions,
    terms: { [term]: { planner, manualCourses, deletedKeys } },
  };
  const validated = validateData(pickData(data, true), 2);
  if (!validated.ok) return invalid('INVALID_STATE');
  return {
    valid: true,
    data: validated.value,
    summary: { ...summarize(validated.value, skipped, Boolean(legacy.profile || legacy.internshipSettings)), legacyTerm },
  };
}
