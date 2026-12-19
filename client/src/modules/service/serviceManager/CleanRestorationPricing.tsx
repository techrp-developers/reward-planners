import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../common/api/api';
import { workspaceError } from './shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, Pagination, StatusBadge } from './shared/WorkspaceUI';
import './cleanPricing.css';

const url = '/admin/essential/clean-and-restoration/pricing';
type Named = { id: string; name: string };
type Catalogue = {
  providers: Named[]; types: Named[]; pricingTypes: string[]; units: string[]; priceRoles: string[];
  categories: (Named & { providerId: string; serviceTypeId: string; treatments: { code: string; label: string }[] })[];
};
type Mapping = { serviceTypeId: string; categoryId: string; treatmentCode?: string | null; isDefault?: boolean };
type Amount = number | string | null;
type Prices = {
  standardPrice?: Amount; standardMin?: Amount; standardMax?: Amount;
  rpPrice?: Amount; rpMin?: Amount; rpMax?: Amount;
};
type Rule = { redemptionType: string; redemptionValue: Amount; canRedeemReward: boolean };
type Preview = Prices & {
  available: boolean; directSavings: Amount; directSavingsMin?: Amount; directSavingsMax?: Amount; maxRedemption: Amount; maxRedemptionMin: Amount; maxRedemptionMax: Amount;
  employeePaysAtMaxRedemption: Amount; employeePaysAtMaxRedemptionMin: Amount; employeePaysAtMaxRedemptionMax: Amount;
};
type Draft = Prices & Rule & {
  id?: string; version?: number; providerId: string; serviceCode: string; serviceName: string;
  priceRole: string; pricingType: string; unit: string; rpPriceMode: string; rpDiscountPercent?: Amount;
  maxRedemptionAmount?: Amount; isActive: boolean; remarks?: string; mappings: Mapping[];
};
type Row = Draft & { id: string; providerName: string; status: string; isPublished: boolean; preview: Preview; serviceTypes: string[] };
type List = { rows: Row[]; total: number };
type Totals = { rpSubtotal: Amount; applicableCoins: Amount; estimatedEmployeePayable: Amount; pickupFeeStatus: string; pickupFee: Amount;
  completenessNotes: string[]; isComplete: boolean; range?: { rpSubtotalMin: Amount; rpSubtotalMax: Amount; estimatedEmployeePayableMin: Amount; estimatedEmployeePayableMax: Amount; applicableCoinsMin: Amount; applicableCoinsMax: Amount } };
type Snapshot = { lines: (Preview & Rule & { serviceName: string; units: number; unit: string; displayText: string;
  employeePays: Amount; employeePaysMin: Amount; employeePaysMax: Amount; applicableCoins: Amount; applicableCoinsMin: Amount; applicableCoinsMax: Amount })[] };
const label = (s: string) => s.replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
const amount = (v?: Amount, currency = true) => v == null || v === '' ? '—' : (currency ? '₹' : '') + Number(v).toLocaleString('en-IN');
function span(value?: Amount, low?: Amount, high?: Amount, currency = true) {
  return low != null && high != null ? amount(low, currency) + '–' + amount(high, currency) : amount(value, currency);
}
const standard = (p: Prices) => span(p.standardPrice, p.standardMin, p.standardMax);
const rp = (p: Prices) => span(p.rpPrice, p.rpMin, p.rpMax);
const maximum = (p: Preview) => span(p.maxRedemption, p.maxRedemptionMin, p.maxRedemptionMax, false);
const payable = (p: Preview) => span(p.employeePaysAtMaxRedemption, p.employeePaysAtMaxRedemptionMin, p.employeePaysAtMaxRedemptionMax);
const reward = (p: Rule) => p.canRedeemReward ? p.redemptionValue + (p.redemptionType === 'percentage' ? '%' : ' coins') : 'Off';
const choices = (items: Named[]) => items.map(x => <option key={x.id} value={x.id}>{x.name}</option>);
const codes = (items: string[]) => items.map(x => <option key={x} value={x}>{label(x)}</option>);

export function Estimate({ summary: s, items }: { summary?: Totals; items?: { categoryName: string; pricingSnapshot?: Snapshot }[] }) {
  if (!s) return <>Price on enquiry</>;
  const r = s.range;
  const total = span(s.estimatedEmployeePayable, r?.estimatedEmployeePayableMin, r?.estimatedEmployeePayableMax);
  const coins = span(s.applicableCoins, r?.applicableCoinsMin, r?.applicableCoinsMax, false);
  const subtotal = span(s.rpSubtotal, r?.rpSubtotalMin, r?.rpSubtotalMax);
  if (!items) return s.rpSubtotal == null && !r ? <>Price on enquiry</> : <><strong>{total} {!s.isComplete && '(partial)'}</strong><small>RP {subtotal} · {coins} coins</small></>;
  return <div className="cp-estimate">
    {items.map((item, i) => <div key={i}><strong>{item.categoryName}</strong>
      {!item.pricingSnapshot?.lines.length && <p>Price on enquiry</p>}
      {item.pricingSnapshot?.lines.map((l, j) => <div className="cp-line" key={j}>
        <span>{l.serviceName} · {l.units} × {label(l.unit)}<small>{l.displayText}</small></span>
        <span>Standard {standard(l)} · RP {rp(l)} per unit<small>Reward {reward(l)} · Max {maximum(l)} coins</small></span>
        <span>{span(l.applicableCoins, l.applicableCoinsMin, l.applicableCoinsMax, false)} estimated coins<small>Employee pays {span(l.employeePays, l.employeePaysMin, l.employeePaysMax)}</small></span>
      </div>)}</div>)}
    <div className="cp-preview"><span>RP subtotal <b>{subtotal}</b></span><span>Estimated coins <b>{coins}</b></span>
      <span>Pickup <b>{s.pickupFeeStatus === 'INCLUDED' ? amount(s.pickupFee) : label(s.pickupFeeStatus)}</b></span>
      <span>{s.isComplete ? 'Estimated payable' : 'Partial estimate'} <b>{total}</b></span></div>
    {s.completenessNotes?.map(n => <p key={n}>{n}</p>)}
    <p>Estimated pricing only. No reward coins have been deducted.</p>
  </div>;
}

export function ManagePricing() {
  const [filters, setFilters] = useState({ page: 1, providerId: '', serviceTypeId: '', pricingType: '', active: '', search: '' });
  const [editing, edit] = useState<Draft>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const catalogue = useQuery({ queryKey: ['cr-pricing-catalogue'], queryFn: async ({signal}) =>
    (await api.get<{data: Catalogue}>(url + '/catalogue', {signal})).data.data });
  const list = useQuery({ queryKey: ['cr-pricing', filters], queryFn: async ({signal}) =>
    (await api.get<{data: List}>(url, {params: {...filters, limit: 20}, signal})).data.data });
  const change = (key: string, value: string) => setFilters({...filters, [key]: value, page: 1});
  const toggle = async (row: Row) => {
    setBusy(true); setError('');
    try {
      await api.patch(url + '/' + row.id + '/status', { version: row.version, action: row.isPublished ? 'UNPUBLISH' : 'PUBLISH' });
      await list.refetch();
    } catch (e) { setError(workspaceError(e)); } finally { setBusy(false); }
  };
  const cat = catalogue.data;
  if (catalogue.error) return <ErrorState message={workspaceError(catalogue.error)} retry={() => void catalogue.refetch()} />;
  if (!cat) return <LoadingState />;
  return <section className="sm-panel cp-panel">
    <div className="cr-heading"><div><h2>Service pricing</h2><p>Employee estimates assume maximum redemption for one unit.</p></div>
      <button className="sm-btn sm-primary" onClick={() => edit({ providerId: filters.providerId || cat.providers[0]?.id || '', serviceCode: '', serviceName: '',
        pricingType: 'FIXED', priceRole: 'BASE', unit: 'PAIR', rpPriceMode: 'DIRECT', canRedeemReward: true, redemptionType: 'percentage', redemptionValue: 12, isActive: true, mappings: [] })}>Add Pricing</button></div>
    <div className="cp-grid">
      <label>Provider<select value={filters.providerId} onChange={e => change('providerId', e.target.value)}><option value="">All providers</option>{choices(cat.providers)}</select></label>
      <label>Search service<input type="search" maxLength={100} placeholder="Name or code" value={filters.search} onChange={e => change('search', e.target.value)} /></label>
      <label>Service type<select value={filters.serviceTypeId} onChange={e => change('serviceTypeId', e.target.value)}><option value="">All services</option>{choices(cat.types)}</select></label>
      <label>Pricing type<select value={filters.pricingType} onChange={e => change('pricingType', e.target.value)}><option value="">All prices</option>{codes(cat.pricingTypes)}</select></label>
      <label>Status<select value={filters.active} onChange={e => change('active', e.target.value)}><option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {list.error ? <ErrorState message={workspaceError(list.error)} retry={() => void list.refetch()} /> : !list.data ? <LoadingState /> :
      !list.data.rows.length ? <EmptyState title="No pricing found" /> : <><div className="sm-table-wrap"><table className="sm-table"><thead><tr>
        {['#','Service name','Service type','Unit','Standard','RP price','Reward %','Max coins','Employee pays','Status','Action'].map(h => <th key={h}>{h}</th>)}
      </tr></thead><tbody>{list.data.rows.map((row,i) => <tr key={row.id}>
        <td>{(filters.page - 1) * 20 + i + 1}</td><td><strong>{row.serviceName}</strong><small>{row.providerName} · {label(row.pricingType)}</small></td>
        <td>{row.serviceTypes.join(', ') || (row.priceRole === 'FEE' ? 'Order fee' : 'Unmapped')}</td><td>{label(row.unit)}</td>
        <td>{standard(row)}</td><td>{rp(row)}</td><td>{reward(row)}</td><td>{maximum(row.preview)}</td><td><strong>{payable(row.preview)}</strong></td>
        <td><StatusBadge status={row.status.toLowerCase()} /></td><td><button className="sm-btn" onClick={() => edit(row)}>Edit</button>{' '}
          <button className="sm-btn" disabled={busy || (!row.isPublished && (!row.isActive || !row.preview.available || (!row.mappings.length && row.priceRole !== 'FEE')))} onClick={() => void toggle(row)}>{row.isPublished ? 'Unpublish' : 'Publish'}</button></td>
      </tr>)}</tbody></table></div><Pagination page={filters.page} limit={20} total={list.data.total} onChange={page => setFilters({...filters,page})} /></>}
    {editing && <Editor initial={editing} cat={cat} close={saved => { edit(undefined); if (saved) void list.refetch(); }} />}
  </section>;
}


function Editor({initial,cat,close}: {initial: Draft; cat: Catalogue; close: (saved: boolean) => void}) {
  const [d, set] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  const patch = (values: Partial<Draft>) => { set({...d,...values}); setError(''); };
  const fee = d.priceRole === 'FEE', range = d.pricingType === 'RANGE', discount = d.rpPriceMode === 'DISCOUNT_PERCENT';
  const preview = useQuery({ queryKey: ['cr-preview', d], retry: false, gcTime: 0, queryFn: async ({signal}) => {
    const result = await api.post<{data: Preview}>(url + '/preview', {...d, serviceName: 'Preview', serviceCode: 'PREVIEW'}, {signal});
    return result.data.data;
  }});
  const p = preview.data;
  const save = async (publish: boolean) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const body = {...d, publish};
      if (d.id) await api.patch(url + '/' + d.id, body);
      else await api.post(url, body);
      close(true);
    } catch (e) { setError(workspaceError(e)); setBusy(false); }
  };
  function number(key: keyof Prices | 'redemptionValue' | 'rpDiscountPercent' | 'maxRedemptionAmount', title: string, max?: Amount, disabled = false) {
    return <label>{title}<input type="number" min="0" step="0.01" max={max === '' ? undefined : max ?? 99999999.99} disabled={disabled}
      required={!disabled && (key === 'redemptionValue' || key === 'rpDiscountPercent')} value={d[key] ?? ''} onChange={e => patch({[key]:e.target.value})} /></label>;
  }
  function mapAt(index: number, value: Partial<Mapping>) {
    patch({ mappings: d.mappings.map((m,i) => i === index ? {...m,...value} : m) });
  }
  const invalidRange = range && [[d.standardMin,d.standardMax], ...(!discount ? [[d.rpMin,d.rpMax]] : [])]
    .some(([a,b]) => a !== '' && b !== '' && a != null && b != null && Number(a) > Number(b));
  return <dialog ref={ref} className="cp-editor sm-panel" aria-labelledby="cp-title" onCancel={e => { e.preventDefault(); if (!busy) close(false); }}>
    <form onSubmit={e => {e.preventDefault(); void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'publish');}}>
      <h2 id="cp-title">{d.id ? 'Edit pricing' : 'Add pricing'}</h2>
      <fieldset disabled={busy}>
        <div className="cp-grid">
          <label>Provider<select required disabled={!!d.id} value={d.providerId} onChange={e => patch({providerId:e.target.value,mappings:[]})}>{choices(cat.providers)}</select></label>
          <label>Service code<input required disabled={!!d.id} pattern="[A-Z][A-Z0-9_]{1,59}" maxLength={60} value={d.serviceCode} onChange={e => patch({serviceCode:e.target.value.toUpperCase()})} /></label>
          <label>Service name<input required maxLength={150} value={d.serviceName} onChange={e => patch({serviceName:e.target.value})} /></label>
          <label>Role<select disabled={d.serviceCode === 'PICKUP_DELIVERY' && !!d.id} value={d.priceRole} onChange={e => {
            const priceRole = e.target.value;
            patch(priceRole === 'FEE' ? {priceRole, pricingType:'FEE',unit:'ORDER',mappings:[],rpPriceMode:'DIRECT',canRedeemReward:false} :
              {priceRole, ...(fee ? {pricingType:'FIXED',unit:'ITEM'} : {}), mappings:d.mappings.map(m => ({...m,isDefault:false}))});
          }}>{codes(cat.priceRoles)}</select></label>
          <label>Pricing type<select disabled={fee} value={d.pricingType} onChange={e => patch({pricingType:e.target.value})}>{codes(cat.pricingTypes.filter(t => (t === 'FEE') === fee))}</select></label>
          <label>Unit<select disabled={fee} value={d.unit} onChange={e => patch({unit:e.target.value})}>{codes(cat.units)}</select></label>
        </div>
        {!fee && <><h3>Service categories</h3>{d.mappings.map((m,i) => {
          const categories = cat.categories.filter(c => c.providerId === d.providerId && c.serviceTypeId === m.serviceTypeId);
          const treatments = categories.find(c => c.id === m.categoryId)?.treatments || [];
          return <div key={i} className="cp-grid">
            <label>Service type<select required value={m.serviceTypeId} onChange={e => mapAt(i,{serviceTypeId:e.target.value,categoryId:'',treatmentCode:null})}><option value="">Select type</option>{choices(cat.types)}</select></label>
            <label>Category<select required value={m.categoryId} onChange={e => mapAt(i,{categoryId:e.target.value,treatmentCode:null})}><option value="">Select category</option>{choices(categories.filter(c => c.id === m.categoryId || !d.mappings.some(other => other.categoryId === c.id)))}</select></label>
            <label>Treatment<select value={m.treatmentCode || ''} onChange={e => mapAt(i,{treatmentCode:e.target.value || null})}><option value="">Any treatment</option>{treatments.map(t => <option key={t.code} value={t.code}>{t.label}</option>)}</select></label>
            {d.priceRole === 'BASE' && <label className="cp-check"><input type="checkbox" checked={!!m.isDefault} onChange={e => mapAt(i,{isDefault:e.target.checked})} />Default if sole option</label>}
            <button className="sm-btn" type="button" onClick={() => patch({mappings:d.mappings.filter((_,j) => i !== j)})}>Remove</button>
          </div>;
        })}<button className="sm-btn" type="button" onClick={() => patch({mappings:[...d.mappings,{categoryId:'',serviceTypeId:''}]})}>+ Add category</button></>}
        <h3>Prices per unit (₹)</h3>
        <div className="cp-grid">
          <label>RP calculation<select disabled={fee} value={d.rpPriceMode} onChange={e => patch({rpPriceMode:e.target.value})}><option value="DIRECT">Direct RP price</option><option value="DISCOUNT_PERCENT">Discount percentage</option></select></label>
          {range ? <>{number('standardMin','Standard minimum')}{number('standardMax','Standard maximum')}</> : number('standardPrice','Standard price')}
          {discount ? number('rpDiscountPercent','Discount %',100) : range ? <>{number('rpMin','RP minimum',d.standardMin)}{number('rpMax','RP maximum',d.standardMax)}</> : number('rpPrice','RP price',d.standardPrice)}
        </div>
        <div className="cp-grid">
          <label className="cp-check"><input type="checkbox" disabled={fee} checked={d.canRedeemReward} onChange={e => patch({canRedeemReward:e.target.checked})} />Allow rewards</label>
          {number('redemptionValue',d.redemptionType === 'fixed' ? 'Coins per unit' : 'Redemption %',d.redemptionType === 'fixed' ? undefined : 100,!d.canRedeemReward)}
          {number('maxRedemptionAmount','Coin cap per unit',undefined,!d.canRedeemReward)}
          <label className="cp-check"><input type="checkbox" checked={d.isActive} onChange={e => patch({isActive:e.target.checked})} />Active</label>
        </div>
        <label>Customer remarks<textarea maxLength={500} value={d.remarks || ''} onChange={e => patch({remarks:e.target.value})} /></label>
        <h3>Live price preview</h3>
        <div aria-live="polite">{p?.available ? <div className="cp-preview">
          <span>Standard <b>{standard(p)}</b></span><span>RP price <b>{rp(p)}</b></span>
          <span>Direct savings <b>{span(p.directSavings, p.directSavingsMin, p.directSavingsMax)}</b></span><span>Reward <b>{reward(d)}</b></span>
          <span>Max coins <b>{maximum(p)}</b></span><span>Employee pays <b>{payable(p)}</b></span>
        </div> : preview.isPending ? 'Calculating…' : !preview.error && 'Price on enquiry'}</div>
        {d.id && 'isPublished' in initial && !!initial.isPublished && <p>Saving a draft will unpublish this price.</p>}
        {(error || preview.error || invalidRange) && <p role="alert">{error || (invalidRange ? 'Minimum cannot exceed maximum.' : workspaceError(preview.error))}</p>}
        <div className="cp-actions"><button className="sm-btn" type="button" onClick={() => close(false)}>Cancel</button>
          <button className="sm-btn" type="submit" value="draft" disabled={!p || invalidRange}>Save Draft</button>
          <button className="sm-btn sm-primary" type="submit" value="publish" disabled={!p?.available || !d.isActive || invalidRange || (!fee && !d.mappings.length)}>Publish Pricing</button></div>
      </fieldset>
    </form>
  </dialog>;
}
