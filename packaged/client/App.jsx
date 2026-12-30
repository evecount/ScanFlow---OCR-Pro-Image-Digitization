import React, { useEffect, useMemo, useState } from 'react';
import { filesToPages, MAX_PAGES } from './pdf.js';

const DEFAULT_FIELDS = ['Date', 'Vendor', 'Invoice #', 'Total', 'Tax'];
const PRIVACY_NOTICE =
  'Not for government IDs or medical documents. Uploaded files are deleted after processing.';
const REFUND_COPY =
  "Digital downloads are non-refundable once delivered, except in cases of technical error or duplicate charge—email gwen@evecount.com and we'll make it right.";

function storageKey(orderId) {
  return `scanflow:${orderId}`;
}

async function api(path, options) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

function SampleTable({ preview }) {
  if (!preview) return null;
  return (
    <div className="overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        {preview.notice}
      </div>
      <table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {preview.headers.map((header) => (
              <th key={header} className="px-4 py-3 font-semibold">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.rows.map((row) => (
            <tr key={row.pageIndex} className="border-t border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-700">{row.displayName}</td>
              {preview.headers.slice(1).map((header) => (
                <td key={header} className="px-4 py-3 text-slate-600">
                  {row.values[header]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReviewTable({ fields, extraction, onChange }) {
  return (
    <div className="overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-3 font-semibold">Page</th>
            {fields.map((field) => (
              <th key={field} className="px-4 py-3 font-semibold">
                {field}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {extraction.map((row, rowIndex) => (
            <tr key={row.pageIndex ?? rowIndex} className="border-t border-slate-100">
              <td className="min-w-40 px-4 py-3 font-medium text-slate-700">{row.displayName}</td>
              {fields.map((field) => (
                <td key={field} className="px-3 py-2">
                  <input
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm outline-none focus:border-indigo-400 focus:bg-white"
                    style={{ width: `${Math.max(18, String(row.values?.[field] ?? '').length + 2)}ch` }}
                    value={row.values?.[field] ?? ''}
                    onChange={(event) => onChange(rowIndex, field, event.target.value)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SuccessPage() {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get('session_id') || '';
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api(`/api/success?session_id=${encodeURIComponent(sessionId)}`);
        if (data.orderId && data.deliveryToken) {
          sessionStorage.setItem(`scanflow-delivery:${data.orderId}`, data.deliveryToken);
        }
        if (!cancelled) setState({ loading: false, error: '', data });
      } catch (error) {
        if (!cancelled) setState({ loading: false, error: error.message, data: null });
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const updateCell = (rowIndex, field, value) => {
    setSaved(false);
    setState((prev) => {
      if (!prev.data) return prev;
      const extraction = prev.data.extraction.map((row, index) =>
        index === rowIndex ? { ...row, values: { ...row.values, [field]: value } } : row,
      );
      return { ...prev, data: { ...prev.data, extraction } };
    });
  };

  const saveEdits = async () => {
    if (!state.data) return;
    setSaving(true);
    try {
      await api(`/api/orders/${state.data.orderId}/results`, {
        method: 'PATCH',
        body: JSON.stringify({
          deliveryToken: state.data.deliveryToken,
          extraction: state.data.extraction,
        }),
      });
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  const downloadCsv = async () => {
    await saveEdits();
    window.location.href = `/api/orders/${state.data.orderId}/csv?delivery_token=${encodeURIComponent(state.data.deliveryToken)}`;
  };

  const retry = async () => {
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const token = sessionStorage.getItem(storageKey(state.data?.orderId || '')) || '';
      const deliveryToken =
        state.data?.deliveryToken || sessionStorage.getItem(`scanflow-delivery:${state.data?.orderId || ''}`) || '';
      const data = await api(`/api/orders/${state.data.orderId}/retry`, {
        method: 'POST',
        body: JSON.stringify(deliveryToken ? { deliveryToken } : { accessToken: token }),
      });
      setState({
        loading: false,
        error: '',
        data: { ...state.data, ...data, extraction: data.extraction },
      });
    } catch (error) {
      setState((prev) => ({ ...prev, loading: false, error: error.message }));
    }
  };

  return (
    <Shell>
      <section className="mx-auto max-w-6xl px-4 py-10">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">Payment received</p>
        <h1 className="font-display mt-2 text-4xl text-slate-900">Review your extracted table</h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          Edit any cell, then download a clean CSV. Uploaded page images are deleted after processing.
        </p>
        {state.data?.demo ? (
          <p className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
            Sample extraction is showing because live payment or vision keys are not configured on this preview.
          </p>
        ) : null}
        {state.loading ? <p className="mt-8 text-slate-500">Verifying payment and extracting your batch…</p> : null}
        {state.error ? (
          <div className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-5">
            <p className="font-semibold text-red-800">{state.error}</p>
            {state.data?.orderId ? (
              <button
                className="mt-4 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
                onClick={retry}
              >
                Retry extraction
              </button>
            ) : null}
          </div>
        ) : null}
        {state.data?.extraction ? (
          <div className="mt-8 space-y-4">
            <ReviewTable fields={state.data.fields} extraction={state.data.extraction} onChange={updateCell} />
            <div className="flex flex-wrap gap-3">
              <button
                className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20"
                onClick={downloadCsv}
              >
                Download CSV
              </button>
              <button
                className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700"
                onClick={saveEdits}
              >
                {saving ? 'Saving…' : 'Save edits'}
              </button>
              {saved ? <span className="self-center text-sm font-semibold text-emerald-700">Edits saved</span> : null}
            </div>
          </div>
        ) : null}
      </section>
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-white/70 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
          <a href="/" className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-600 text-lg font-bold text-white">
              S
            </span>
            <span>
              <span className="font-display block text-xl leading-none">ScanFlow</span>
              <span className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
                One batch · US$9
              </span>
            </span>
          </a>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
            No account needed
          </span>
        </div>
      </header>
      {children}
      <footer className="mx-auto max-w-6xl px-4 py-10 text-sm text-slate-500">{REFUND_COPY}</footer>
    </div>
  );
}

function HomePage() {
  const [pages, setPages] = useState([]);
  const [fields, setFields] = useState(DEFAULT_FIELDS);
  const [fieldDraft, setFieldDraft] = useState('');
  const [hints, setHints] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [health, setHealth] = useState(null);
  const canceled = new URLSearchParams(window.location.search).get('canceled') === '1';

  useEffect(() => {
    api('/api/health').then(setHealth).catch(() => undefined);
  }, []);

  const canPreview = pages.length > 0 && fields.length > 0;

  const addFiles = async (fileList) => {
    setError('');
    try {
      const next = await filesToPages(Array.from(fileList), pages.length);
      setPages((prev) => [...prev, ...next]);
      setPreview(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const refreshPreview = async () => {
    if (!canPreview) return;
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/preview', {
        method: 'POST',
        body: JSON.stringify({
          fields,
          hints,
          pages: pages.map((page) => ({
            displayName: page.displayName,
          })),
        }),
      });
      setPreview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const startCheckout = async () => {
    setBusy(true);
    setError('');
    try {
      const order = await api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          fields,
          hints,
          pages: pages.map((page) => ({
            displayName: page.displayName,
            mimeType: page.mimeType,
            imageBase64: page.imageBase64,
          })),
        }),
      });
      sessionStorage.setItem(storageKey(order.orderId), order.accessToken);
      const checkout = await api('/api/checkout', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.orderId, accessToken: order.accessToken }),
      });
      window.location.href = checkout.url;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const pageLabel = useMemo(() => `${pages.length} / ${MAX_PAGES} pages`, [pages.length]);

  return (
    <Shell>
      <section className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">Sell-once document tool</p>
          <h1 className="font-display mt-3 text-5xl leading-tight text-slate-900">
            Turn a stack of invoices into a CSV.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-slate-600">
            Upload up to 25 pages, choose the fields you want, preview a sample table, then pay US$9 once for
            server-side extraction. No login, no subscription.
          </p>
          {canceled ? (
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Checkout was canceled. Your files were not charged.
            </p>
          ) : null}
          {health && (!health.paymentsConfigured || !health.visionConfigured) ? (
            <p className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
              This preview is running on sample payment and extraction until live keys are added.
            </p>
          ) : null}
        </div>
        <div className="rounded-3xl border border-white bg-white/90 p-6 shadow-xl shadow-slate-200/70">
          <p className="text-sm font-semibold text-slate-800">US$9 one-time</p>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li>Up to 25 pages per batch</li>
            <li>Editable review table after payment</li>
            <li>Instant CSV download</li>
            <li>Retry extraction if a paid run fails</li>
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl">1. Upload pages</h2>
              <p className="mt-2 max-w-2xl rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900">
                {PRIVACY_NOTICE}
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{pageLabel}</span>
          </div>
          <label
            className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center hover:border-indigo-400 hover:bg-indigo-50"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              addFiles(event.dataTransfer.files);
            }}
          >
            <span className="text-base font-semibold text-slate-800">Drop PDFs or images here</span>
            <span className="mt-1 text-sm text-slate-500">PDF, JPEG, PNG, or WebP · 10 MB per file</span>
            <input
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => addFiles(event.target.files)}
            />
          </label>
          {pages.length ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {pages.map((page) => (
                <div key={page.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
                  <img src={page.preview} alt="" className="h-44 w-full bg-white object-contain" />
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <p className="truncate text-xs font-semibold text-slate-700">{page.displayName}</p>
                    <button
                      className="text-xs font-semibold text-rose-600"
                      onClick={() => {
                        setPages((prev) => prev.filter((item) => item.id !== page.id));
                        setPreview(null);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="font-display text-2xl">2. Choose fields</h2>
          <p className="mt-2 text-sm text-slate-600">
            These names become CSV columns. The sample table below is deterministic and does not run paid vision.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {fields.map((field) => (
              <span
                key={field}
                className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-sm font-semibold text-indigo-800"
              >
                {field}
                <button
                  className="text-indigo-400"
                  onClick={() => {
                    setFields((prev) => prev.filter((item) => item !== field));
                    setPreview(null);
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <input
              className="min-w-56 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-400"
              placeholder="Add a field, e.g. Due Date"
              value={fieldDraft}
              onChange={(event) => setFieldDraft(event.target.value)}
            />
            <button
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              onClick={() => {
                const next = fieldDraft.trim();
                if (!next || fields.includes(next)) return;
                setFields((prev) => [...prev, next]);
                setFieldDraft('');
                setPreview(null);
              }}
            >
              Add field
            </button>
          </div>
          <textarea
            className="mt-4 h-24 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-400"
            placeholder="Optional guidance, used only after payment. Example: ignore handwritten notes."
            value={hints}
            onChange={(event) => setHints(event.target.value)}
          />
          <button
            className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50"
            disabled={!canPreview || busy}
            onClick={refreshPreview}
          >
            {busy ? 'Building preview…' : 'Show sample preview'}
          </button>
          {preview ? (
            <div className="mt-5">
              <SampleTable preview={preview} />
            </div>
          ) : null}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-16">
        <div className="rounded-3xl border border-indigo-100 bg-indigo-600 p-6 text-white shadow-lg shadow-indigo-500/20">
          <h2 className="font-display text-2xl">3. Pay once and extract</h2>
          <p className="mt-2 max-w-2xl text-indigo-50">
            Checkout is US$9. After payment, ScanFlow runs vision extraction on the server, lets you edit the table,
            and gives you the CSV immediately.
          </p>
          {error ? <p className="mt-4 rounded-xl bg-white/10 px-4 py-3 text-sm">{error}</p> : null}
          <button
            className="mt-5 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-indigo-700 disabled:opacity-50"
            disabled={!canPreview || busy}
            onClick={startCheckout}
          >
            {busy ? 'Preparing checkout…' : 'Pay US$9 and extract'}
          </button>
        </div>
      </section>
    </Shell>
  );
}

export default function App() {
  if (window.location.pathname === '/success') {
    return <SuccessPage />;
  }
  return <HomePage />;
}
