import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../common/api/api";
import { useAuth } from "../../common/auth/useAuth";
import { routes } from "../../routes";
import { placements, type Ad, type Channel } from "./mobileAd";

const root = "/auth/marketing/mobile-ads";
const m = routes.manager;
const options:Record<string,[string,string,string]> = {
  banner:["Home banner",m.content.mobileDashboard,"home"],
  navbar:["Navbar background",m.content.mobileDashboard,"home"],
  poster:["Festival poster",m.posters.create,"offers"],
  offer:["CMS offer",m.content.product,"offers"],
  splash:["Splash placement",m.content.splashscreens,"home"],
  product:["Product","","shopping"],
  service:["Service","","services"],
  featured:["Featured collection",m.featuredProducts.create,"shopping"],
  flash:["Flash sale",m.flashSales.create,"shopping"],
  push:["Push notification","/marketing/notifications?tab=compose","push"],
  email:["Email promotion","/marketing/email?campaignDraft=1","email"],
};
const field="mt-1 block w-full min-w-0 rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900";
const link="font-semibold text-purple-800 hover:underline";
const local = (value:number) => value ? new Date(value-new Date(value).getTimezoneOffset()*60000).toISOString().slice(0,16) : "";
type Source = {id:number;label:string;live:number;module?:string;status?:string;asset?:string;color_value?:string;page_key?:string};
export function HeaderPreview({color,src}:{color?:string;src?:string}) {
  return <div className="relative isolate overflow-hidden rounded-xl bg-purple-950" style={{backgroundColor:color && /^#[a-f\d]{6}$/i.test(color)?color:undefined}}>
    {src && <img className="absolute inset-0 -z-10 h-full w-full object-cover" alt="" src={src} />}
    <div className="bg-black/65 px-4 py-5 font-semibold text-white">Reward Planners</div>
  </div>;
}
function ChannelEditor({channel:c,onChange,remove}:{channel:Channel;onChange:(value:Partial<Channel>)=>void;remove:()=>void}) {
  const {user}=useAuth();
  const [search,setSearch]=useState("");
  const [label,path]=options[c.kind];
  const comm=["push","email"].includes(c.kind);
  const locked=comm && !!c.ad_id;
  const {data=[],isError,refetch}=useQuery({
    queryKey:["ad-sources",user?.user_id,c.kind,search,c.source_id],
    queryFn:async()=> (await api.get<Source[]>(root+"/sources/"+c.kind,{params:{search:search || c.source_id || ""}})).data,
  });
  const selected=data.find(row=>row.id===c.source_id);
  return <div className="grid gap-3 rounded-xl border border-purple-100 p-4 sm:grid-cols-2">
    <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
      <label className="font-semibold"><input type="checkbox" checked={c.enabled} onChange={e=>onChange({enabled:e.target.checked})}/> {label}</label>
      {!locked && <button type="button" className={link} onClick={remove}>Remove</button>}
    </div>
    {path && <div className="flex flex-wrap justify-between gap-2 sm:col-span-2">
      <Link className={link} target="_blank" rel="noopener" to={path}>Open {label.toLowerCase()} editor ↗</Link>
      <button type="button" className={link} onClick={()=>void refetch()}>Refresh sources</button>
    </div>}
    {!locked && <label>Find by title or ID<input type="search" className={field} value={search} onChange={e=>setSearch(e.target.value)} /></label>}
    <label>Linked source<select className={field} disabled={locked} value={c.source_id || ""} required onChange={e=>{onChange({source_id:Number(e.target.value)});setSearch("");}}>
      <option value="">Select {label.toLowerCase()}</option>
      {!!c.source_id && !selected && <option value={c.source_id}>#{c.source_id}</option>}
      {data.map(row=><option key={row.id} value={row.id}>#{row.id} {row.label || row.page_key || label} {row.module} · {row.status || (row.live?"live":"inactive")}</option>)}
    </select></label>
    {isError && <p role="alert">Source list unavailable. Try again.</p>}
    {comm ? <p className="sm:col-span-2">{c.kind==="email"?"Publishing this enabled channel queues a linked email draft for the channel start.":"Save a push draft, link it here, then send or schedule from Notifications."} These dates restrict delivery. Disable the channel to stop delivery.</p>
      : <label>Placement<select className={field} value={c.placement} onChange={e=>onChange({placement:e.target.value})}>
        {Object.entries(placements).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
    {(["starts","ends"] as const).map(key=><label key={key}>{label} {key}<input className={field} type="datetime-local" required value={local(c[key])}
      onChange={e=>onChange({[key]:new Date(e.target.value).getTime()})}/></label>)}
    {selected && c.kind==="navbar" ? <HeaderPreview color={selected.color_value} src={selected.asset}/> :
      selected?.asset && <img src={selected.asset} alt={label+" preview"} className="max-h-36 rounded-lg object-contain"/>}
  </div>;
}

export function CampaignChannels({ad,change}:{ad:Ad;change:(patch:Partial<Ad>)=>void}) {
  const rows=ad.channels || [];
  const c=ad.creative;
  return <div className="mk-card space-y-4">
    <h2 className="text-lg font-semibold">Campaign channels</h2>
    <p>Linked content must also be live in its original module. Changes here only control the targeted copy. Shared storefront content stays public on its original schedule.</p>
    <label className="block"><input type="checkbox" checked={c.cardEnabled!==false} onChange={e=>change({creative:{...c,cardEnabled:e.target.checked}})}/> Show the main creative and coupon</label>
    <div className="grid gap-3 sm:grid-cols-2">
      {(["cardStarts","cardEnds"] as const).map(k=><label key={k}>{k==="cardStarts"?"Card starts":"Card ends"}
        <input className={field} required type="datetime-local" value={local(c[k]??(k==="cardStarts"?ad.starts:ad.ends))}
          onChange={e=>change({creative:{...c,[k]:new Date(e.target.value).getTime()}})}/></label>)}
    </div>
    {rows.map(row=><ChannelEditor key={row.kind} channel={row}
      remove={()=>change({channels:rows.filter(r=>r!==row)})}
      onChange={patch=>change({channels:rows.map(r=>r===row?{...row,...patch}:r)})}/>)}
    <label className="block">Add a channel<select className={field} value="" onChange={e=>{
      const kind=e.target.value;
      if(kind) change({channels:[...rows,{kind,placement:options[kind][2],source_id:0,starts:ad.starts,ends:ad.ends,enabled:true}]});
    }}><option value="">Select channel</option>{Object.entries(options).filter(([kind])=>!rows.some(r=>r.kind===kind))
      .map(([kind,[name]])=><option key={kind} value={kind}>{name}</option>)}</select></label>
  </div>;
}

type Results = {
  conversions:number;push:{accepted:number;opened:number;failed:number};email:{sent:number;failed:number};
  channels:{kind:string;source_id:number;views:number;clicks:number}[];
  bookings:{campaign_id:number;sponsor:string;fee_inr:string;paid_inr:string;invoice_ref:string}[];
};
type Entry={actor:number;created_at:string;action:string;revision:number};
export function CampaignResults({id}:{id:number}) {
  const {user}=useAuth();
  const {data,isError}=useQuery({
    queryKey:["ad-results",user?.user_id,id],staleTime:0,
    queryFn:async()=>Promise.all([api.get<Results>(root+"/"+id+"/results"),api.get<Entry[]>(root+"/"+id+"/history")]),
  });
  if(!data) return <p>{isError?"Unable to load results.":"Loading results…"}</p>;
  const [{data:r},{data:log}]=data;
  return <div className="w-full space-y-2 rounded-xl bg-slate-50 p-4 text-slate-900">
    <h3 className="font-semibold">Linked channels</h3>
    {r.channels.map(row=><p key={row.kind+row.source_id}>{options[row.kind]?.[0]} #{row.source_id} · {row.views} impressions · {row.clicks} clicks</p>)}
    <p>{r.conversions} paid orders · last product click within 7 days</p>
    <p>Push · {r.push.accepted} accepted by provider · {r.push.opened} opened · {r.push.failed} failed</p>
    <p>Email · {r.email.sent} sent · {r.email.failed} failed</p>
    {!!r.bookings.length && <h3 className="font-semibold">Existing storefront bookings · excluded from mobile totals</h3>}
    {r.bookings.map(b=><p key={b.campaign_id}>{b.sponsor} · {b.invoice_ref} · ₹{b.paid_inr} received of ₹{b.fee_inr}</p>)}
    <h3 className="font-semibold">Change history</h3>
    {log.map(e=><p key={e.action+e.revision}>{e.created_at} · Manager #{e.actor} · {e.action} · revision {e.revision}</p>)}
  </div>;
}
