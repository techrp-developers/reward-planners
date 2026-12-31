import { useEffect, useState } from 'react';
import axios from 'axios';
import { api } from '../../common/api/api';
import './EssentialNotifications.css';

type Rule = { provider: string; type: string; category: string; phone: string; mode: string; template: string };
type Settings = { admins: string; rules: Rule[] };
type Option = { id: string; name: string };
type Options = { providers: Option[]; types: Option[]; categories: (Option & {type: string})[]; templates: string[] };
const endpoint = '/admin/essential/clean-and-restoration/notifications';
const blank: Rule = { provider: '', type: '', category: '', phone: '', mode: 'off', template: 'cr_provider_new_lead' };
const message = (error: unknown) => axios.isAxiosError(error) && error.response?.data?.message || 'Could not access notification settings.';

export default function EssentialNotifications() {
  const [options, setOptions] = useState<Options>();
  const [settings, setSettings] = useState<Settings>({ admins: '', rules: [blank] });
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api.get<Options & {settings: Settings | null}>(endpoint, { signal: controller.signal }).then(({data}) => {
      setOptions(data);
      if (data.settings) setSettings(data.settings);
    }).catch(error => { if (!controller.signal.aborted) setNotice(message(error)); });
    return () => controller.abort();
  }, []);
  if (!options) return <p role="status">{notice || 'Loading WhatsApp settings…'}</p>;
  const change = (value: Partial<Settings>) => { setNotice(''); setSettings({ ...settings, ...value }); };
  const update = (index: number, patch: Partial<Rule>) =>
    change({ rules: settings.rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule) });
  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.put<{settings: Settings}>(endpoint, settings);
      setSettings(data.settings);
      setNotice('Settings saved. New enquiries will use these rules.');
    } catch (error) { setNotice(message(error)); }
    finally { setSaving(false); }
  };
  return <form className="essential-wa" onSubmit={e => { e.preventDefault(); void save(); }}>
    <small>ESSENTIALS / WHATSAPP</small>
    <h1>Clean and Restoration</h1>
    <fieldset disabled={saving}>
      <section>
        <h2>Office and support</h2>
        <label>Admin WhatsApp numbers<input placeholder="Use server defaults" value={settings.admins}
          onChange={e => change({ admins: e.target.value })} /></label>
        <p>Enter up to two numbers separated by a comma. Leave blank to use the server defaults for new leads and follow-ups.</p>
      </section>
      <h2>Provider notifications</h2>
      <p>Only enquiries with sharing consent qualify. Category rules take priority over service rules. Within each scope, a provider match takes priority. Rules route alerts without changing the assigned provider.</p>
      {settings.rules.map((rule, i) => {
        const select = (key: 'provider' | 'type' | 'category', label: string, values: Option[]) =>
          <label>{label}<select value={rule[key]} disabled={key === 'category' && !rule.type}
            onChange={e => update(i, { [key]: e.target.value, ...(key === 'type' ? { category: '' } : {}) })}>
            <option value="">All</option>{values.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></label>;
        return <section key={i}>
          <header><strong>{i ? 'Override ' + i : 'Default for all services'}</strong>
            {!!i && <button type="button" onClick={() => change({ rules: settings.rules.filter((_, n) => n !== i) })}>Remove</button>}</header>
          <div className="ewa-grid">
            {!!i && <>{select('provider', 'Assigned provider', options.providers)}
              {select('type', 'Service', options.types)}
              {select('category', 'Category', options.categories.filter(c => c.type === rule.type))}</>}
            <label>Delivery<select value={rule.mode} onChange={e => update(i, { mode: e.target.value })}>
              <option value="auto">On enquiry</option><option value="manual">Manual from enquiry</option><option value="off">Off</option>
            </select></label>
            <label>Provider WhatsApp number<input type="tel" required={rule.mode !== 'off'} value={rule.phone}
              onChange={e => update(i, { phone: e.target.value })} /></label>
            <label>Provider template<select value={rule.template} onChange={e => update(i, { template: e.target.value })}>
              {options.templates.map(t => <option key={t}>{t}</option>)}</select></label>
          </div>
        </section>;
      })}
      <header><button type="button" disabled={!options.providers.length && !options.types.length}
        onClick={() => change({ rules: [...settings.rules, { ...blank }] })}>+ Add override</button>
        <button type="submit">{saving ? 'Saving…' : 'Save settings'}</button></header>
      {!options.providers.length && !options.types.length && <p>Add an active provider or service to the catalogue to enable overrides.</p>}
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </form>;
}
