import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { FiArrowLeft, FiPlus, FiSmartphone } from "react-icons/fi";
import { api } from "../../common/api/api";
import { useAuth } from "../../common/auth/useAuth";
import { OfferCard, Store } from "./EmployeeOffers";
import { CampaignChannels, CampaignResults } from "./CampaignChannels";
import { formats, newAd, phase, placements, type Ad, type Creative, type Report, type Linked } from "./mobileAd";

const endpoint = "/auth/marketing/mobile-ads";
const field = "block w-full min-w-0 mt-1 rounded-xl border border-slate-200 bg-white p-2.5 text-sm text-slate-900";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-purple-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const secondary = "rounded-xl border border-purple-200 px-3 py-2 text-sm font-semibold text-purple-800 bg-white disabled:opacity-50";
const errorText = (err: unknown) => isAxiosError(err) && err.response?.data?.message || "Could not complete this action. Please retry.";
const money = (value: number) => value.toLocaleString("en-IN",{style:"currency",currency:"INR"});
const day = (value: number) => new Date(value).toLocaleDateString("en-IN",{ day:"numeric",month:"short",year:"numeric" });
const local = (value: number) => value ? new Date(value-new Date(value).getTimezoneOffset()*60000).toISOString().slice(0,16) : "";
type Data = { companies: {company_id:number; company_name:string}[]; ads: Report[] };

function OfferDestination({url,change}:{url:string;change:(value:string)=>void}) {
  const pages = useQuery({
    queryKey: ["offer-page-destinations"],
    queryFn: () => Promise.all(["product","service"].map(async module => {
      const response = await api.get<{data:{id:number; title:string;published:boolean;ends:number}[]}>("/content/festivals",{params:{module}});
      return response.data.data.map(page=>({...page,module,link:"rp://"+module+"-collection/"+page.id}));
    })),
  });
  const internal = url.startsWith("rp://");
  const options = pages.data?.flat() ?? [];
  return <div className="space-y-2">
    <label>Open on tap<select className={field} value={internal?url:""} onChange={e=>change(e.target.value)}>
      <option value="">Standard offer or website</option>
      {internal && !options.some(page=>page.link===url) && <option value={url}>Selected collection</option>}
      {options.map(page=><option key={page.link} value={page.link}>
        {page.module==="product"?"Shopping":"Services"} / {page.title}{!page.published?" (draft)":page.ends<=Date.now()?" (expired)":""}
      </option>)}
    </select></label>
    {pages.isError && <small>Could not load collection pages.</small>}
    {internal ? <p className="text-xs">Publish the page for the same dates as this offer. Coupon offers show the claim screen first.</p> :
      <label>Destination URL<input className={field} type="url" pattern="https://.+" placeholder="https://" value={url} onChange={e=>change(e.target.value)} /></label>}
  </div>;
}

export default function MobileAds() {
  const {user} = useAuth();
  const cache = useQueryClient();
  const {data,isError,refetch} = useQuery({
    queryKey:["mobile-ads",user?.user_id], refetchInterval:60000,
    queryFn: async () => (await api.get<Data>(endpoint)).data,
  });
  const [draft,setDraft] = useState<Ad>();
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("");
  const [code,setCode] = useState("");
  const [preview,setPreview] = useState(false);
  const [placement,setPlacement] = useState("offers");
  const [results,setResults] = useState<number>();
  const linkedPreview=useQuery({
    queryKey:["marketing-preview",user?.user_id,placement],enabled:preview && !draft,staleTime:0,
    queryFn:async()=> (await api.get<Linked[]>(endpoint+"/preview",{params:{placement}})).data,
  });

  function edit(ad?: Ad) {
    setNotice(""); setError(""); setDraft(ad); setPreview(false);
  }
  async function run(work: () => Promise<void>) {
    setBusy(true); setNotice(""); setError("");
    try { await work(); }
    catch(err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  function save(ad: Ad) {
    void run(async () => {
      await api.post(endpoint,ad);
      setDraft(undefined); setNotice("Campaign saved · " + phase(ad));
      await Promise.all([refetch(),cache.invalidateQueries({queryKey:["marketing-overview"]})]);
    });
  }
  function redeem(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api.post(endpoint + "/redeem",{code});
      setCode(""); setNotice("Coupon redeemed."); await refetch();
    });
  }
  if (!data) return isError ? <button className={secondary} onClick={() => void refetch()}>Unable to load mobile ads. Retry</button> : <p>Loading mobile campaigns…</p>;
  const alert = <>{error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-emerald-900">{notice}</p>}</>;
  if (draft) {
    const c = draft.creative;
    const change = (patch: Partial<Ad>) => setDraft(previous => {
      if (!previous) return previous;
      const next = {...previous,...patch};
      if ("starts" in patch || "ends" in patch) {
        const move = (v:number, key:"starts"|"ends") => v===previous[key]?next[key]:v;
        next.channels=previous.channels?.map(ch=>({...ch,starts:move(ch.starts,"starts"),ends:move(ch.ends,"ends")}));
        next.creative={...previous.creative,cardStarts:move(previous.creative.cardStarts??previous.starts,"starts"),
          cardEnds:move(previous.creative.cardEnds??previous.ends,"ends")};
      }
      return next;
    });
    const creative = (patch: Partial<Creative>) => setDraft(previous => previous && ({...previous,creative:{...previous.creative,...patch}}));
    const toggle = <T,>(values:T[],v:T) => values.includes(v) ? values.filter(i => i!==v) : [...values,v];
    const upload = (file:File) => void run(async () => {
      const body = new FormData(); body.append("media",file);
      const result = await api.post(endpoint + "/media",body);
      creative({media:result.data.media,src:result.data.src});
    });
    const submit = (e:FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
      const status = submitter?.value === "publish" ? "active" : draft.status;
      save({...draft,status});
    };
    return <div className="mk space-y-4">
      <button disabled={busy} className={secondary} onClick={() => edit()}><FiArrowLeft className="inline" /> Mobile campaigns</button>
      <h1 className="text-2xl font-bold">{draft.id ? "Edit campaign" : "New mobile campaign"}</h1>
      <form className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_330px]" onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-5 text-sm">
          <div className="mk-card grid gap-4 sm:grid-cols-2">
            <h2 className="text-lg font-semibold sm:col-span-2">Creative</h2>
            <label>Campaign type<select className={field} value={c.campaignType??(c.sponsored?"EXTERNAL_ADVERTISER":"IN_HOUSE")}
              onChange={e=>creative({campaignType:e.target.value as Creative["campaignType"],sponsored:e.target.value==="EXTERNAL_ADVERTISER"})}>
              <option value="IN_HOUSE">In-house</option><option value="EXTERNAL_ADVERTISER">External advertiser</option>
            </select></label>
            <label>Festival · optional<input className={field} maxLength={80} value={c.festival||""} onChange={e=>creative({festival:e.target.value})}/></label>
            <label>Format<select className={field} value={c.format} onChange={e => {
              const format = e.target.value as Creative["format"];
              creative({format,coupon:["offer","deal"].includes(format),sponsored:["product","service"].includes(format) || c.sponsored});
            }}>{Object.entries(formats).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <label>Brand or advertiser<input className={field} required maxLength={90} list="rp-brands" value={c.brand} onChange={e => creative({brand:e.target.value})} /></label>
            <datalist id="rp-brands">{[...new Set(data.ads.map(a => a.creative.brand))].map(name => <option key={name}>{name}</option>)}</datalist>
            <label>Headline<input className={field} required maxLength={120} value={c.title} onChange={e => creative({title:e.target.value})} /></label>
            <label>Category<input className={field} maxLength={60} placeholder="Food, travel, fitness…" value={c.category} onChange={e => creative({category:e.target.value})} /></label>
            <label className="sm:col-span-2">Description<textarea className={field} maxLength={500} value={c.description} onChange={e => creative({description:e.target.value})} /></label>
            <label className="sm:col-span-2">Image or MP4 · up to 15 MB<input className={field} type="file" accept="image/jpeg,image/png,image/webp,video/mp4"
              onChange={e => { const file=e.target.files?.[0]; if(file) upload(file); e.target.value=""; }} /></label>
            {c.media && <button className={secondary} type="button" onClick={() => creative({media:"",src:""})}>Remove media</button>}
            <OfferDestination url={c.url} change={url=>creative({url})}/>
            <label>Link label<input className={field} maxLength={32} placeholder="Explore" value={c.button} onChange={e => creative({button:e.target.value})} /></label>
            {["challenge","referral"].includes(c.format) && <p className="sm:col-span-2">Link to the activity that verifies participation and handles any rewards.</p>}
            <label><input type="checkbox" checked={c.sponsored || c.campaignType==="EXTERNAL_ADVERTISER"} disabled={c.campaignType==="EXTERNAL_ADVERTISER"} onChange={e => creative({sponsored:e.target.checked})} /> Sponsored</label>
            <label><input type="checkbox" checked={c.coupon} onChange={e => creative({coupon:e.target.checked})} /> Issue single-use coupons</label>
            {c.coupon && <label className="sm:col-span-2">Coupon stock · 0 for unlimited<input className={field} type="number" min={0} max={10000000} required value={draft.claim_limit} onChange={e => change({claim_limit:Number(e.target.value)})} /></label>}
            <label className="sm:col-span-2">Terms and redemption instructions<textarea className={field} maxLength={1500} value={c.terms} onChange={e => creative({terms:e.target.value})} /></label>
          </div>
          <div className="mk-card space-y-4">
            <h2 className="text-lg font-semibold">Placements</h2>
            <div className="flex flex-wrap gap-2">{Object.entries(placements).map(([key,label]) =>
              <button key={key} type="button" aria-pressed={c.placements.includes(key)} className={c.placements.includes(key)?primary:secondary}
                onClick={() => creative({placements:toggle(c.placements,key)})}>{label}</button>)}</div>
            <h2 className="text-lg font-semibold">Employee audience</h2>
            {!data.companies.length && <p role="alert">You have no assigned active companies.</p>}
            <div className="max-h-48 overflow-auto">{data.companies.map(co => <label className="block py-1" key={co.company_id}>
              <input type="checkbox" checked={draft.companies.includes(co.company_id)} onChange={() => change({companies:toggle(draft.companies,co.company_id)})} /> {co.company_name}</label>)}</div>
            <button type="button" className={secondary} onClick={() => change({companies:data.companies.map(co=>co.company_id)})}>Select all assigned companies</button>
            <label className="block">Default address city · optional<input className={field} value={c.city} maxLength={80} onChange={e => creative({city:e.target.value})} /></label>
            <label className="block"><input type="checkbox" checked={c.birthday} onChange={e => creative({birthday:e.target.checked})} /> Birthday month only</label>
          </div>
          <div className="mk-card grid gap-4 sm:grid-cols-2">
            <h2 className="text-lg font-semibold sm:col-span-2">Schedule · local time</h2>
            {(["starts","ends"] as const).map(k => <label key={k}>{k==="starts"?"Starts":"Ends"}<input required className={field} type="datetime-local" value={local(draft[k])} onChange={e => change({[k]:new Date(e.target.value).getTime()})} /></label>)}
            <label>Priority · highest first<input required className={field} type="number" min={0} max={100} value={draft.priority} onChange={e => change({priority:Number(e.target.value)})} /></label>
            <label>Daily views per employee · 0 for unlimited<input required disabled={c.format==="popup"} className={field} type="number" min={0} max={100} value={c.format==="popup"?1:c.cap} onChange={e => creative({cap:Number(e.target.value)})} /></label>
            <h2 className="text-lg font-semibold sm:col-span-2">Sponsorship</h2>
            {(["fee","paid"] as const).map(k => <label key={k}>{k==="fee"?"Agreed fee":"Received"} (₹)<input required className={field} type="number" step="0.01" min={0} value={draft[k]} onChange={e => change({[k]:Number(e.target.value)})} /></label>)}
            <label className="sm:col-span-2">Invoice reference<input className={field} maxLength={100} value={draft.invoice} onChange={e => change({invoice:e.target.value})} /></label>
          </div>
          <CampaignChannels ad={draft} change={change}/>
        </fieldset>
        <aside className="mk-card space-y-4 lg:sticky lg:top-6">
          <h2 className="flex items-center gap-2 font-semibold"><FiSmartphone /> Mobile preview</h2>
          <OfferCard item={{id:0,creative:c,ends:draft.ends}} open={() => setPreview(!preview)} />
          {preview && <p className="whitespace-pre-line break-words text-sm">{c.terms || "No additional terms"}</p>}
          <p className="text-sm">{draft.companies.length} companies · {c.placements.length} placements</p>
          <p className="text-sm">Publish directly to eligible employees during the selected dates.</p>
          {alert}
          <div className="flex flex-wrap gap-2">
            <button type="submit" value="save" disabled={busy} className={secondary}>{draft.status==="draft"?"Save draft":"Save changes"}</button>
            {draft.status!=="active" && <button type="submit" value="publish" disabled={busy} className={primary}>{draft.starts>Date.now()?"Schedule":"Publish"}</button>}
          </div>
        </aside>
      </form>
    </div>;
  }
  if (preview) {
    const live = data.ads.filter(a => !a.creative.market && phase(a)==="live" && a.creative.cardEnabled!==false &&
      phase({...a,starts:a.creative.cardStarts??a.starts,ends:a.creative.cardEnds??a.ends})==="live" && a.creative.placements.includes(placement))
      .sort((a,b) => b.priority-a.priority);
    return <div className="space-y-4">
      <div className="mk mk-card flex flex-wrap items-center gap-3">
        <button className={secondary} onClick={() => setPreview(false)}>Back to campaigns</button>
        <label>Placement<select className={field} value={placement} onChange={e => setPlacement(e.target.value)}>
          {Object.entries(placements).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <p className="text-sm">Preview of your live campaigns across companies. Claims and views are simulated.</p>
      </div>
      <div className="mx-auto max-w-[410px] overflow-hidden rounded-[32px] border-8 border-slate-900">
        {linkedPreview.isError && <p role="alert">Linked content preview unavailable.</p>}
        <Store key={placement} token="" preview={live} linked={linkedPreview.data} />
      </div>
    </div>;
  }
  const ads = data.ads.filter(a => !a.creative.market && (!filter || phase(a)===filter) &&
    [a.creative.title,a.creative.brand,a.creative.category,a.creative.festival,formats[a.creative.format]].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const sum = (k:"fee"|"paid"|"views"|"clicks"|"claims"|"redemptions") => ads.reduce((n,a) => n+a[k],0);
  return <div className="mk space-y-5">
    <header className="mk-hero"><div><h1>Mobile ads & offers</h1><p>Manage employee benefits, brand promotions and coupon redemptions.</p></div>
      <div className="flex flex-wrap gap-2">
        <button className={secondary} onClick={() => setPreview(true)}>Preview mobile app</button>
        <button className="mk-hero-action" onClick={() => edit(newAd())}><FiPlus /> Create campaign</button>
      </div></header>
    {alert}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[["Impressions",sum("views")],["Clicks",sum("clicks")],["Coupons claimed",sum("claims")],["Redeemed",sum("redemptions")],
        ["Booked",money(sum("fee"))],["Received",money(sum("paid"))],["Outstanding",money(sum("fee")-sum("paid"))],
        ["Click rate",sum("views")?(sum("clicks")*100/sum("views")).toFixed(1)+"%":"—"]].map(([label,value]) =>
        <div className="mk-stat mk-stat-money min-w-0" key={label}><span className="min-w-0 break-words">{label}<strong>{value}</strong></span></div>)}
    </div>
    <form className="mk-card flex flex-wrap items-end gap-3" onSubmit={redeem}>
      <label className="grow text-sm font-semibold">Redeem an employee coupon<input className={field} required pattern="[a-fA-F0-9]{16}" placeholder="16-character code" value={code} onChange={e => setCode(e.target.value.trim())} /></label>
      <button className={primary} disabled={busy}>Redeem once</button>
    </form>
    <section className="mk-card space-y-4">
      <div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto font-semibold">My campaigns ({ads.length})</h2>
        <label><input type="search" className={field} placeholder="Search brand or campaign" value={search} onChange={e => setSearch(e.target.value)} /></label>
        <label><select aria-label="Campaign status" className={field} value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All statuses</option>{["draft","live","scheduled","paused","expired","archived"].map(k=><option key={k}>{k}</option>)}</select></label>
      </div>
      {!ads.length && <p className="py-8 text-center text-sm">No matching mobile campaigns.</p>}
      {ads.map(ad => <article key={ad.id} className="flex flex-wrap items-center gap-4 border-t border-slate-200 pt-4 text-sm">
        <div className="min-w-0 grow"><span className="mk-status" data-state={phase(ad)}>{phase(ad)}</span>
          <h3 className="mt-2 break-words text-base font-semibold">{ad.creative.title}</h3>
          <p>{ad.creative.campaignType==="EXTERNAL_ADVERTISER"?"External advertiser":"In-house"} {ad.creative.festival} · {ad.channels?.length??0} linked channels</p>
          <p>{ad.creative.brand} · {formats[ad.creative.format]} · {day(ad.starts)} – {day(ad.ends)}</p>
          <p>{ad.views} views · {ad.viewers} viewers · {ad.clicks} clicks · {ad.claims} claimed · {ad.redemptions} redeemed</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={secondary} onClick={()=>setResults(results===ad.id?undefined:ad.id)}>Results & history</button>
          <button className={secondary} disabled={busy} onClick={() => edit(ad)}>Edit</button>
          {ad.status!=="archived" && <button className={secondary} disabled={busy} onClick={() => save({...ad,status:"archived"})}>Archive</button>}
          {ad.ends>Date.now() && <button className={primary} disabled={busy} onClick={() => save({...ad,status:ad.status==="active"?"paused":"active"})}>
            {ad.status==="active"?"Pause":ad.starts>Date.now()?"Schedule":"Publish"}</button>}
        </div>
        {results===ad.id && <CampaignResults id={ad.id}/>}
      </article>)}
    </section>
  </div>;
}
