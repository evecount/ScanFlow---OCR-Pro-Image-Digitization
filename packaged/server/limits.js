import {
  ALLOWED_IMAGE_TYPES,
  MAX_BATCH_BYTES,
  MAX_FIELDS,
  MAX_HINTS_CHARS,
  MAX_PAGE_IMAGE_BYTES,
  MAX_PAGES,
} from './config.js';

export function decodeBase64Payload(input) {
  if (typeof input !== 'string' || input.length === 0) {
    throw Object.assign(new Error('Each page needs image data.'), { status: 400 });
  }
  const comma = input.indexOf(',');
  const raw = input.startsWith('data:') && comma !== -1 ? input.slice(comma + 1) : input;
  let buffer;
  try {
    buffer = Buffer.from(raw, 'base64');
  } catch {
    throw Object.assign(new Error('Page image data is not valid base64.'), { status: 400 });
  }
  if (!buffer.length) {
    throw Object.assign(new Error('Page image data is empty.'), { status: 400 });
  }
  return buffer;
}

export function assertBatchLimits({ pages, fields, hints }) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw Object.assign(new Error('Upload at least one page.'), { status: 400 });
  }
  if (pages.length > MAX_PAGES) {
    throw Object.assign(new Error(`A batch can include at most ${MAX_PAGES} pages.`), { status: 400 });
  }
  if (!Array.isArray(fields) || fields.length === 0) {
    throw Object.assign(new Error('Define at least one extraction field.'), { status: 400 });
  }
  if (fields.length > MAX_FIELDS) {
    throw Object.assign(new Error(`A batch can include at most ${MAX_FIELDS} fields.`), { status: 400 });
  }
  const cleanedFields = fields.map((field) => String(field || '').trim()).filter(Boolean);
  if (cleanedFields.length !== fields.length) {
    throw Object.assign(new Error('Field names cannot be empty.'), { status: 400 });
  }
  if (new Set(cleanedFields.map((f) => f.toLowerCase())).size !== cleanedFields.length) {
    throw Object.assign(new Error('Field names must be unique.'), { status: 400 });
  }
  if (hints && String(hints).length > MAX_HINTS_CHARS) {
    throw Object.assign(new Error('Guidance text is too long.'), { status: 400 });
  }

  let totalBytes = 0;
  const normalizedPages = pages.map((page, index) => {
    const mimeType = String(page?.mimeType || 'image/jpeg').toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
      throw Object.assign(new Error('Pages must be JPEG, PNG, or WebP images.'), { status: 400 });
    }
    const buffer = decodeBase64Payload(page?.imageBase64);
    if (buffer.length > MAX_PAGE_IMAGE_BYTES) {
      throw Object.assign(
        new Error(`Each page image must be ${Math.round(MAX_PAGE_IMAGE_BYTES / (1024 * 1024))} MB or smaller.`),
        { status: 400 },
      );
    }
    totalBytes += buffer.length;
    const displayName = String(page?.displayName || `Page ${index + 1}`).slice(0, 180);
    return {
      pageIndex: index,
      displayName,
      mimeType,
      imageBase64: buffer.toString('base64'),
      byteLength: buffer.length,
    };
  });

  if (totalBytes > MAX_BATCH_BYTES) {
    throw Object.assign(
      new Error(`The batch is too large. Keep uploads under ${Math.round(MAX_BATCH_BYTES / (1024 * 1024))} MB.`),
      { status: 400 },
    );
  }

  return { fields: cleanedFields, pages: normalizedPages, totalBytes };
}
