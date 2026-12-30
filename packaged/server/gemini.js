import { GEMINI_MODEL, geminiApiKey } from './config.js';
import { mockExtraction } from './preview.js';

export function createGeminiClient(overrides = {}) {
  const fetchImpl = overrides.fetchImpl || globalThis.fetch;
  const apiKey = overrides.apiKey ?? geminiApiKey();
  const model = overrides.model || GEMINI_MODEL;
  const forceMock = overrides.forceMock === true;

  return {
    enabled: Boolean(apiKey) && !forceMock,
    async extractPage({ imageBase64, mimeType, fields, regions, hints, displayName, pageIndex }) {
      if (overrides.extractPage) {
        return overrides.extractPage({ imageBase64, mimeType, fields, regions, hints, displayName, pageIndex });
      }
      if (!apiKey || forceMock) {
        const [row] = mockExtraction(fields, [{ displayName }]);
        return row.values;
      }

      const regionText = Array.isArray(regions) && regions.length
        ? regions
            .map(
              (region) =>
                `- ${region.name}: x=${region.x}%, y=${region.y}%, width=${region.width}%, height=${region.height}%`,
            )
            .join('\n')
        : 'No bounding boxes were provided. Read the full page.';

      const prompt = [
        'Extract the requested fields from this document page.',
        `Fields: ${fields.join(', ')}`,
        regionText,
        hints ? `Buyer guidance: ${hints}` : '',
        'Return a JSON object whose keys are exactly the field names and whose values are strings.',
        'If a field is missing, use an empty string.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { inline_data: { mime_type: mimeType || 'image/jpeg', data: imageBase64 } },
                  { text: prompt },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
            },
          }),
        },
      );

      if (!response.ok) {
        throw new Error(`Vision extraction failed (${response.status})`);
      }
      const payload = await response.json();
      const text = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '{}';
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = {};
      }
      const values = {};
      for (const field of fields) {
        const value = parsed?.[field];
        values[field] = value == null ? '' : String(value);
      }
      return values;
    },
  };
}
