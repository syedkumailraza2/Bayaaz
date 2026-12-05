// RFC 4180 CSV. Multi-line lyrics stay in one quoted cell. The BOM makes
// Excel/Numbers open the file as UTF-8 so Urdu/Hindi render correctly.
const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows, columns) {
  const lines = [columns.join(',')];
  for (const r of rows) lines.push(columns.map((c) => cell(r[c])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
