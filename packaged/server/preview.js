const SAMPLE_BY_FIELD = {
  date: '2026-03-12',
  vendor: 'Northwind Office Supply',
  'invoice #': 'INV-10482',
  invoice: 'INV-10482',
  'invoice number': 'INV-10482',
  total: '$428.50',
  tax: '$34.28',
  amount: '$428.50',
  'due date': '2026-04-11',
};

function hashString(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function sampleValue(field, pageIndex, displayName) {
  const key = field.trim().toLowerCase();
  if (SAMPLE_BY_FIELD[key]) {
    if (key === 'date') {
      const day = String(12 + (pageIndex % 9)).padStart(2, '0');
      return `2026-03-${day}`;
    }
    if (key.includes('invoice')) {
      return `INV-${10482 + pageIndex}`;
    }
    if (key === 'total' || key === 'amount') {
      return `$${(428.5 + pageIndex * 17.25).toFixed(2)}`;
    }
    if (key === 'tax') {
      return `$${(34.28 + pageIndex * 1.38).toFixed(2)}`;
    }
    return SAMPLE_BY_FIELD[key];
  }
  const seed = hashString(`${field}:${displayName}:${pageIndex}`);
  return `Sample ${field} ${1000 + (seed % 9000)}`;
}

export function buildSamplePreview(fields, pages) {
  return {
    kind: 'sample',
    notice: 'Sample preview only. Real extraction runs after payment.',
    headers: ['Page', ...fields],
    rows: pages.map((page, index) => {
      const values = {};
      for (const field of fields) {
        values[field] = sampleValue(field, index, page.displayName || `Page ${index + 1}`);
      }
      return {
        pageIndex: index,
        displayName: page.displayName || `Page ${index + 1}`,
        values,
      };
    }),
  };
}

export function mockExtraction(fields, pages) {
  return pages.map((page, index) => {
    const values = {};
    for (const field of fields) {
      values[field] = sampleValue(field, index, page.displayName || `Page ${index + 1}`).replace(
        /^Sample /,
        '',
      );
    }
    return {
      pageIndex: index,
      displayName: page.displayName || `Page ${index + 1}`,
      values,
    };
  });
}
