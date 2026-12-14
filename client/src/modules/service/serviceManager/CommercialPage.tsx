import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { History, Pencil, RefreshCw } from 'lucide-react';
import { api } from '../../../common/api/api';
import { catalogueOptions, dateLabel, inr, workspaceApi, workspaceError, type CatalogueRow, type PageData } from './shared/workspaceApi';
import { Drawer, EmptyState, ErrorState, LoadingState, PageHeader, Pagination, RefreshStatus, StatusBadge } from './shared/WorkspaceUI';
import { useServiceRead } from './shared/serviceRefresh';
import { getRewardRuleCapability, listMaster, masterApi, previewPricing, type MasterList, type MasterRow, type PreviewResult, type RewardRuleCapability } from './master/masterApi';

const unavailableCapability: RewardRuleCapability = {
  can_configure: false, reason: 'Reward configuration capability is unavailable. Retry or contact an administrator.',
  policy_approved: false, schema_compatible: false, wallet_settlement_enabled: false,
  operational_rewards_enabled: false, wallet_reason: 'Wallet capability could not be verified.',
};

export default function CommercialPage({ rewards = false }: { rewards?: boolean }) {
  const [services, setServices] = useState<CatalogueRow[]>([]);
  const [service, setService] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<MasterList>({ rows: [], total: 0, page: 1, limit: 20, mrp_supported: false });
  const [capability, setCapability] = useState<RewardRuleCapability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [row, setRow] = useState<MasterRow | null>(null);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await listMaster({ service_id: service || undefined, page, limit: 20 });
      if (id === requestId.current) setData(result);
    } catch (err) {
      if (id === requestId.current) setError(workspaceError(err));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [service, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let active = true;
    void catalogueOptions('services').then(rows => { if (active) setServices(rows); }).catch(() => {});
    void getRewardRuleCapability().then(value => { if (active) setCapability(value); }).catch(err => { if (active) setNotice(workspaceError(err)); });
    return () => { active = false; };
  }, []);

  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title={rewards ? 'Reward Rules' : 'Pricing Management'} description={rewards ? 'Configure variant earning and redemption rules using the Service Master pricing and audit workflow.' : 'Manage approved MRP and service price basis using the Service Master pricing engine.'}>
      <button className="sm-btn" disabled={loading} onClick={() => void load()}><RefreshCw size={15} />Refresh</button>
    </PageHeader>
    <div className="sm-notice">
      {rewards
        ? capability ? capability.can_configure
          ? `Reward rules can be configured under the approved existing policy. Wallet settlement is ${capability.wallet_settlement_enabled ? 'enabled' : 'disabled'}; disabled settlement never advertises rewards to customers.`
          : capability.reason
          : 'Checking reward-rule policy and wallet schema compatibility…'
        : 'Selling Price is calculated by the Service Master pricing engine. Fixed-price services show the GST-inclusive customer payable separately from the professional fee. Existing orders are unchanged.'}
    </div>
    {!data.mrp_supported && <div className="sm-notice">Approved MRP editing is unavailable until pricing presentation migration 20261205_01 is installed. Historical original_price is not treated as an approved MRP.</div>}
    {notice && <p role="status" className="sm-notice">{notice}</p>}
    <section className="sm-panel">
      <div className="sm-toolbar">
        <label className="sm-inline-label">Service
          <select value={service} onChange={event => { setService(event.target.value); setPage(1); }}>
            <option value="">All In-House services</option>
            {services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <Link className="sm-btn" to="/service/master-history"><History size={16} />Change history</Link>
      </div>
      {error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <>
        <div className="sm-table-wrap">
          <table className="sm-table">
            <thead><tr><th>Service / Variant</th><th>Approved MRP</th><th>Selling Price</th><th>RP Price</th><th>Earn Coins</th><th>Redeem Coins</th><th>Reward Status</th><th>Actions</th></tr></thead>
            <tbody>{data.rows.map(item => <tr key={item.variant_id}>
              <td><strong>{item.service_name}</strong><small>{item.variant_title}</small></td>
              <td>{item.approved_mrp ? inr(item.approved_mrp) : '—'}</td>
              <td>{item.payable_without_redemption == null ? 'Enquiry only' : <>{inr(item.payable_without_redemption)}<small>{item.pricing_mode === 'fixed_price' ? item.price_includes_gst ? 'GST-inclusive fixed price' : `Fee ${inr(item.raw_price)} excl. GST + GST/fees` : 'GST-inclusive legacy price'}</small></>}</td>
              <td>{Number(item.can_redeem_reward) && item.payable_with_max_redemption != null ? <>{inr(item.payable_with_max_redemption)}<small>with up to {item.max_redeem_coins || 0} coins</small><small>{capability?.operational_rewards_enabled ? 'Available at checkout if published' : 'Configured only · not offered to customers'}</small></> : '—'}</td>
              <td>{Number(item.can_earn_reward) ? item.reward_coins ?? 0 : '—'}</td>
              <td>{Number(item.can_redeem_reward) ? item.max_redeem_coins ?? 0 : '—'}</td>
              <td><RewardStatus row={item} capability={capability} /><StatusBadge status={item.publication_status} /></td>
              <td><button className="sm-btn" onClick={() => setRow(item)}><Pencil size={14} />Edit {rewards ? 'rule' : 'price'}</button></td>
            </tr>)}</tbody>
          </table>
          {!data.rows.length && <EmptyState title="No In-House variants" description="Classify existing services or add variants to begin." />}
        </div>
        <Pagination page={page} total={data.total} limit={20} onChange={setPage} />
      </>}
    </section>
    {row && <CommercialEditor row={row} rewards={rewards} capability={capability || unavailableCapability} mrpSupported={data.mrp_supported} onClose={() => setRow(null)} onSaved={() => {
      setRow(null);
      setNotice(`${rewards ? 'Reward rule' : 'Pricing'} saved. Service Master pricing history and audit logs were updated.`);
      void load();
    }} />}
  </div>;
}

function RewardStatus({ row, capability }: { row: MasterRow; capability: RewardRuleCapability | null }) {
  if (row.pricing_mode === 'enquiry_only') return <small>Enquiry only · rewards not applied</small>;
  const configured = Boolean(row.can_earn_reward || row.can_redeem_reward);
  if (!configured) return <small>No rules configured{capability && !capability.policy_approved ? ' · policy approval pending' : ''}</small>;
  return <>
    <small>Configured rules</small>
    {capability && !capability.policy_approved && <small>Rule changes pending policy approval</small>}
    {!capability?.schema_compatible && <small>Wallet schema incompatible</small>}
    {!capability?.operational_rewards_enabled
      ? <small>Not operational · {capability?.wallet_reason || 'settlement disabled'}</small>
      : row.publication_status !== 'published' || row.variant_status !== 1 || row.service_status !== 1
        ? <small>Not operational · not published/active</small>
        : <small>Operational rewards enabled</small>}
  </>;
}

function CommercialEditor({ row, rewards, capability, mrpSupported, onClose, onSaved }: {
  row: MasterRow; rewards: boolean; capability: RewardRuleCapability; mrpSupported: boolean; onClose: () => void; onSaved: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const currentMode = Number(row.can_earn_reward) ? Number(row.can_redeem_reward) ? 'both' : 'earn' : Number(row.can_redeem_reward) ? 'redeem' : 'none';
  const [mode, setMode] = useState(currentMode);
  const [maximumPreview, setMaximumPreview] = useState(true);
  const live = row.publication_status === 'published' && row.service_status === 1 && row.variant_status === 1;

  const rewardValues = (form: HTMLFormElement) => {
    const values = new FormData(form);
    return {
      mode,
      earn_reward_type: values.get('earn_reward_type') || row.earn_reward_type || 'fixed',
      earn_reward_value: values.get('earn_reward_value') || row.earn_reward_value || '0',
      max_earn_reward: values.get('max_earn_reward') ?? row.max_earn_reward ?? '',
      redemption_type: values.get('redemption_type') || row.redemption_type || 'fixed',
      redemption_value: values.get('redemption_value') || row.redemption_value || '0',
      max_redemption_amount: values.get('max_redemption_amount') ?? row.max_redemption_amount ?? '',
    };
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    const form = event.currentTarget;
    const values = new FormData(form);
    const body: Record<string, unknown> = {
      version: row.version,
      reason: values.get('reason'),
      confirm_live_change: values.get('confirm_live_change') === 'on',
    };
    if (rewards) {
      body.rewards = rewardValues(form);
      body.reward_policy_acknowledged = values.get('policy_acknowledged') === 'on';
    } else {
      body.price = values.get('price');
      if (mrpSupported) {
        body.approved_mrp = values.get('approved_mrp');
        body.mrp_approval_confirmed = values.get('mrp_approval_confirmed') === 'on';
      }
    }
    try {
      await api.patch(`${masterApi}/variants/${row.variant_id}/pricing`, body);
      onSaved();
    } catch (err) {
      setError(workspaceError(err));
    } finally {
      setSaving(false);
    }
  };

  const quote = async (form: HTMLFormElement) => {
    setPreviewing(true);
    setError('');
    const values = new FormData(form);
    try {
      const result = await previewPricing({
        variant_id: row.variant_id,
        rewards: rewardValues(form),
        wallet_balance: values.get('wallet_balance') || undefined,
        requested_coins: maximumPreview ? null : values.get('requested_coins'),
      });
      setPreview(result);
    } catch (err) {
      setError(workspaceError(err));
    } finally {
      setPreviewing(false);
    }
  };

  return <Drawer title={rewards ? 'Edit reward rule' : 'Edit price and MRP'} dirty={dirty && !saving} onClose={onClose}>
    <form className="sm-form" onSubmit={event => void submit(event)} onChange={() => { setDirty(true); setPreview(null); }}>
      <div className="sm-notice"><strong>{row.service_name}</strong><span>{row.variant_title}</span></div>
      {!rewards ? <>
        <label>{row.pricing_mode === 'fixed_price' && !row.price_includes_gst ? 'Professional fee excluding GST (INR)' : 'Price basis (GST-inclusive for this pricing mode) (INR)'}
          <input name="price" type="number" min="0" max="99999999.99" step="0.01" required defaultValue={row.raw_price} />
        </label>
        <p className="sm-help">Current customer Selling Price: {row.payable_without_redemption == null ? 'Enquiry only' : inr(row.payable_without_redemption)}. For fixed-price services this amount includes GST and configured fixed fees; the fee entered above may exclude GST.</p>
        {mrpSupported ? <>
          <label>Approved MRP (includes GST and fixed fees) (INR)<input name="approved_mrp" type="number" min="0" max="99999999.99" step="0.01" defaultValue={row.approved_mrp || ''} /></label>
          <p className="sm-help">Approved MRP is separate from historical original_price and cannot be lower than the regular customer payable.</p>
          <label className="sm-checkbox"><input type="checkbox" name="mrp_approval_confirmed" />I confirm this is the approved regular comparison MRP.</label>
        </> : <p className="sm-help">MRP requires pricing presentation migration 20261205_01.</p>}
      </> : <>
        <label>Reward mode<select name="mode" value={mode} onChange={event => setMode(event.target.value)}>
          <option value="none">No Rewards</option>
          <option value="earn" disabled={!capability.can_configure && currentMode !== 'earn'}>Earn Rewards Only</option>
          <option value="redeem" disabled={!capability.can_configure && currentMode !== 'redeem'}>Redeem Rewards Only</option>
          <option value="both" disabled={!capability.can_configure && currentMode !== 'both'}>Earn + Redeem Rewards</option>
        </select></label>
        {!capability.can_configure && <div className="sm-notice">{capability.reason} Existing rules can be disabled; new activation and rule changes stay blocked.</div>}
        {(mode === 'earn' || mode === 'both') && <fieldset disabled={!capability.can_configure}>
          <legend>Earning configuration</legend>
          <label>Earn type<select name="earn_reward_type" defaultValue={row.earn_reward_type || 'fixed'}><option value="fixed">Fixed coins</option><option value="percentage">Percentage of fee basis</option></select></label>
          <label>Earn value<input name="earn_reward_value" type="number" min="0" step="0.01" required defaultValue={row.earn_reward_value || '0'} /></label>
          <label>Maximum earned coins (blank or 0 = no cap)<input name="max_earn_reward" type="number" min="0" step="1" defaultValue={row.max_earn_reward || ''} /></label>
        </fieldset>}
        {(mode === 'redeem' || mode === 'both') && <fieldset disabled={!capability.can_configure}>
          <legend>Redemption configuration</legend>
          <label>Redemption type<select name="redemption_type" defaultValue={row.redemption_type || 'fixed'}><option value="fixed">Fixed coins</option><option value="percentage">Percentage of fee basis</option></select></label>
          <label>Redemption value<input name="redemption_value" type="number" min="0" step="0.01" required defaultValue={row.redemption_value || '0'} /></label>
          <label>Maximum redemption coins (blank or 0 = no additional cap)<input name="max_redemption_amount" type="number" min="0" step="1" defaultValue={row.max_redemption_amount || ''} /></label>
        </fieldset>}
        <div className="sm-notice">Existing policy: percentage rules yield whole coins rounded down; 1 coin = ₹1. Redemption is limited by the rule, payable amount and wallet balance. Live offers disable redemption. Earnings are credited after eligible completion.</div>
        {mode !== 'none' && capability.can_configure && <label className="sm-checkbox"><input type="checkbox" name="policy_acknowledged" required />I am authorised to apply the approved reward rules.</label>}
        <fieldset>
          <legend>Pricing-engine preview</legend>
          <label>Example wallet balance (blank = enough coins for the maximum)<input name="wallet_balance" type="number" min="0" max="1000000" step="1" defaultValue="" /></label>
          <label className="sm-checkbox"><input type="checkbox" checked={maximumPreview} onChange={event => setMaximumPreview(event.target.checked)} />Preview maximum eligible redemption</label>
          {!maximumPreview && <label>Requested coins (zero is valid)<input name="requested_coins" type="number" min="0" max="1000000" step="1" defaultValue="0" /></label>}
          <button className="sm-btn" type="button" disabled={previewing} onClick={event => { const form = event.currentTarget.form; if (form) void quote(form); }}>{previewing ? 'Calculating…' : 'Calculate preview'}</button>
          {preview?.steps && <dl className="sm-preview">
            <dt>Approved MRP</dt><dd>{preview.steps.approved_mrp ? inr(preview.steps.approved_mrp) : 'Not set'}</dd>
            <dt>Selling Price (before redemption)</dt><dd>{inr(preview.steps.service_price)}</dd>
            <dt>GST</dt><dd>{preview.steps.gst_rate ? `${inr(preview.steps.gst_amount)} @ ${preview.steps.gst_rate}%` : 'Included in legacy price / not configured'}</dd>
            <dt>Government / follow-up fees</dt><dd>{preview.steps.govt_fee_type === 'fixed' ? inr(preview.steps.govt_fee) : preview.steps.govt_fee_type} / {preview.steps.follow_up_fee_type === 'fixed' ? inr(preview.steps.follow_up_fee) : preview.steps.follow_up_fee_type}</dd>
            <dt>Maximum redeemable coins</dt><dd>{preview.steps.max_redeemable_coins}</dd>
            <dt>RP Price with maximum eligible coins</dt><dd>{inr(preview.steps.max_rp_price)}</dd>
            <dt>Example wallet balance</dt><dd>{preview.steps.wallet_balance == null ? 'Assumed sufficient' : preview.steps.wallet_balance}</dd>
            <dt>Requested coins</dt><dd>{preview.steps.requested_coins == null ? 'Maximum eligible' : preview.steps.requested_coins}</dd>
            <dt>Actual eligible coins</dt><dd>{preview.steps.actual_eligible_coins}</dd>
            <dt>Applied redemption benefit</dt><dd>{inr(preview.steps.rp_benefit)}</dd>
            <dt>Customer final payable</dt><dd>{preview.with_redemption ? inr(preview.with_redemption.final_payable_amount) : '—'}</dd>
            <dt>Potential earned coins</dt><dd>{preview.steps.earn_coins}</dd>
          </dl>}
          <p className="sm-help">{preview?.note || 'Calculated by the Service Master pricing engine. Checkout rechecks the customer wallet, offers and settlement capability.'}</p>
          {preview?.wallet_capabilities && !preview.wallet_capabilities.redemption_enabled && <p className="sm-help">{preview.wallet_capabilities.unavailable_reason}</p>}
          {preview?.warnings?.map(warning => <p className="sm-notice" key={warning}>{warning}</p>)}
        </fieldset>
      </>}
      {live && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" required />This variant is live. I confirm this change affects future customer prices immediately.</label>}
      <input type="hidden" name="reason" value="Pricing or rewards updated from Service dashboard" />
      {error && <ErrorState message={error} />}
      <footer>
        <button className="sm-btn" type="button" disabled={saving} onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) onClose(); }}>Cancel</button>
        <button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </footer>
    </form>
  </Drawer>;
}

interface AuditRow {
  id: number; entity_type: string; entity_id: number; action: string; reason: string; actor_name: string; created_at: string;
  before_json: Record<string, unknown> | string | null; after_json: Record<string, unknown> | string | null;
}
export function ActivityPage() {
  const [page, setPage] = useState(1);
  const action = new URLSearchParams(window.location.search).get('action') || undefined;
  const query = useServiceRead('activity', { page, action }, async signal => (await api.get<{ data: PageData<AuditRow> }>(`${workspaceApi}/audit-logs`, { params: { page, action }, signal })).data.data, { keepPrevious: true });
  const data = query.data || { rows: [], total: 0, page: 1, limit: 20 }, loading = query.isPending;
  const error = !query.data && query.error ? workspaceError(query.error) : '';
  const load = () => query.refetch({ cancelRefetch: false });
  return <div className="sm-workspace">
    <PageHeader title="Activity Logs" description="Recorded changes to In-House catalogue, prices and reward settings."><button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} className={query.isFetching ? 'sm-spin' : ''} />Refresh</button></PageHeader>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    <section className="sm-panel">
      {error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <>
        <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Change</th><th>Manager</th><th>Reason</th><th>Recorded at</th><th>History</th></tr></thead><tbody>{data.rows.map(row => <tr key={row.id}>
          <td><strong>{row.action}</strong><small>{row.entity_type} #{row.entity_id}</small></td><td>{row.actor_name || 'Manager'}</td><td>{row.reason}</td><td>{dateLabel(row.created_at)}</td>
          <td><details><summary>Before / After</summary><pre className="sm-json">{JSON.stringify({ before: typeof row.before_json === 'string' ? JSON.parse(row.before_json) : row.before_json, after: typeof row.after_json === 'string' ? JSON.parse(row.after_json) : row.after_json }, null, 2)}</pre></details></td>
        </tr>)}</tbody></table>{!data.rows.length && <EmptyState title="No recorded changes" />}</div>
        <Pagination page={page} total={data.total} limit={20} onChange={setPage} />
      </>}
    </section>
  </div>;
}
