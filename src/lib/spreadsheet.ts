import * as XLSX from 'xlsx';
import { parseDelimitedText } from './csv';

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Array<Record<string, string>>;
  sheetName?: string;
  sheetNames?: string[];
  fileType: 'xlsx' | 'csv';
}

function normalizeRowsFromMatrix(matrix: unknown[][]): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  const stringMatrix = matrix
    .map((row) =>
      Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
    )
    .filter((row) => row.some((cell) => cell !== ''));

  if (stringMatrix.length < 1) {
    return { headers: [], rows: [] };
  }

  const seen = new Set<string>();
  const headers = stringMatrix[0].map((raw, idx) => {
    const base = raw || `Column_${idx + 1}`;
    let candidate = base;
    let suffix = 2;
    while (seen.has(candidate)) {
      candidate = `${base}_${suffix++}`;
    }
    seen.add(candidate);
    return candidate;
  });

  if (stringMatrix.length < 2) {
    return { headers, rows: [] };
  }

  const rows = stringMatrix.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      record[h] = cells[idx] ?? '';
    });
    return record;
  });

  return { headers, rows };
}

/**
 * Parses CSV, TSV, TXT, XLS, or XLSX files uploaded from the browser into normalized
 * header + string-valued row dictionaries ready for mapping/preview APIs.
 */
export async function parseSpreadsheetFile(
  file: File,
  preferredSheet?: string
): Promise<ParsedSpreadsheet> {
  const lowerName = file.name.toLowerCase();
  const isExcel =
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.xlsm') ||
    lowerName.endsWith('.xlsb') ||
    lowerName.endsWith('.ods');

  if (!isExcel) {
    const text = await file.text();
    const { headers, rows } = parseDelimitedText(text);
    return { headers, rows, fileType: 'csv' };
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetNames = workbook.SheetNames ?? [];
  if (sheetNames.length === 0) {
    return { headers: [], rows: [], sheetNames: [], fileType: 'xlsx' };
  }

  let targetSheet =
    preferredSheet && sheetNames.includes(preferredSheet)
      ? preferredSheet
      : sheetNames[0];

  if (!preferredSheet && sheetNames.length > 1) {
    for (const candidate of sheetNames) {
      const ws = workbook.Sheets[candidate];
      if (!ws) continue;
      const preview = XLSX.utils.sheet_to_json<unknown[]>(ws, {
        header: 1,
        defval: '',
        raw: false,
      });
      if (preview.some((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''))) {
        targetSheet = candidate;
        break;
      }
    }
  }

  const worksheet = workbook.Sheets[targetSheet];
  const matrix = worksheet
    ? XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: '',
        raw: false,
      })
    : [];

  const { headers, rows } = normalizeRowsFromMatrix(matrix);
  return {
    headers,
    rows,
    sheetName: targetSheet,
    sheetNames,
    fileType: 'xlsx',
  };
}
