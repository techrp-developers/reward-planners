import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../../../common/api/api';
import type { Summary } from '../../dashboard/pages/ServiceDashboard';
import { inr, workspaceApi, workspaceError } from '../../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge } from '../../shared/WorkspaceUI';

export default function ServiceReportsPage() {
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [period, setPeriod] = useState({ from: '', to: '' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api.get(`${workspaceApi}/dashboard/summary`, { params: { from: period.from || undefined, to: period.to || undefined } })
      .then(response => {
        if (!response.data.success || !response.data.data) throw new Error('Unable to load the service report.');
        if (active) setData(response.data.data);
      })
      .catch(err => { if (active) setError(workspaceError(err)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [period, revision]);
  const apply = (event: FormEvent) => {
    event.preventDefault();
    if (from && to && from > to) return;
    setPeriod({ from, to });
  };
  const total = Number(data?.metrics.orders || 0);
  const completed = Number(data?.metrics.completed_orders || 0);
  return <div className="sm-workspace">
    <PageHeader eyebrow="Management" title="Reports & Analytics" description="In-House order performance and paid completed service revenue.">
      <button className="sm-btn" disabled={loading} onClick={() => setRevision(value => value + 1)}>Refresh</button>
    </PageHeader>
    <form className="sm-toolbar" onSubmit={apply}>
      <span className="sm-help">Filter by creation date (UTC)</span>
      <div className="sm-actions">
        <label className="sm-date">From<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
        <label className="sm-date">To<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
        <button className="sm-btn sm-primary" type="submit" disabled={loading || Boolean(from && to && from > to)}>Apply filters</button>
        <button className="sm-btn" type="button" onClick={() => { setFrom(''); setTo(''); setPeriod({ from: '', to: '' }); }}>All time</button>
      </div>
    </form>
    {error ? <ErrorState message={error} retry={() => setRevision(value => value + 1)} /> : loading ? <LoadingState /> : data && <>
      <p className="sm-help">Report period: {period.from || 'Beginning'} to {period.to || 'Present'} (UTC, inclusive).</p>
      {Number(data.metrics.unclassified_services) > 0 && <div className="sm-notice">{data.metrics.unclassified_services} unclassified services are excluded. <Link to="/service/classification">Review classification</Link></div>}
      <section className="sm-kpis" aria-label="Report totals">
        {[
          ['Order items', total.toLocaleString('en-IN')],
          ['Completed items', completed.toLocaleString('en-IN')],
          ['Completion rate', `${total ? (completed / total * 100).toFixed(1) : '0.0'}%`],
          ['Service revenue', inr(data.metrics.revenue)],
          ['Active orders', Number(data.metrics.active_orders || 0).toLocaleString('en-IN')],
          ['Reward coins issued', Number(data.metrics.coins_issued || 0).toLocaleString('en-IN')],
        ].map(([label, value]) => <article className="sm-kpi" key={label}><p>{label}</p><strong>{value}</strong><span>Selected period</span></article>)}
      </section>
      <div className="sm-two-col">
        <section className="sm-panel"><div className="sm-section-title"><h2>Orders by status</h2><span>Order items</span></div>
          {!data.performance.length ? <EmptyState title="No orders in this period" /> : <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Status</th><th>Items</th><th>Share</th></tr></thead><tbody>{data.performance.map(row => <tr key={row.status}><td><StatusBadge status={row.status} /></td><td>{row.total}</td><td>{total ? (Number(row.total) / total * 100).toFixed(1) : '0.0'}%</td></tr>)}</tbody></table></div>}
        </section>
        <section className="sm-panel"><div className="sm-section-title"><h2>Monthly revenue</h2><span>Latest 12 revenue months</span></div>
          {!data.trend.length ? <EmptyState title="No completed paid orders in this period" /> : <div className="sm-bars">{data.trend.map(row => <div key={row.month}><div><span>{row.month}</span><strong>{inr(row.amount)}</strong></div><progress aria-label={`${row.month} revenue`} value={Number(row.amount)} max={Math.max(1, ...data.trend.map(item => Number(item.amount)))} /></div>)}</div>}
          <p className="sm-help">{data.definitions.revenue}</p>
        </section>
      </div>
      <section className="sm-panel"><div className="sm-section-title"><h2>Top 5 services by completed orders</h2><span>Paid completed items</span></div>
        {!data.top.length ? <EmptyState title="No completed paid services in this period" /> : <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Service</th><th>Completed items</th><th>Revenue</th></tr></thead><tbody>{data.top.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.completed_orders}</td><td>{inr(row.amount)}</td></tr>)}</tbody></table></div>}
      </section>
      <p className="sm-help">{data.definitions.coins} {data.definitions.dates} Counts refer to individual service order items, not parent checkouts.</p>
    </>}
  </div>;
}
