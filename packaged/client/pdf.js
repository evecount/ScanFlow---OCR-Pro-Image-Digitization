import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export const MAX_PAGES = 25;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

async function renderPdfPage(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1.6 });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not render a PDF page.');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: context, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.82);
}

export async function filesToPages(fileList, existingCount) {
  const pages = [];
  for (const file of fileList) {
    if (file.size > MAX_FILE_BYTES) {
      throw new Error(`${file.name} is larger than 10 MB.`);
    }
    if (file.type === 'application/pdf') {
      const data = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data }).promise;
      if (existingCount + pages.length + pdf.numPages > MAX_PAGES) {
        throw new Error(`A batch can include at most ${MAX_PAGES} pages.`);
      }
      for (let i = 1; i <= pdf.numPages; i += 1) {
        const preview = await renderPdfPage(pdf, i);
        pages.push({
          id: crypto.randomUUID(),
          displayName: pdf.numPages > 1 ? `${file.name} (p. ${i}/${pdf.numPages})` : file.name,
          mimeType: 'image/jpeg',
          preview,
          imageBase64: preview,
        });
      }
    } else if (file.type.startsWith('image/')) {
      if (existingCount + pages.length + 1 > MAX_PAGES) {
        throw new Error(`A batch can include at most ${MAX_PAGES} pages.`);
      }
      const preview = await readFileAsDataUrl(file);
      const mimeType = file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';
      pages.push({
        id: crypto.randomUUID(),
        displayName: file.name,
        mimeType,
        preview,
        imageBase64: preview,
      });
    } else {
      throw new Error(`${file.name} is not a PDF or image.`);
    }
  }
  return pages;
}
