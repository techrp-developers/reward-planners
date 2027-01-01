import { Link, useSearchParams } from "react-router-dom";
import { FiPackage, FiTool } from "react-icons/fi";
import FestivalCollections from "../products/content_manager/component/FestivalCollections";

export default function MarketingFestivals({promotion=false}:{promotion?:boolean}) {
  const [params] = useSearchParams();
  const module = params.get("module") === "service" ? "service" : "product";
  return (
    <div className="space-y-5">
      <nav className="mk flex flex-wrap items-center gap-2" aria-label="Collection placement">
        {(["product", "service"] as const).map((key) => (
          <Link key={key} to={"?module=" + key} aria-current={module === key ? "page" : undefined}
            className={"flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold " +
              (module === key ? "bg-purple-800 text-white" : "border border-slate-200 bg-white text-slate-700")}>
            {key === "product" ? <><FiPackage /> Shopping</> : <><FiTool /> Services</>}
          </Link>
        ))}
      </nav>
      <FestivalCollections key={String(promotion)+module} module={module} pageType={promotion?"promotion":"festival"} />
      <p className="text-sm text-slate-600">
        Enable home display and publish to show the collection on the {module === "product" ? "Shopping" : "Services"} home screen during its scheduled dates.
        These pages are shared across companies.
      </p>
    </div>
  );
}
