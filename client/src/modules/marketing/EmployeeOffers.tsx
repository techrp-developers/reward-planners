import { useEffect, useRef, useState } from "react";
import { FiArrowUpRight, FiBookmark, FiCheck, FiChevronLeft, FiGift, FiSearch, FiX } from "react-icons/fi";
import { formats, sponsored, type Item, type Linked } from "./mobileAd";
import "./mobileOffers.css";
import {EmployeeMarket} from "./MarketPage";
import {metric} from "./marketApi";

type Feed = { ads: Item[]; wallet: Item[]; channels?:Linked[] };
type Action = (item: Item, action: string) => void;
const date = (value: number) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function OfferCard({ item, open, act, expired }: { item: Item; open?: (item: Item) => void; act?: Action; expired?: boolean }) {
  const card = useRef<HTMLElement>(null);
  const c = item.creative;
  const seen = useRef(false);
  useEffect(() => {
    if (!act || !card.current || seen.current || item.code) return;
    const view = () => { if (!seen.current) { seen.current = true; act(item,"view"); } };
    if (!window.IntersectionObserver) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.intersectionRatio >= 0.5)) view();
    }, { threshold: 0.5 });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [act,item]);
  return <article ref={card} className={"rp-card rp-" + c.format}>
    <button type="button" className="rp-face" disabled={!open} onClick={() => open?.(item)}>
      {c.src && (c.media.endsWith(".mp4") ? <video muted playsInline preload="metadata" src={c.src} /> : <img src={c.src} alt="" />)}
      <span className="rp-copy">
        <small>{sponsored(c) ? "Sponsored · " : ""}{c.brand || "Your brand"}</small>
        <strong>{c.title || "Your offer headline"}</strong>
        {c.description && <span>{c.description}</span>}
        <b>{item.code ? (item.redeemed ? "Redeemed" : expired ? "Expired" : "Show coupon") :
          item.claimed ? "Claimed" : c.coupon ? (item.soldOut ? "Sold out" : "Claim offer") : c.button || "View details"} ↗</b>
      </span>
    </button>
    {act && !item.code && <button type="button" className="rp-save" aria-pressed={!!item.saved}
      aria-label={item.saved ? "Remove bookmark" : "Save offer"} onClick={() => act(item,item.saved ? "unsave" : "save")}>
      <FiBookmark fill={item.saved ? "currentColor" : "none"} /></button>}
  </article>;
}

async function request(token: string, path = "", channel?:Linked) {
  const response = await fetch("/api/crm/v1/employee-offers" + path, {
    headers: { Authorization: "Bearer " + token,...(channel?{"Content-Type":"application/json"}:{}) }, method: path ? "POST" : "GET", credentials: "omit",
    body:channel?JSON.stringify({kind:channel.kind,source_id:channel.source_id,placement:channel.placement}):undefined,
    keepalive:!!channel,
  });
  const json = await response.json();
  if (!response.ok) throw new Error(json.message || "Unable to load offers.");
  return json;
}

// A trusted host sets the access token after the WebView finishes loading.
// Keep credentials out of navigation history, browser storage and CRM sessions.
export default function EmployeeOffers() {
  const [token, setToken] = useState("");
  useEffect(() => {
    const receive = (event: Event) => {
      const value = (event as CustomEvent).detail;
      setToken(typeof value === "string" ? value : "");
    };
    window.addEventListener("rp:employee-session", receive);
    window.dispatchEvent(new Event("rp:offers-ready"));
    return () => window.removeEventListener("rp:employee-session", receive);
  }, []);
  const params=new URLSearchParams(window.location.search);
  const id=Number(params.get("market"));
  if(token&&Number.isSafeInteger(id)&&id>0)return <EmployeeMarket key={token} token={token} id={id} placement={params.get("placement")||"offers"}/>;
  return token ? <Store key={token} token={token} /> :
    <main className="rp-store"><h1>Offers & deals</h1><p>Open Offers from the Reward Planners app to see your employee benefits.</p></main>;
}

function LinkedContent({row,token}:{row:Linked;token:string}) {
  const element=useRef<HTMLDivElement>(null);
  const {kind,source_id,ad_id}=row;
  useEffect(()=>{
    if(!token || !element.current || !window.IntersectionObserver) return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.intersectionRatio>=0.5)){
        observer.disconnect();
        void request(token,"/"+ad_id+"/view",row).catch(()=>{});
      }
    },{threshold:0.5});
    observer.observe(element.current);
    return ()=>observer.disconnect();
  },[token,row,ad_id]);
  const href=row.destination?.deep_link || row.url;
  return <div ref={element} data-source={source_id}>
    {kind==="navbar" ? <header style={{background:row.color && /^#[a-f\d]{6}$/i.test(row.color)?row.color:"#391455",position:"relative",isolation:"isolate"}}>
      {row.src && <img src={row.src} className="absolute inset-0 -z-10 h-full w-full rounded-[inherit] object-cover" alt=""/>}
      <strong className="inline-block rounded-lg bg-black/70 p-2 text-white">Reward Planners</strong>
    </header> :
    <article className="mx-5 mb-4 overflow-hidden rounded-2xl bg-white shadow-sm">
      {row.src && <img className="max-h-48 w-full object-contain" src={row.src} alt=""/>}
      <div className="p-4"><small>{row.sponsored?"Sponsored · ":""}{row.brand} {row.festival}</small>
        <h2>{row.title || kind}</h2>
        {href && (token?<a className="rp-primary" href={href} rel="noopener noreferrer" target="_blank"
          onClick={()=>void request(token,"/"+ad_id+"/click",row).catch(()=>{})}>Explore <FiArrowUpRight/></a>:<span>Preview · {href}</span>)}
      </div>
    </article>}
  </div>;
}

export function Store({ token, preview, linked }: { token: string; preview?: Item[];linked?:Linked[] }) {
  const [feed,setFeed] = useState<Feed | undefined>(preview ? { ads:preview, wallet:[] } : undefined);
  const [error,setError] = useState("");
  const [tab,setTab] = useState("Discover");
  const [query,setQuery] = useState("");
  const [brand,setBrand] = useState("");
  const [selected,setSelected] = useState<Item>();
  const [market,setMarket]=useState<number>();
  const [busy,setBusy] = useState(false);
  const [reload,setReload] = useState(0);
  const [copied,setCopied] = useState(false);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const dialog = useRef<HTMLDialogElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (preview) {
      if (!shown.current) setSelected(preview.find(item => item.creative.format === "popup"));
      shown.current = true;
      return;
    }
    let active = true;
    request(token).then((data: Feed) => {
      if (!active) return;
      setFeed(data);
      const popup = data.ads.find(a => a.creative.format === "popup");
      if (popup && !shown.current) {
        shown.current = true;
        setSelected(popup);
      }
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [token,reload,preview]);
  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
    else if (!selected && dialog.current?.open) dialog.current.close();
    setCopied(false);
  }, [selected]);
  useEffect(()=>{
    if (!selected || selected.creative.format!=="popup" || preview || !dialog.current?.open) return;
    const track=()=>{
      if (document.visibilityState==="hidden" || !dialog.current?.open) return;
      document.removeEventListener("visibilitychange",track);
      void request(token,"/"+selected.id+"/view").catch(()=>{});
    };
    document.addEventListener("visibilitychange",track);
    track();
    return ()=>document.removeEventListener("visibilitychange",track);
  },[selected,preview,token]);
  async function act(item: Item, action: string) {
    const isMetric = action === "view" || action === "click";
    if(isMetric && item.creative.marketId && !preview)metric(token,item.id,"offers",action,"market_offers");
    if (!isMetric) { setError(""); setBusy(true); }
    try {
      const data = preview ? {code:"PREVIEW ONLY"} : await request(token,"/" + item.id + "/" + action);
      if (action === "claim") {
        const coupon = { ...item, code: data.code, claimed: Date.now() };
        setSelected(coupon);
        if (preview) setFeed(prev => prev && ({ ...prev, wallet:[coupon,...prev.wallet] }));
        setTab("My coupons"); setQuery(""); setBrand(""); setReload(n => n + 1);
      } else if (!isMetric) {
        setFeed(prev => prev && ({ ...prev, ads: prev.ads.map(a => a.id === item.id ? { ...a, saved: action === "save" } : a) }));
      }
    } catch (err) {
      if (!isMetric) setError(err instanceof Error ? err.message : "Try again.");
    } finally { if (!isMetric) setBusy(false); }
  }
  function open(item: Item) {
    setError("");
    if (!item.code) void act(item,"click");
    if(!preview && !item.creative.coupon && !item.creative.terms && /^rp:\/\/(product|service)-collection\/[1-9]\d*$/.test(item.creative.url)){
      window.location.assign(item.creative.url);
      return;
    }
    if(item.creative.marketId&&!preview){setMarket(item.id);window.scrollTo(0,0);return}
    setSelected(feed?.wallet.find(a => a.id === item.id) || item);
  }
  if(market)return <EmployeeMarket id={market} token={token} placement="offers" back={()=>setMarket(undefined)}/>;
  const wallet = tab === "My coupons";
  const items = (wallet ? feed?.wallet : feed?.ads)?.filter(({creative: c, saved}) =>
    (wallet || c.format !== "popup") && (tab !== "Saved" || saved) && (!brand || brand === c.brand) &&
    [c.title,c.brand,c.category,c.description].join(" ").toLowerCase().includes(query.trim().toLowerCase())) || [];
  const groups = new Map<string,Item[]>();
  for (const item of items) {
    const c = item.creative;
    if (!wallet && item.ends <= now) continue;
    const label = wallet ? (item.redeemed ? "Redeemed" : item.ends <= now ? "Expired" : "Ready to use")
      : ({ offer: "Employee exclusives", brand: "Featured brands", story: "Stories", banner: "Highlights",
        challenge: "Reward challenges", deal: "Deals of the day", video: "Watch", product: "Products", service: "Services",
        referral: "Refer a friend", popup: "Highlights" })[c.format];
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label)!.push(item);
  }
  const c = selected?.creative;
  const visible=(linked??feed?.channels??[]).filter(row=>row.ends>now);
  const navbar=visible.find(row=>row.kind==="navbar");
  const linkedCards=visible.filter(row=>row.kind!=="navbar" && (preview || row.kind!=="splash") && tab==="Discover" &&
    (!brand || brand===row.brand) && [row.title,row.brand,row.festival].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <main className="rp-store">
    {navbar && <LinkedContent row={navbar} token={token}/>}
    <header><small>REWARD PLANNERS</small><h1>Offers & deals</h1>
      <label><FiSearch /><input aria-label="Search offers" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search brands, offers and categories" /></label>
    </header>
    <nav>{["Discover","Saved","My coupons"].map(t => <button key={t} aria-pressed={tab === t} onClick={() => {
      setTab(t); setBrand(""); setQuery(""); setError("");
    }}>{t}</button>)}</nav>
    {brand && <button className="rp-back" onClick={() => setBrand("")}><FiChevronLeft />All brands · {brand}</button>}
    {error && !selected && <p role="alert">{error} <button onClick={() => { setError(""); setReload(n => n + 1); }}>Retry</button></p>}
    {!feed && !error && <p role="status">Loading your benefits…</p>}
    {linkedCards.map(row=><LinkedContent key={row.ad_id+"-"+row.kind} row={row} token={token}/>)}
    {feed && !groups.size && !linkedCards.length && <div className="rp-empty"><FiGift />{query ? "No matching offers." : wallet ? "Claim an offer to keep its coupon here." :
      tab === "Saved" ? "Tap the bookmark on an offer to save it." : "No offers available right now."}</div>}
    {[...groups].map(([title,rows]) => <section key={title}><h2>{title}</h2>
      <div className={rows.length > 1 ? "rp-strip" : ""}>{rows.map(item =>
        <OfferCard key={item.id} item={item} open={open} act={act} expired={item.ends <= now} />)}</div></section>)}
    <dialog ref={dialog} onClose={() => setSelected(undefined)}>
      {selected && c && <>
        <button className="rp-save" aria-label="Close" onClick={() => { setSelected(undefined); setError(""); }}><FiX /></button>
        {c.src && (c.media.endsWith(".mp4") ? <video controls playsInline src={c.src} /> : <img src={c.src} alt="" />)}
        <div className="rp-details">
          <small>{sponsored(c) && "Sponsored · "}{formats[c.format]}</small>
          <button className="rp-brand-link" onClick={() => { setBrand(c.brand); setTab("Discover"); setQuery(""); setSelected(undefined); }}>More from {c.brand} →</button>
          <h2>{c.title}</h2><p>{c.description}</p><p>Valid until {date(selected.ends)}</p>
          {c.terms && <p>{c.terms}</p>}
          {selected.redeemed ? <b>Redeemed on {date(selected.redeemed)}</b> : selected.ends <= now ? <b>Expired</b> :
            <>
              {selected.code ? <button className="rp-code" onClick={async () => {
                try { await navigator.clipboard.writeText(selected.code!); setCopied(true); }
                catch { setError("Select and copy the code manually."); }
              }}>{selected.code} {copied ? <FiCheck /> : "Copy"}</button> :
                c.coupon && <button className="rp-primary" disabled={busy || selected.soldOut} onClick={() => void act(selected,"claim")}>
                  {selected.soldOut ? "Sold out" : "Claim offer"}</button>}
              {c.url && <a className="rp-primary" href={c.url} target="_blank" rel="noopener noreferrer">{c.button || "Explore"} <FiArrowUpRight /></a>}
            </>}
          {error && <p role="alert">{error}</p>}
        </div>
      </>}
    </dialog>
  </main>;
}
