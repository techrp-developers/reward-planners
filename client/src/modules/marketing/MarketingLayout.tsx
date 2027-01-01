import { useState, type CSSProperties } from "react";
import { Navigate, NavLink, Outlet, matchPath, useLocation } from "react-router-dom";
import { FiBarChart2, FiBell, FiCalendar, FiChevronDown, FiCreditCard, FiGift, FiGrid, FiHome, FiImage, FiLayers, FiLogOut, FiMail, FiMonitor, FiPackage, FiSmartphone, FiStar, FiTool, FiTruck, FiZap } from "react-icons/fi";
import BrandLogo from "../../common/components/BrandLogo";
import { useAuth } from "../../common/auth/useAuth";
import PremiumPortalShell from "../../common/layouts/PremiumPortalShell";
import "../../common/layouts/plainPortal.css";
import "./marketing.css";
import { routes } from "../../routes";

const manager = routes.manager;
const groups = [
  ["Workspace", [
    ["Dashboard", "/marketing/dashboard", FiHome],
    ["Mobile ads & offers", "/marketing/mobile-ads", FiSmartphone],
    ["Promotions & Offers", "/marketing/offer-pages", FiGift],
    ["Festival collections", "/marketing/festival-collections", FiStar],
    ["Flea Market", "/marketing/flea-market", FiGrid],
    ["Campaign calendar", "/marketing/calendar", FiCalendar],
    ["Ads & revenue", "/marketing/advertisements", FiBarChart2],
  ]],
  ["Communication", [
    ["Push notifications", "/marketing/notifications", FiBell],
    ["Email promotions", "/marketing/email", FiMail],
  ]],
  ["Product marketing", [
    ["Featured products", manager.featuredProducts.list, FiStar],
    ["Flash sales", manager.flashSales.list, FiZap],
    ["Posters", manager.posters.list, FiImage],
    ["Daily quiz", manager.quizSchedule, FiGift],
  ]],
  ["Promotions", [
    ["Product banners", manager.content.product, FiPackage],
    ["Service banners", manager.content.service, FiTool],
    ["Mobile dashboard", manager.content.mobileDashboard, FiMonitor],
    ["Bus booking", manager.content.busBooking, FiTruck],
    ["Payment", manager.content.payment, FiCreditCard],
    ["Dynamic splash screens", manager.content.splashscreens, FiLayers],
    ["Module icons", manager.content.moduleIcons, FiGrid],
    ["App icons", manager.content.appIcons, FiSmartphone],
    ["BBPS logos", manager.bbpsLogos, FiImage],
  ]],
] as const;

/** Dropdown sections: one open at a time, following the page the user is on. */
function NavGroups() {
  const { pathname } = useLocation();
  const current = groups.find(([, items]) => items.some(([, to]) => matchPath({ path: to.split("?")[0], end: false }, pathname)))?.[0] ?? null;
  const [open, setOpen] = useState<string | null>(current);
  const [seen, setSeen] = useState(pathname);
  if (seen !== pathname) {
    setSeen(pathname);
    if (current) setOpen(current);
  }
  return <div className="mk-nav-scroll">
    {groups.map(([group, items], g) => {
      const expanded = open === group;
      return <section key={group} className={"mk-nav-group mk-enter" + (expanded ? " is-open" : "") + (current === group ? " is-current" : "")} style={{ "--i": g } as CSSProperties}>
        <h2><button type="button" aria-expanded={expanded} aria-controls={`mk-nav-${g}`} onClick={() => setOpen(expanded ? null : group)}>
          {group}<small aria-hidden="true">{items.length}</small><FiChevronDown aria-hidden="true" />
        </button></h2>
        <div id={`mk-nav-${g}`} className="mk-nav-panel"><div>
          {items.map(([label, to, Icon], i) => <NavLink key={to} to={to} className="mk-nav-link" style={{ "--n": i } as CSSProperties}>
            <i><Icon /></i><span>{label}</span>
          </NavLink>)}
        </div></div>
      </section>;
    })}
  </div>;
}

export default function MarketingLayout() {
  const { user, logout, loading } = useAuth();
  if (loading) return null;
  if (user?.role !== "marketing_manager") return <Navigate to="/" replace />;
  const name = user.name || user.email;
  const sidebar = <nav aria-label="Marketing navigation" className="mk mk-nav">
    <div className="mk-nav-brand"><BrandLogo className="w-32" /><p>Marketing Manager</p></div>
    <NavGroups />
    <div className="mk-nav-user">
      <i aria-hidden="true">{name?.charAt(0).toUpperCase()}</i><span title={name}>{name}</span>
      <button type="button" aria-label="Sign out" title="Sign out" onClick={() => void logout()}><FiLogOut /></button>
    </div>
  </nav>;
  return <PremiumPortalShell variant="plain" themeKey="manager-theme" sidebar={sidebar} roleLabel="Marketing Manager" userLabel={user.name || user.email}>
    <div className="plain-portal mk-workspace mx-auto max-w-7xl"><Outlet /></div>
  </PremiumPortalShell>;
}
