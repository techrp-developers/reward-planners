import { useState } from 'react';
import axios from 'axios';
import { api } from '../../../common/api/api';
import { dateLabel, workspaceError } from './shared/workspaceApi';

export type FinalBill = {
  totalAmount: number; pickupFee: number; maxCoins: number; billVersion: number; note?: string | null;
  billedAt?: string; billedBy?: string | null; paidAt?: string | null;
  items: { itemId: string; finalPrice: number; maxCoins: number }[];
  payments: { id: string; method: string; status: string; coinsUsed: number; payableAmount: number; razorpayOrderId?: string | null; razorpayPaymentId?: string | null; createdAt: string; paidAt?: string | null }[];
};
type BillItem = { id: string; categoryName: string; itemName: string; quantity: number; pricingSnapshot?: { lines?: { priceRole?: string | null; rpSubtotal?: number | string | null; canRedeemReward?: boolean | null; redemptionValue?: number | string | null; redemptionType?: string | null }[] | null } | null };

export type PaymentState = 'NOT_BILLED' | 'PAYMENT_PENDING' | 'PAID';
const stateLabel: Record<PaymentState, string> = { NOT_BILLED: 'Not billed', PAYMENT_PENDING: 'Payment pending', PAID: 'Paid' };
// Payment state comes from the server (a PAID payment record), never from the enquiry status.
export function PaymentStateBadge({ state, amount }: { state?: PaymentState; amount?: number | null }) {
  const value = state || 'NOT_BILLED';
  return <span className={`sm-badge ${value === 'PAID' ? 'sm-success' : value === 'PAYMENT_PENDING' ? 'sm-warning' : 'sm-muted'}`}>{stateLabel[value]}{amount != null && value !== 'NOT_BILLED' ? ` · ₹${amount.toLocaleString('en-IN')}` : ''}</span>;
}
const rupee = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
// Same default as the server: the main service's coin % on the final price, rounded half-up.
function defaultCoins(price: number, item: BillItem) {
  const base = item.pricingSnapshot?.lines?.find(line => line.priceRole === 'BASE');
  if (base && base.canRedeemReward === false) return 0;
  const percent = base?.redemptionType === 'percentage' || !base ? Number(base?.redemptionValue ?? 12) : 0;
  return Math.min(Math.floor(price), Math.floor(price * percent / 100 + 0.5));
}

export function FinalBillPanel({ endpoint, enquiryId, status, items, bill, paymentState, estimatePickupFee, onEditingChange, onSaved }: { endpoint: string; enquiryId: string; status: string; items: BillItem[]; bill?: FinalBill | null; paymentState?: PaymentState; estimatePickupFee?: number | string | null; onEditingChange?: (editing: boolean) => void; onSaved: (message: string) => Promise<void> | void }) {
  const paid = bill?.payments.find(p => p.status === 'PAID');
  const [downloading, setDownloading] = useState(false);
  const downloadInvoice = async () => {
    if (!paid) return;
    setDownloading(true);
    setError('');
    try {
      const { data } = await api.get<Blob>(`${endpoint}/${enquiryId}/invoice`, { responseType: 'blob' });
      if (data.type !== 'application/pdf') throw new Error('Invalid PDF');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = `CR-${paid.id}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      setError('Could not download the invoice. Refresh the enquiry and try again.');
    } finally { setDownloading(false); }
  };
  const editable = !paid && paymentState !== 'PAID' && ['NEW', 'CONTACTED', 'FOLLOW_UP', 'PAYMENT_PENDING'].includes(status);
  const [open, setOpenState] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState('');
  const [prices, setPrices] = useState<Record<string, string>>({}), [pickup, setPickup] = useState(''), [note, setNote] = useState('');
  const setOpen = (value: boolean) => { setOpenState(value); onEditingChange?.(value); };
  // Opening the form fills it once: the saved bill, otherwise the estimate (RP price incl. add-ons
  // and pickup fee), so it is never empty. Background refreshes do not overwrite what is typed.
  const startEdit = () => {
    const byId = new Map(bill?.items.map(i => [i.itemId, i]));
    setPrices(Object.fromEntries(items.map(i => [i.id, byId.get(i.id) ? String(byId.get(i.id)!.finalPrice) : String(i.pricingSnapshot?.lines?.reduce((s, l) => s + Number(l.rpSubtotal || 0), 0) || '')])));
    setPickup(bill ? String(bill.pickupFee) : estimatePickupFee ? String(estimatePickupFee) : '0'); setNote(bill?.note || ''); setError('');
    setOpen(true);
  };
  // Coins follow the published reward rule automatically; staff only change prices.
  const lines = items.map(i => { const price = Number(prices[i.id] || 0); return { item: i, price, coins: defaultCoins(price, i) }; });
  const total = lines.reduce((s, l) => s + l.price, 0) + Number(pickup || 0), maxCoins = lines.reduce((s, l) => s + l.coins, 0);
  const save = async () => {
    if (pending) return; setError('');
    if (lines.some(l => !(l.price >= 0) || prices[l.item.id] === '')) { setError('Enter the final price for every item.'); return; }
    if (total <= 0) { setError('The final bill must be more than ₹0.'); return; }
    setPending(true);
    try {
      await api.post(`${endpoint}/${enquiryId}/final-bill`, { items: lines.map(l => ({ itemId: l.item.id, finalPrice: l.price })), pickupFee: Number(pickup || 0), note: note.trim() || undefined });
      setOpen(false); await onSaved('Final bill saved. The customer can now pay in the app.');
    } catch (e) { setError(axios.isAxiosError(e) && e.response?.data?.message ? e.response.data.message : workspaceError(e)); } finally { setPending(false); }
  };
  return <section className="sm-panel">
    <h2>Final bill & payment <PaymentStateBadge state={paymentState} /></h2>
    {paid && <button type="button" className="sm-btn" disabled={downloading} onClick={() => void downloadInvoice()}>{downloading ? 'Downloading…' : 'Download invoice'}</button>}
    {paid && error && <p role="alert" className="sm-notice">{error}</p>}
    {paid && <p className="sm-notice"><strong>Paid</strong> · {paid.method === 'COINS_ONLY' ? 'Coins only' : 'Razorpay'} · online {rupee(paid.payableAmount)} + {paid.coinsUsed} coins · {dateLabel(paid.paidAt ?? undefined)}{paid.razorpayPaymentId ? <> · Txn <code>{paid.razorpayPaymentId}</code></> : null}</p>}
    {bill ? <>
      <table className="sm-table"><tbody>
        {items.map(i => { const b = bill.items.find(x => x.itemId === i.id); return <tr key={i.id}><td>{i.categoryName} · {i.itemName} × {i.quantity}</td><td>{b ? rupee(b.finalPrice) : '—'}</td><td>{b ? `up to ${b.maxCoins} coins` : ''}</td></tr>; })}
        {bill.pickupFee > 0 && <tr><td>Pickup & delivery</td><td>{rupee(bill.pickupFee)}</td><td>no coins</td></tr>}
        <tr><td><strong>Total</strong></td><td><strong>{rupee(bill.totalAmount)}</strong></td><td>up to {bill.maxCoins} coins</td></tr>
      </tbody></table>
      <p>Billed {dateLabel(bill.billedAt)}{bill.billedBy ? ` by ${bill.billedBy}` : ''}{bill.note ? ` · ${bill.note}` : ''}</p>
      {bill.payments.length > 0 && <><h3>Payment attempts</h3><table className="sm-table"><thead><tr><th>Status</th><th>Method</th><th>Paid online</th><th>Coins</th><th>Razorpay</th><th>Date</th></tr></thead><tbody>
        {bill.payments.map(p => <tr key={p.id}><td>{p.status === 'REVIEW' ? 'Needs review' : p.status}</td><td>{p.method === 'COINS_ONLY' ? 'Coins only' : 'Razorpay'}</td><td>{rupee(p.payableAmount)}</td><td>{p.coinsUsed}</td><td><small>{p.razorpayPaymentId || p.razorpayOrderId || '—'}</small></td><td>{dateLabel(p.paidAt || p.createdAt)}</td></tr>)}
      </tbody></table></>}
    </> : <p>No final bill yet. Enter it once the service is complete; the customer then sees <strong>Pay Now</strong> in the app.</p>}
    {editable && !open && <button className="sm-btn sm-primary" onClick={startEdit}>{bill ? 'Edit final bill' : 'Enter final bill'}</button>}
    {open && <div>
      {status === 'PAYMENT_PENDING' && <p className="sm-notice">Changing the bill cancels any payment the customer has started and returns their held coins.</p>}
      {lines.map(({ item, coins: c }) => <label key={item.id}>{item.categoryName} · {item.itemName} × {item.quantity} — final price (₹) <small>· coins allowed: {c} (auto)</small><input type="number" min="0" step="0.01" value={prices[item.id] ?? ''} onChange={e => setPrices({ ...prices, [item.id]: e.target.value })} /></label>)}
      <label>Pickup & delivery fee (₹, no coins)<input type="number" min="0" step="0.01" value={pickup} onChange={e => setPickup(e.target.value)} /></label>
      <label>Note to customer (optional)<input maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label>
      <p><strong>Total {rupee(total)}</strong> · customer can use up to {maxCoins} coins · pays at least {rupee(Math.max(0, total - maxCoins))}</p>
      {error && <p role="alert" className="sm-notice">{error}</p>}
      <button className="sm-btn sm-primary" disabled={pending} onClick={() => void save()}>{pending ? 'Saving…' : 'Save & request payment'}</button>{' '}
      <button className="sm-btn" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
    </div>}
  </section>;
}
