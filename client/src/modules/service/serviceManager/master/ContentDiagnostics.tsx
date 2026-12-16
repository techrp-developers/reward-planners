import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { workspaceError } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../shared/WorkspaceUI';
import { diagnostics, type ContentReport } from './diagnosticsApi';
import { serviceMasterPath } from '../shared/serviceId';

const severityLabel = { likely_duplicate: 'Likely duplicate', review: 'Review', info: 'Information' } as const;
const typeLabel = (type: string) => type.replace(/^repeated_/, 'Repeated ').replace(/^shared_/, 'Same in every variant: ').replace(/_/g, ' ');

/** Read-only duplicate content report. Used inside the Service Master editor and as a full page. */
export function ContentDiagnostics({ serviceId }: { serviceId?: number }) {
  const [report, setReport] = useState<ContentReport | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const load = useCallback(async () => { setLoading(true); setError(''); try { setReport(await diagnostics.content(serviceId)); } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); } }, [serviceId]);
  useEffect(() => { void load(); }, [load]);
  if (error) return <ErrorState message={error} retry={() => void load()} />;
  if (loading || !report) return <LoadingState />;
  return <section className="sm-panel">
    <div className="sm-toolbar"><strong>Content duplicates</strong><button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} />Re-check</button></div>
    <p className="sm-help">{report.policy} Nothing on this page changes content; edit the variant, FAQ or Documents tab to resolve a finding.</p>
    {report.findings.length ? <div className="sm-table-wrap"><table className="sm-table">
      <thead><tr><th>Severity</th>{!serviceId && <th>Service</th>}<th>What repeats</th><th>Where</th><th>Guidance</th></tr></thead>
      <tbody>{report.findings.map((finding, index) => <tr key={index}>
        <td>{severityLabel[finding.severity]}</td>
        {!serviceId && <td>{serviceMasterPath(finding.service_id) ? <Link to={serviceMasterPath(finding.service_id)!}>{finding.service_name || `Service ${finding.service_id}`}</Link> : <span>{finding.service_name || 'All services'}</span>}</td>}
        <td><strong>{typeLabel(finding.type)}</strong>{finding.text && <small>“{finding.text}”{finding.count ? ` ×${finding.count}` : ''}</small>}</td>
        <td><small>{finding.variant_ids ? finding.variant_ids.map((id, i) => `#${id} ${finding.variant_titles?.[i] || ''}`).join(', ') : finding.document_keys ? finding.document_keys.join(', ') : finding.section || (finding.section_ids ? `Sections ${finding.section_ids.join(', ')}` : '—')}</small></td>
        <td><small>{finding.note}</small></td>
      </tr>)}</tbody></table></div> : <EmptyState title="No duplicate content found" description="Titles, descriptions, features, journey steps, FAQs, documents and recommendations are distinct." />}
  </section>;
}

export default function ContentDiagnosticsPage() {
  return <div className="sm-workspace"><PageHeader eyebrow="In-House Services" title="Content duplicate diagnostic" description="Repeated titles, descriptions, features, journey steps, FAQs, documents and recommendations across all services. Read-only."><Link className="sm-btn" to="/service/master">Service Master</Link></PageHeader><ContentDiagnostics /></div>;
}
