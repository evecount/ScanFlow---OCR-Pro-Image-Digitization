export function escapeCsvField(value) {
  const text = value == null ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(escapeCsvField).join(',')];
  for (const row of rows) {
    lines.push(headers.map((header) => escapeCsvField(row[header] ?? '')).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function extractionToCsv(fields, pages) {
  const headers = ['Page', ...fields];
  const rows = pages.map((page) => {
    const row = { Page: page.displayName || `Page ${page.pageIndex + 1}` };
    for (const field of fields) {
      row[field] = page.values?.[field] ?? '';
    }
    return row;
  });
  return toCsv(headers, rows);
}
