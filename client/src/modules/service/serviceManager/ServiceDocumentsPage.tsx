import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../../common/api/api';
import { workspaceApi, workspaceError } from './shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader } from './shared/WorkspaceUI';
import { serviceMasterPath } from './shared/serviceId';
interface Requirement { id: number; document_name: string; document_key: string; is_mandatory: number; is_expirable: number; requirement_type?: string; is_active?: number; }
/**
 * Read-only overview. Document requirements are edited in Service Master > Documents
 * (draft, preview, publish); direct edits are refused by the server.
 */
export default function ServiceDocumentsPage() {
  const { serviceId } = useParams();
  const [data, setData] = useState<{ service: { name: string }; rows: Requirement[] } | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const load = useCallback(async () => { setLoading(true); setError(''); try { const response = await api.get(`${workspaceApi}/services/${serviceId}/documents`); setData(response.data.data); } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); } }, [serviceId]);
  useEffect(() => { void load(); }, [load]);
  const rows = (data?.rows || []).filter(row => row.is_active === undefined || Number(row.is_active) === 1);
  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Document requirements" description={data?.service.name || 'Documents needed to fulfil this service.'}>
      <Link to="/service/catalog/services" className="sm-btn">Back to services</Link>
      {serviceMasterPath(serviceId) && <Link to={serviceMasterPath(serviceId)!} className="sm-btn sm-primary">Edit in Service Master &gt; Documents</Link>}
    </PageHeader>
    <div className="sm-notice">Changes go through Service Master &gt; Documents: save a draft, preview the effective documents and publish. Existing orders keep the requirements frozen when they were placed; retired documents stay in history.</div>
    <section className="sm-panel">{error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Document</th><th>Key</th><th>Requirement</th><th>Expiry tracked</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{row.document_name}</td><td>{row.document_key}</td><td>{row.requirement_type || (Number(row.is_mandatory) ? 'mandatory' : 'optional')}</td><td>{Number(row.is_expirable) ? 'Yes' : 'No'}</td></tr>)}</tbody></table>{!rows.length && <EmptyState title="No document requirements" />}</div>}</section>
  </div>;
}
