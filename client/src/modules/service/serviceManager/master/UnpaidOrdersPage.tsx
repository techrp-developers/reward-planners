import { useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { inr, workspaceError } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, RefreshStatus } from '../shared/WorkspaceUI';
import { operationsInterval, useServiceRead } from '../shared/serviceRefresh';
import { unpaidOrders, type Reconciliation, type UnpaidOrder, type UnpaidReport } from './diagnosticsApi';

const outcomeText: Record<Reconciliation['outcome'], string> = {
  paid: 'Captured payment found — closing will confirm the order as paid',
  in_progress: 'A payment may still be in progress — cannot close yet',
  unpaid: 'Nothing payable in progress — safe to close',
  review: 'Needs manual review (amount mismatch or refunded payment)',
  unknown: 'Razorpay could not be reached — status uncertain',
};
const closureText: Record<string, string> = { closing: 'Closing (waiting for Razorpay)', expired: 'Closed', paid: 'Paid', review: 'Needs review', reopened: 'Reopened by a late payment' };

/**
 * Unpaid service orders: abandoned payments, reserved coins and closures. Closing always
 * reconciles with Razorpay first; coins are released only when nothing can still be paid.
 */
export default function UnpaidOrdersPage() {
  const query = useServiceRead('unpaid', 'report', () => unpaidOrders.report(), { poll: operationsInterval });
  const report: UnpaidReport | null = query.data ?? null, loading = query.isPending;
  const error = !query.data && query.error ? workspaceError(query.error) : '';
  const [checks, setChecks] = useState<Record<string, Reconciliation | string>>({}), [notice, setNotice] = useState('');
  const load = async () => { await query.refetch({ cancelRefetch: false }); };
  const check = async (row: UnpaidOrder) => {
    setChecks(current => ({ ...current, [row.parent_order_id]: 'Checking…' }));
    try { const result = await unpaidOrders.reconcile(row.parent_order_id); setChecks(current => ({ ...current, [row.parent_order_id]: result })); }
    catch (err) { setChecks(current => ({ ...current, [row.parent_order_id]: workspaceError(err) })); }
  };
  const close = async (row: UnpaidOrder) => {
    const reason = window.prompt(`Reason for closing ${row.order_ref || 'this order'} (Razorpay is checked first; coins are released only if nothing can still be paid):`);
    if (!reason?.trim()) return;
    try {
      const result = await unpaidOrders.close(row.parent_order_id, reason.trim());
      setNotice(result.state === 'expired' ? `Closed. ${result.coins_released || 0} reserved coins returned to the customer.` : `Not closed: ${closureText[result.state] || result.state}.`);
      await load();
    } catch (err) { setNotice(workspaceError(err)); }
  };

  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Unpaid orders" description="Orders waiting for payment, the coins they hold and how each was closed. Nothing here deletes an order.">
      <button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} className={query.isFetching ? 'sm-spin' : ''} />Refresh</button>
    </PageHeader>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    {notice && <div className="sm-notice" role="status">{notice}</div>}
    {error ? <ErrorState message={error} retry={() => void load()} /> : loading || !report ? <LoadingState /> : <>
      <section className="sm-panel"><div className="sm-table-wrap"><table className="sm-table"><tbody>
        <tr><th>Automatic expiry</th><td>{report.policy.enabled ? `On — after ${report.policy.minutes} minutes, for orders placed from ${new Date(report.policy.from!).toLocaleString('en-IN')}` : report.policy.requested ? `Requested but not running: ${report.policy.problems.join(' ')}` : 'Off (no approved expiry policy). Orders below can only be closed here, after a Razorpay check.'}</td></tr>
        <tr><th>Late payments</th><td>{report.policy.late_payment_policy === 'reopen' ? 'An expired order paid later is reopened if its coins can be taken again; otherwise it is held for review.' : 'Every late payment is held for review.'}</td></tr>
        <tr><th>Totals</th><td>{report.totals.orders} orders · {report.totals.coins_reserved} coins reserved · {report.totals.under_review} under review</td></tr>
        {!report.schema_ready && <tr><th>Migration</th><td>Migration 20261205_01 is required before orders can be closed.</td></tr>}
      </tbody></table></div></section>
      {!report.orders.length ? <EmptyState title="No unpaid orders" description="Every service order is paid or closed." /> :
        <section className="sm-panel"><div className="sm-table-wrap"><table className="sm-table">
          <thead><tr><th>Order</th><th>Placed</th><th>Payable</th><th>Coins</th><th>Payment attempts</th><th>Expiry</th><th>Status</th><th>Razorpay</th><th /></tr></thead>
          <tbody>{report.orders.map(row => {
            const result = checks[row.parent_order_id];
            return <tr key={row.parent_order_id}>
              <td><strong>{row.order_ref || row.parent_order_id.slice(0, 8)}</strong><small> {row.items} item{row.items === 1 ? '' : 's'}</small></td>
              <td>{new Date(row.created_at.replace(' ', 'T')).toLocaleString('en-IN')}</td>
              <td>{inr(row.payable)}</td>
              <td>{row.coins_used ? `${row.coins_used} (${row.reservation || 'no reservation'})` : '—'}</td>
              <td>{row.payment_attempts.length ? row.payment_attempts.join(', ') : 'none'}</td>
              <td>{row.expires_at ? `${row.expired ? 'Expired' : 'Expires'} ${new Date(row.expires_at).toLocaleString('en-IN')}` : 'Manual review (not automatic)'}</td>
              <td>{row.closure ? `${closureText[row.closure.state] || row.closure.state}${row.closure.note ? ` — ${row.closure.note}` : ''}` : 'Open'}</td>
              <td>{!result ? '—' : typeof result === 'string' ? result : <span title={JSON.stringify(result.razorpay_orders)}>{result.error === 'RAZORPAY_LIVE_BLOCKED' ? 'Not checked — live Razorpay keys are not used outside production' : outcomeText[result.outcome]}</span>}</td>
              <td className="sm-actions">
                <button className="sm-btn" onClick={() => void check(row)}><Search size={14} />Check Razorpay</button>
                {report.schema_ready && row.closure?.state !== 'review' && <button className="sm-btn" onClick={() => void close(row)}>Close…</button>}
              </td>
            </tr>;
          })}</tbody>
        </table></div><p className="sm-help">“Check Razorpay” only reads payment status. “Close” checks Razorpay again: a captured payment confirms the order instead; an attempt in progress or an unreachable provider leaves it open.</p></section>}
    </>}
  </div>;
}
