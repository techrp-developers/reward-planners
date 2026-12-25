import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { STATUS_STYLES } from "./partnerApi";
import "./portal.css";

const delay = (i?: number): CSSProperties | undefined => (i == null ? undefined : { animationDelay: `${i * 70}ms` });

export function PageTitle({ eyebrow, title, subtitle, children }: { eyebrow?: string; title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 mb-6 md:flex-row md:items-end md:justify-between sp-enter">
      <div>
        {eyebrow && <p className="text-xs font-bold tracking-widest text-[#852BAF] uppercase">{eyebrow}</p>}
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-gray-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-gray-500">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Card({ title, subtitle, action, children, className = "", index, hover = false }: { title?: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string; index?: number; hover?: boolean }) {
  return (
    <section style={delay(index)} className={`sp-card sp-enter ${hover ? "sp-card-hover" : ""} p-5 bg-white border border-purple-100/80 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04),0_4px_20px_-8px_rgba(133,43,175,0.10)] ${className}`}>
      {(title || action) && (
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            {title && <h2 className="text-[15px] font-bold text-gray-900">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-gray-500">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Counts up to a number once on mount (skipped when the user prefers reduced motion). */
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString("en-IN"), duration = 900 }: { value: number; format?: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(0);
  const frame = useRef(0);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    const step = (now: number) => {
      const p = reduce ? 1 : Math.min(1, (now - start) / duration);
      setShown(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [value, duration]);
  return <>{format(shown)}</>;
}

const TONES = {
  purple: { chip: "bg-purple-50 text-[#852BAF]", bar: "from-[#852BAF] to-[#C64EFE]" },
  green: { chip: "bg-emerald-50 text-emerald-600", bar: "from-emerald-500 to-emerald-300" },
  amber: { chip: "bg-amber-50 text-amber-600", bar: "from-amber-500 to-amber-300" },
  blue: { chip: "bg-blue-50 text-blue-600", bar: "from-blue-600 to-blue-400" },
  red: { chip: "bg-red-50 text-red-600", bar: "from-red-500 to-red-300" },
};

export function Metric({ label, value, hint, tone = "purple", icon, index }: { label: string; value: ReactNode; hint?: string; tone?: keyof typeof TONES; icon?: ReactNode; index?: number }) {
  const t = TONES[tone];
  return (
    <div style={delay(index)} className="relative p-5 overflow-hidden bg-white border sp-card sp-card-hover sp-enter border-purple-100/80 rounded-2xl">
      <span className={`absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r ${t.bar}`} />
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold tracking-wide text-gray-500 uppercase">{label}</p>
        {icon && <span className={`flex items-center justify-center w-9 h-9 text-lg rounded-xl ${t.chip}`}>{icon}</span>}
      </div>
      <p className="mt-3 text-[26px] font-extrabold leading-none tracking-tight text-gray-900 tabular-nums">{value}</p>
      {hint && <p className="mt-2 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-semibold border rounded-full ${STATUS_STYLES[status] || "bg-gray-50 text-gray-600 border-gray-200"}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70" />
      {label || status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}
    </span>
  );
}

export function PaymentPill({ state }: { state: string }) {
  const map: Record<string, [string, string]> = {
    PAID: ["Paid", "bg-emerald-50 text-emerald-700 border-emerald-200"],
    PAYMENT_PENDING: ["Awaiting payment", "bg-orange-50 text-orange-700 border-orange-200"],
    NOT_BILLED: ["Not billed", "bg-gray-50 text-gray-500 border-gray-200"],
  };
  const [label, cls] = map[state] || [state, "bg-gray-50 text-gray-500 border-gray-200"];
  return <span className={`inline-flex px-2.5 py-0.5 text-xs font-semibold border rounded-full ${cls}`}>{label}</span>;
}

/** Skeleton page shown while data loads. */
export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label={label}>
      <div className="h-28 sp-skeleton" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-28 sp-skeleton" />)}
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="h-72 xl:col-span-2 sp-skeleton" />
        <div className="h-72 sp-skeleton" />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="p-5 text-sm text-red-700 border border-red-200 sp-enter bg-red-50 rounded-2xl">
      {message}
      {retry && <button onClick={retry} className="ml-3 font-semibold underline cursor-pointer">Try again</button>}
    </div>
  );
}

export function Empty({ title, text }: { title: string; text?: string }) {
  return (
    <div className="py-12 text-center">
      <div className="flex items-center justify-center mx-auto mb-3 text-xl w-12 h-12 rounded-2xl bg-purple-50 text-[#852BAF]">✦</div>
      <p className="font-semibold text-gray-700">{title}</p>
      {text && <p className="mt-1 text-sm text-gray-500">{text}</p>}
    </div>
  );
}
