export type ComplianceStatus = 'PENDIENTE' | 'CUMPLIÓ' | 'NO CUMPLIÓ';

export type AppUserRole = 'USUARIO' | 'ADMINISTRADOR';

export type ActivityActionType = 'CAMBIO_ESTADO' | 'CAMBIO_CONTRASENA';

export interface AppUserRecord {
  id: string;
  username: string;
  passcodeHash: string;
  role: AppUserRole;
  seccionAsignada: string;
  createdAtMs: number;
}

export interface ActivityLogRecord {
  id: string;
  actorUsername: string;
  actorRole: AppUserRole;
  actorSeccion: string;
  actionType: ActivityActionType;
  targetRef: string;
  detail: string;
  createdAtMs: number;
}

export interface AppConfigData {
  encabezadoInstitucional: string;
  seccionesPlanaMayor: string[];
  destinatarios: string[];
}

export interface RequerimientoFormData {
  nroRegistro: string;
  tipoDoc: string;
  unidad: string;
  seccion: string;
  nroDoc: string;
  fecha: string;
  sintesis: string;
  seccionResp: string;
  destinatario: string;
  fechaReq: string;
  estadoCumpl: ComplianceStatus;
  fechaCumpl: string;
}

export interface RequerimientoRecord extends RequerimientoFormData {
  id: string;
  createdAtMs: number;
}

/**
 * Volumetric bounds synchronized verbatim with firebase-blueprint.json & firestore.rules.
 */
export const REQUERIMIENTO_LIMITS = {
  nroRegistro: { min: 1, max: 30 },
  tipoDoc: { min: 1, max: 40 },
  unidad: { min: 1, max: 80 },
  seccion: { min: 1, max: 80 },
  nroDoc: { min: 1, max: 40 },
  fecha: { min: 1, max: 20 },
  sintesis: { min: 1, max: 1200 },
  seccionResp: { min: 1, max: 40 },
  destinatario: { min: 0, max: 60 },
  fechaReq: { min: 0, max: 20 },
  estadoCumpl: { min: 1, max: 20 },
  fechaCumpl: { min: 0, max: 30 },
} as const;

export const APP_USER_LIMITS = {
  username: { min: 2, max: 50 },
  passcode: { min: 4, max: 64 },
  seccionAsignada: { min: 0, max: 40 },
} as const;

export const APP_CONFIG_LIMITS = {
  encabezadoInstitucional: { min: 0, max: 160 },
  seccionMaxLen: 40,
  maxSecciones: 30,
  destinatarioMaxLen: 60,
  maxDestinatarios: 60,
} as const;

export const PLANA_MAYOR_SUGGESTIONS = [
  'G-1',
  'G-2',
  'G-3',
  'G-4',
  'SAAD G-4',
  'SAC.',
  'SIPD.',
  'SFAC.',
] as const;

export const DEFAULT_APP_CONFIG: AppConfigData = {
  encabezadoInstitucional: '',
  seccionesPlanaMayor: [...PLANA_MAYOR_SUGGESTIONS],
  destinatarios: [],
};

export const COMPLIANCE_STATUS_OPTIONS: readonly ComplianceStatus[] = [
  'PENDIENTE',
  'CUMPLIÓ',
  'NO CUMPLIÓ',
] as const;

const SPANISH_MONTHS = [
  'ENE',
  'FEB',
  'MAR',
  'ABR',
  'MAY',
  'JUN',
  'JUL',
  'AGO',
  'SEP',
  'OCT',
  'NOV',
  'DIC',
] as const;

export function formatCurrentMilitaryDate(date: Date = new Date()): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = SPANISH_MONTHS[date.getMonth()] ?? 'ENE';
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

export function resolveComplianceState(
  row: Pick<Partial<RequerimientoFormData>, 'estadoCumpl' | 'fechaCumpl'>,
): ComplianceStatus {
  const rawStatus = (row.estadoCumpl ?? '').trim().toUpperCase();
  if (
    rawStatus === 'PENDIENTE' ||
    rawStatus === 'CUMPLIÓ' ||
    rawStatus === 'NO CUMPLIÓ'
  ) {
    return rawStatus;
  }

  const rawDate = (row.fechaCumpl ?? '').trim().toUpperCase();
  if (rawDate === 'NO CUMPLIÓ') return 'NO CUMPLIÓ';
  if (!rawDate || rawDate === 'PENDIENTE') return 'PENDIENTE';
  return 'CUMPLIÓ';
}

export function resolveComplianceDate(
  row: Pick<Partial<RequerimientoFormData>, 'estadoCumpl' | 'fechaCumpl'>,
): string {
  if (resolveComplianceState(row) !== 'CUMPLIÓ') return '';
  const rawDate = (row.fechaCumpl ?? '').trim().toUpperCase();
  if (!rawDate || rawDate === 'PENDIENTE' || rawDate === 'NO CUMPLIÓ') {
    return '';
  }
  return rawDate;
}

export function isCircularDocument(tipoDoc: string): boolean {
  return tipoDoc.trim().toUpperCase().includes('CIRCULAR');
}

const MONTH_NAME_TO_INDEX: Record<string, number> = {
  ENE: 0,
  ENERO: 0,
  JAN: 0,
  FEB: 1,
  FEBRERO: 1,
  MAR: 2,
  MARZO: 2,
  ABR: 3,
  ABRIL: 3,
  APR: 3,
  MAY: 4,
  MAYO: 4,
  JUN: 5,
  JUNIO: 5,
  JUL: 6,
  JULIO: 6,
  AGO: 7,
  AGOSTO: 7,
  AUG: 7,
  SEP: 8,
  SEPT: 8,
  SET: 8,
  SEPTIEMBRE: 8,
  OCT: 9,
  OCTUBRE: 9,
  NOV: 10,
  NOVIEMBRE: 10,
  DIC: 11,
  DICIEMBRE: 11,
  DEC: 11,
};

function buildValidatedLocalDate(year: number, monthIndex: number, day: number): Date | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthIndex) ||
    !Number.isInteger(day) ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const candidate = new Date(year, monthIndex, day);
  if (
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== monthIndex ||
    candidate.getDate() !== day
  ) {
    return null;
  }
  return candidate;
}

export function parseMilitaryDate(rawValue: string): Date | null {
  const clean = rawValue.trim().toUpperCase();
  if (!clean) return null;

  // Match DD-MMM-AAAA or DD/MMM/AA or DD MMM AAAA (optionally inside surrounding text)
  const textMonthMatch = clean.match(/\b(\d{1,2})[-/.\s]([A-Z]{3,10})[-/.\s](\d{2,4})\b/);
  if (textMonthMatch) {
    const day = Number.parseInt(textMonthMatch[1], 10);
    const monthIndex = MONTH_NAME_TO_INDEX[textMonthMatch[2]];
    const rawYear = Number.parseInt(textMonthMatch[3], 10);
    const year = textMonthMatch[3].length === 2 ? 2000 + rawYear : rawYear;
    if (monthIndex !== undefined) {
      return buildValidatedLocalDate(year, monthIndex, day);
    }
  }

  // Match DD/MM/AAAA or DD-MM-AAAA
  const numericDmyMatch = clean.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (numericDmyMatch) {
    const day = Number.parseInt(numericDmyMatch[1], 10);
    const monthIndex = Number.parseInt(numericDmyMatch[2], 10) - 1;
    const rawYear = Number.parseInt(numericDmyMatch[3], 10);
    const year = numericDmyMatch[3].length === 2 ? 2000 + rawYear : rawYear;
    return buildValidatedLocalDate(year, monthIndex, day);
  }

  // Match AAAA-MM-DD
  const isoMatch = clean.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1], 10);
    const monthIndex = Number.parseInt(isoMatch[2], 10) - 1;
    const day = Number.parseInt(isoMatch[3], 10);
    return buildValidatedLocalDate(year, monthIndex, day);
  }

  return null;
}

function toLocalDayTimestamp(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export type ComplianceDeadlineTiming =
  | 'EN_PLAZO'
  | 'FUERA_DE_PLAZO'
  | 'VENCIDO'
  | 'SIN_PLAZO';

export interface ComplianceDeadlineInfo {
  status: ComplianceStatus;
  complianceDate: string;
  timing: ComplianceDeadlineTiming;
  statusLabel: string;
  isOverduePending: boolean;
}

export function evaluateComplianceDeadline(
  row: Pick<Partial<RequerimientoFormData>, 'estadoCumpl' | 'fechaCumpl' | 'fechaReq'>,
  referenceDate: Date = new Date(),
): ComplianceDeadlineInfo {
  const status = resolveComplianceState(row);
  const complianceDate = resolveComplianceDate(row);
  const reqDate = parseMilitaryDate(row.fechaReq ?? '');

  if (status === 'CUMPLIÓ') {
    const compDate = parseMilitaryDate(complianceDate);
    if (reqDate && compDate) {
      const onTime = toLocalDayTimestamp(compDate) <= toLocalDayTimestamp(reqDate);
      return {
        status,
        complianceDate,
        timing: onTime ? 'EN_PLAZO' : 'FUERA_DE_PLAZO',
        statusLabel: onTime ? 'CUMPLIÓ EN PLAZO' : 'CUMPLIÓ FUERA DE PLAZO',
        isOverduePending: false,
      };
    }

    return {
      status,
      complianceDate,
      timing: 'SIN_PLAZO',
      statusLabel: 'CUMPLIÓ',
      isOverduePending: false,
    };
  }

  if (status === 'PENDIENTE' && reqDate) {
    const isOverdue = toLocalDayTimestamp(referenceDate) > toLocalDayTimestamp(reqDate);
    return {
      status,
      complianceDate: '',
      timing: isOverdue ? 'VENCIDO' : 'SIN_PLAZO',
      statusLabel: isOverdue ? 'PLAZO VENCIDO' : 'PENDIENTE',
      isOverduePending: isOverdue,
    };
  }

  return {
    status,
    complianceDate: '',
    timing: 'SIN_PLAZO',
    statusLabel: status,
    isOverduePending: false,
  };
}

export function computeNextCorrelative(
  records: ReadonlyArray<Pick<RequerimientoRecord, 'nroRegistro'>>,
  date: Date = new Date(),
): string {
  const yearSuffix = String(date.getFullYear()).slice(-2);
  let maxNumber = 0;

  for (const record of records) {
    const raw = (record.nroRegistro || '').trim();
    const match = raw.match(/^(\d+)(?:\/(\d{2,4}))?$/);
    if (match) {
      const recordYear = match[2] ? match[2].slice(-2) : yearSuffix;
      if (recordYear !== yearSuffix) continue;

      const parsed = Number.parseInt(match[1], 10);
      if (!Number.isNaN(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }

  const nextNum = maxNumber + 1;
  const formattedNum = nextNum < 100 ? String(nextNum).padStart(3, '0') : String(nextNum);
  return `${formattedNum}/${yearSuffix}`;
}

export function buildSequentialCorrelative(baseRegistro: string, offset: number): string {
  const clean = baseRegistro.trim().toUpperCase();
  const match = clean.match(/^(\d+)(.*)$/);
  if (!match) {
    const yearSuffix = String(new Date().getFullYear()).slice(-2);
    const num = offset + 1;
    const padded = num < 100 ? String(num).padStart(3, '0') : String(num);
    return `${padded}/${yearSuffix}`;
  }
  const baseNum = Number.parseInt(match[1], 10);
  const suffix = match[2] || '';
  const nextNum = baseNum + offset;
  const minWidth = match[1].length >= 3 ? 3 : match[1].length;
  const formatted = String(nextNum).padStart(minWidth, '0');
  return `${formatted}${suffix}`.slice(0, REQUERIMIENTO_LIMITS.nroRegistro.max);
}

export function createEmptyRequerimientoForm(nroRegistro = ''): RequerimientoFormData {
  return {
    nroRegistro,
    tipoDoc: '',
    unidad: '',
    seccion: '',
    nroDoc: '',
    fecha: '',
    sintesis: '',
    seccionResp: '',
    destinatario: '',
    fechaReq: '',
    estadoCumpl: 'PENDIENTE',
    fechaCumpl: 'PENDIENTE',
  };
}

export function sanitizeRequerimientoForm(
  data: RequerimientoFormData,
): RequerimientoFormData {
  const clipUpper = (value: string, max: number) =>
    value.trim().toUpperCase().slice(0, max);

  const sanitizedFechaCumpl = clipUpper(
    data.fechaCumpl,
    REQUERIMIENTO_LIMITS.fechaCumpl.max,
  );
  const status = resolveComplianceState({
    estadoCumpl: data.estadoCumpl,
    fechaCumpl: sanitizedFechaCumpl,
  });

  return {
    nroRegistro: clipUpper(data.nroRegistro, REQUERIMIENTO_LIMITS.nroRegistro.max),
    tipoDoc: clipUpper(data.tipoDoc, REQUERIMIENTO_LIMITS.tipoDoc.max),
    unidad: clipUpper(data.unidad, REQUERIMIENTO_LIMITS.unidad.max),
    seccion: clipUpper(data.seccion, REQUERIMIENTO_LIMITS.seccion.max),
    nroDoc: clipUpper(data.nroDoc, REQUERIMIENTO_LIMITS.nroDoc.max),
    fecha: clipUpper(data.fecha, REQUERIMIENTO_LIMITS.fecha.max),
    sintesis: clipUpper(data.sintesis, REQUERIMIENTO_LIMITS.sintesis.max),
    seccionResp: clipUpper(data.seccionResp, REQUERIMIENTO_LIMITS.seccionResp.max),
    destinatario: clipUpper(data.destinatario, REQUERIMIENTO_LIMITS.destinatario.max),
    fechaReq: clipUpper(data.fechaReq, REQUERIMIENTO_LIMITS.fechaReq.max),
    estadoCumpl: status,
    fechaCumpl: sanitizedFechaCumpl || 'PENDIENTE',
  };
}
