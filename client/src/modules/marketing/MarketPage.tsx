import { root, metric } from "./marketApi";
import { useState, useEffect } from "react";
import { FiCalendar, FiMapPin, FiArrowUpRight } from "react-icons/fi";
import "./market.css";

export type MarketEvent = {
  id: number;
  company: number;
  name: string;
  day: string;
  venue: string;
  opening: string;
  closing: string;
};
export type Goods = {
  kind: string;
  name: string;
  id: number;
  image?: string;
  src?: string;
  price?: string;
  stall?: string;
  text?: string;
  brand?: string;
  schedule?: number;
  sku?: string;
};
export type Section = {
  kind: string;
  title: string;
  text: string;
  image: string;
  src?: string;
  company: number;
  hidden?: boolean;
  items: Goods[];
  url?: string;
};
export type Market = {
  theme: string;
  hero: string;
  events: number[];
  banners: Record<string, string>;
  sections: Section[];
};
export type Page = {
  title: string;
  subtitle: string;
  terms: string;
  theme: string;
  hero: string;
  events: MarketEvent[];
  sections: Section[];
};

function Countdown({ event }: { event: MarketEvent }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.ceil((Date.parse(event.day + "T" + (event.opening || "00:00") + ":00+05:30") - now) / 1000);
  return (
    <strong>
      {seconds <= 0
        ? "Open now"
        : Math.floor(seconds / 86400) +
          "d " +
          (Math.floor(seconds / 3600) % 24) +
          "h " +
          (Math.floor(seconds / 60) % 60) +
          "m " +
          (seconds % 60) +
          "s"}
    </strong>
  );
}
export function MarketPage({ page, track }: { page: Page; track?: (item: Goods) => void }) {
  const [selected, select] = useState<Goods>();
  const products = page.sections.filter((s) => ["products", "carousel"].includes(s.kind)).flatMap((s) => s.items);
  function choose(item: Goods) {
    track?.(item);
    select(item);
  }
  function tile(item: Goods, index: number, brand = false) {
    const body = (
      <>
        {item.src ? (
          <img alt="" loading="lazy" src={item.src} />
        ) : (
          <span className="fm-letter">{item.name.slice(0, 1)}</span>
        )}
        <b>{item.name}</b>
        {item.sku && <small>{item.sku}</small>}
        {item.price != null && item.price !== "" && <span>₹{item.price}</span>}
        {item.stall && <small>Stall {item.stall}</small>}
      </>
    );
    return item.kind === "product" && track ? (
      <a key={index} href={"rp://product/" + item.id} onClick={() => track(item)}>
        {body}
      </a>
    ) : (
      <button key={index} className={brand ? "fm-brand" : ""} onClick={() => choose(item)}>
        {body}
      </button>
    );
  }
  return (
    <article className="fm-page">
      <div className="fm-cover" style={{ background: page.theme }}>
        {page.hero && <img src={page.hero} alt="" />}
        <div>
          <small>FLEA MARKET</small>
          <h1>{page.title}</h1>
          <p>{page.subtitle}</p>
        </div>
      </div>
      {page.events.map((e) => (
        <div key={e.id} className="fm-when">
          <strong>{e.name}</strong>
          <p>
            <FiCalendar />
            {new Date(e.day + "T12:00").toLocaleDateString("en-IN", { dateStyle: "full" })} {e.opening}{" "}
            {e.closing && " – " + e.closing}
          </p>
          <p>
            <FiMapPin />
            {e.venue}
          </p>
        </div>
      ))}
      {page.sections.map((s, i) => {
        if (["brands", "products", "carousel", "gallery"].includes(s.kind) && !s.items.length) return null;
        return (
          <section key={i}>
            {s.kind !== "button" && <h2>{s.title}</h2>}
            {s.src && <img src={s.src} alt={s.title} />}
            <p>{s.text}</p>
            {s.kind === "countdown" && <Countdown event={page.events[0]} />}
            {s.url && (
              <a className="fm-cta" href={track ? s.url : undefined}>
                {s.title || "Explore"} <FiArrowUpRight />
              </a>
            )}
            {!!s.items.length && (
              <div className={s.kind === "products" ? "fm-grid" : "fm-rail"}>
                {s.items.map((item, n) => tile(item, n, s.kind === "brands"))}
              </div>
            )}
          </section>
        );
      })}
      {page.terms && (
        <section>
          <h2>Terms & conditions</h2>
          <p>{page.terms}</p>
        </section>
      )}
      {selected && (
        <div className="fm-overlay" onClick={() => select(undefined)}>
          <div role="dialog" aria-label={selected.name} onClick={(e) => e.stopPropagation()}>
            <button className="float-right" onClick={() => select(undefined)}>
              Close ×
            </button>
            <h2>{selected.name}</h2>
            {selected.src && <img src={selected.src} alt="" />}
            <p>{selected.brand}</p>
            <p>{selected.text}</p>
            {selected.price && <strong>₹{selected.price}</strong>}
            {selected.stall && <p>Visit stall {selected.stall}</p>}
            <div className="fm-grid">
              {products.filter((p) => p.brand === selected.name && p !== selected).map((p, i) => tile(p, i))}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
export function EmployeeMarket({
  token,
  id,
  placement,
  back,
}: {
  token: string;
  id: number;
  placement: string;
  back?: () => void;
}) {
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true,
      tracked = false;
    async function load() {
      try {
        const response = await fetch(root + id + "/market", {
          headers: { Authorization: "Bearer " + token },
          credentials: "omit",
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (active) {
          setPage(data);
          setError(false);
          if (!tracked) {
            metric(token, id, placement, "view", "market_page");
            tracked = true;
          }
        }
      } catch {
        if (active) {
          setError(true);
          setPage(undefined);
        }
      }
    }
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token, id, placement, retry]);
  return (
    <main className="mx-auto max-w-xl">
      {back && (
        <button className="p-4" onClick={back}>
          ← Offers
        </button>
      )}
      {page ? (
        <MarketPage
          page={page}
          track={(item) => metric(token, id, placement, "click", "market_" + item.kind, item.id)}
        />
      ) : error ? (
        <p className="p-5" role="alert">
          Market unavailable. <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </p>
      ) : (
        <p className="p-5">Loading event…</p>
      )}
    </main>
  );
}
