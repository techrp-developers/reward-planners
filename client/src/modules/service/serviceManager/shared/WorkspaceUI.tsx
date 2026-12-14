import { useEffect, useRef, type ReactNode } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, RefreshCw, X } from 'lucide-react';

/**
 * Background synchronisation state. Shown only once data exists, so it never replaces
 * the page; only a failed refresh is announced to assistive technology.
 */
export function RefreshStatus({ fetching, updatedAt, error, retry }: { fetching: boolean; updatedAt: number; error: boolean; retry: () => void }) {
  if (!updatedAt) return null;
  const time = new Date(updatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  return <p className={`sm-sync${error ? " sm-sync-error" : ""}`}>
    {error ? <span role="status">Refresh failed. Showing data last synced at {time}. <button type="button" className="sm-text-btn" onClick={retry}>Retry</button></span>
      : fetching ? <><RefreshCw size={13} className="sm-spin" aria-hidden="true" />Refreshing…</> : <>Up to date · Last synced {time}</>}
  </p>;
}
/** Someone else saved the record being edited here. Nothing is replaced until the manager chooses to. */
export function ConflictNotice({ message, onReview }: { message: string; onReview: () => void }) {
  return <div className="sm-notice sm-conflict" role="alert"><span>{message}</span><button type="button" className="sm-btn" onClick={onReview}>Review latest version</button></div>;
}
export function PageHeader({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description: string; children?: ReactNode }) {
  return <header className="sm-page-header"><div>{eyebrow && <p className="sm-eyebrow">{eyebrow}</p>}<h1>{title}</h1><p>{description}</p></div><div className="sm-actions">{children}</div></header>;
}
export function StatusBadge({ status }: { status: string | number }) {
  const label = typeof status === 'number' ? status === 1 ? 'Active' : 'Inactive' : status.replaceAll('_', ' ');
  return <span className={`sm-badge ${['Active','completed','converted','paid','approved','published'].includes(label) ? 'sm-success' : ['Inactive','cancelled','rejected','failed','archived'].includes(label) ? 'sm-muted' : 'sm-warning'}`}><span aria-hidden="true">●</span> {label}</span>;
}
/** Load failures (with retry) read "Workspace unavailable"; a rejected save or action is not an outage, so it gets its own heading. */
export function ErrorState({ message, retry, title = retry ? 'Workspace unavailable' : 'Not completed' }: { message: string; retry?: () => void; title?: string }) { return <div role="alert" className="sm-error"><AlertCircle size={20} /><div><strong>{title}</strong><p>{message}</p>{retry && <button className="sm-btn" onClick={retry}><RefreshCw size={15} />Try again</button>}</div></div>; }
/** Validation message shown directly under the input it belongs to (link it with aria-describedby). */
export function FieldError({ id, message }: { id: string; message?: string | null }) { return message ? <small id={id} className="sm-field-error" role="alert">{message}</small> : null; }
/** Label, control, optional hint and the field's own error. The control should carry `id` and errorProps(id, error). */
export function FormField({ label, id, error, hint, required, children }: { label: string; id: string; error?: string | null; hint?: string; required?: boolean; children: ReactNode }) {
  return <div className="sm-field">
    <label htmlFor={id}>{label}{required ? <span aria-hidden="true" className="sm-required"> *</span> : <span className="sm-optional"> (optional)</span>}</label>
    {children}
    {hint && !error && <small className="sm-help">{hint}</small>}
    <FieldError id={`${id}-error`} message={error} />
  </div>;
}
export const errorProps = (id: string, error?: string | null) => ({ 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? `${id}-error` : undefined });
export function EmptyState({ title = 'No records yet', description = 'Records will appear here when available.' }: { title?: string; description?: string }) { return <div className="sm-empty"><strong>{title}</strong><p>{description}</p></div>; }
export function LoadingState() { return <div role="status" aria-label="Loading workspace" className="sm-skeletons">{[1,2,3,4].map(n => <div key={n} className="sm-skeleton" />)}<span className="sr-only">Loading workspace…</span></div>; }
export function Pagination({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (page: number) => void }) { const pages = Math.max(1, Math.ceil(total / limit)); return <div className="sm-pagination"><span>{total.toLocaleString('en-IN')} records · Page {page} of {pages}</span><div className="sm-actions"><button className="sm-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}><ArrowLeft size={15} /></button><button className="sm-btn" aria-label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)}><ArrowRight size={15} /></button></div></div>; }
export function Drawer({ title, children, onClose, dirty = false }: { title: string; children: ReactNode; onClose: () => void; dirty?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => { if (!dirty || window.confirm('Discard your unsaved changes?')) onClose(); };
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => { element?.close(); }; }, []);
  useEffect(() => { if (!dirty) return; const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); }; window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, [dirty]);
  return <dialog ref={dialog} className="sm-drawer" aria-label={title} onCancel={event => { event.preventDefault(); close(); }}><header><h2>{title}</h2><button type="button" aria-label="Close editor" onClick={close} className="sm-icon-btn"><X size={20} /></button></header>{children}</dialog>;
}
