import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { dateLabel, inr, workspaceError, type PageData } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination, RefreshStatus } from '../shared/WorkspaceUI';
import { useServiceRead } from '../shared/serviceRefresh';
import { masterApi } from './masterApi';
import { serviceMasterPath } from '../shared/serviceId';

type Pricing = Record<string, string | number | null> | null;
interface HistoryRow { id: number; service_id: number; service_name: string; variant_id: number | null; variant_title: string | null; variant_code: string | null; pricing_version: number; source: string; change_reason: string; actor_name: string | null; created_at: string; old_pricing: Pricing; new_pricing: Pricing; }
const keys = ['pricing_mode', 'price', 'original_price', 'approved_mrp', 'price_includes_gst', 'gst_rate', 'govt_fee_type', 'govt_fee', 'follow_up_fee_type', 'follow_up_fee',
  'can_earn_reward', 'earn_reward_type', 'earn_reward_value', 'max_earn_reward', 'can_redeem_reward', 'redemption_type', 'redemption_value', 'max_redemption_amount'];
const moneyKeys = ['price', 'original_price', 'approved_mrp', 'govt_fee', 'follow_up_fee'];
const show = (key: string, value: unknown) => value == null || value === '' ? '—' : moneyKeys.includes(key) ? inr(String(value)) : String(value);

export default function PricingHistoryPage() {
  const [params] = useSearchParams();
  const [page, setPage] = useState(1);
  const serviceId = params.get('service_id') || undefined;
  const query = useServiceRead('history', { page, service_id: serviceId }, async signal => (await api.get<{ data: PageData<HistoryRow> }>(`${masterApi}/pricing-history`, { params: { page, service_id: serviceId }, signal })).data.data, { keepPrevious: true });
  const data = query.data || { rows: [], total: 0, page: 1, limit: 20 }, loading = query.isPending;
  const error = !query.data && query.error ? workspaceError(query.error) : '';
  const load = () => query.refetch({ cancelRefetch: false });
  return <div className="sm-workspace"><PageHeader eyebrow="In-House Services" title="Pricing history" description="Every price, GST, fee and reward change with its version, reason and author. Orders keep their own order-time snapshot."><Link className="sm-btn" to="/service/master">Service Master</Link><button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} className={query.isFetching ? 'sm-spin' : ''} />Refresh</button></PageHeader>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    <section className="sm-panel">{error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <><div className="sm-table-wrap"><table className="sm-table">
      <thead><tr><th>When</th><th>Service / variant</th><th>Version</th><th>Source</th><th>Changes</th><th>Reason</th><th>By</th></tr></thead>
      <tbody>{data.rows.map(row => {
        const changes = keys.filter(key => row.new_pricing && key in row.new_pricing && String(row.old_pricing?.[key] ?? '') !== String(row.new_pricing[key] ?? ''));
        return <tr key={row.id}><td>{dateLabel(row.created_at)}</td><td>{serviceMasterPath(row.service_id) ? <Link to={serviceMasterPath(row.service_id)!}><strong>{row.service_name}</strong></Link> : <strong>{row.service_name}</strong>}<small>{row.variant_code || ''} {row.variant_title || 'Service level'}</small></td><td>v{row.pricing_version}</td><td>{row.source}</td>
          <td>{changes.length ? changes.map(key => <small key={key}>{key}: {show(key, row.old_pricing?.[key])} → {show(key, row.new_pricing?.[key])}</small>) : <small>{row.old_pricing ? 'No pricing field changed' : 'Created'}</small>}</td><td>{row.change_reason}</td><td>{row.actor_name || '—'}</td></tr>;
      })}</tbody></table>{!data.rows.length && <EmptyState title="No pricing changes recorded" />}</div><Pagination page={page} total={data.total} limit={20} onChange={setPage} /></>}</section></div>;
}
