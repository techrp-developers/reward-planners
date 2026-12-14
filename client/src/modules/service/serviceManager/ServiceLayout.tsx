import { Navigate, Outlet } from "react-router-dom";
import ServiceNavbar from "./ServiceSidebar";
import { useAuth } from "../../../common/auth/useAuth";
import PremiumPortalShell from "../../../common/layouts/PremiumPortalShell";
import { ServiceRefreshScope } from "./shared/ServiceRefreshScope";

import "./serviceManager.css";

export default function ServiceLayout() {
  const { user, loading, initializing } = useAuth();

  if (loading || initializing) return null;
  if (!user || user.role !== "service_manager") return <Navigate to="/login" replace />;

  return (
    <ServiceRefreshScope key={user.user_id} userId={user.user_id}>
      <PremiumPortalShell sidebar={<ServiceNavbar />} variant="plain" themeKey="service-manager-theme" roleLabel="Service Manager" userLabel={user.name || user.email}>
        <div className="service-manager-ui mx-auto max-w-7xl">
          <Outlet />
        </div>
      </PremiumPortalShell>
    </ServiceRefreshScope>
  );
}
