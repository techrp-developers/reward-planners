import { useEffect } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../../../common/auth/useAuth";
import ServicePartnerNavbar from "./ServicePartnerSidebar";
import PremiumPortalShell from "../../../common/layouts/PremiumPortalShell";
import { useNotification } from "../../../common/notifications/useNotification";
import { startPollingWatcher } from "../../../common/notifications/pollingWatcher";
import { partnerApi, inr, dateTime, VERTICAL_LABELS, type PartnerOrder } from "./portal/partnerApi";
import { routes } from "../../../routes";
import type { NotificationCategory, NotificationPriority } from "../../../common/notifications/types";

// One operational event derived from an order. The key makes each event fire once
// (new order, bill paid, cancelled, follow-up due), using the same polling watcher
// and notification bell as the vendor manager portal.
type OrderEvent = { key: string; kind: "NEW" | "PAID" | "BILL_SENT" | "CANCELLED" | "FOLLOW_UP_DUE"; order: PartnerOrder };

function eventsOf(orders: PartnerOrder[]): OrderEvent[] {
  const out: OrderEvent[] = [];
  const now = Date.now();
  for (const o of orders) {
    out.push({ key: `${o.vertical}:${o.id}:new`, kind: "NEW", order: o });
    if (o.paymentState === "PAYMENT_PENDING") out.push({ key: `${o.vertical}:${o.id}:bill:${o.amount}`, kind: "BILL_SENT", order: o });
    if (o.paymentState === "PAID") out.push({ key: `${o.vertical}:${o.id}:paid`, kind: "PAID", order: o });
    if (o.status === "CANCELLED") out.push({ key: `${o.vertical}:${o.id}:cancelled`, kind: "CANCELLED", order: o });
    if (o.status === "FOLLOW_UP" && o.nextFollowUpAt && new Date(o.nextFollowUpAt).getTime() <= now) {
      out.push({ key: `${o.vertical}:${o.id}:due:${o.nextFollowUpAt}`, kind: "FOLLOW_UP_DUE", order: o });
    }
  }
  return out;
}

export default function ServicePartnerLayout() {
  const { user, loading } = useAuth();
  const { addNotification } = useNotification();

  useEffect(() => {
    if (!user || user.role !== "service_partner") return;
    return startPollingWatcher<OrderEvent>({
      storageKey: `notif:watch:partner_orders:${user.user_id}`,
      fetchItems: async () => eventsOf((await partnerApi.orders({ limit: 50 })).orders),
      getId: (e) => e.key,
      // A brand-new order counts only while it is still NEW; other events always count.
      isNotifiable: (e) => e.kind !== "NEW" || e.order.status === "NEW",
      onNewItems: (events) => {
        for (const { kind, order: o } of events) {
          const link = routes.servicePartner.orders.details.replace(":vertical", o.vertical).replace(":id", o.id);
          const service = VERTICAL_LABELS[o.vertical] || o.vertical;
          const n: { category: NotificationCategory; priority: NotificationPriority; title: string; message: string } = {
            NEW: { category: "new_order", priority: "high", title: "🆕 New order", message: `${o.orderNo} · ${o.customerName}${o.summary ? ` · ${o.summary}` : ""} (${service})` },
            BILL_SENT: { category: "service_enquiry", priority: "low", title: "🧾 Bill sent", message: `${o.orderNo}: B2B ${inr(o.amount)} sent, waiting for customer payment` },
            PAID: { category: "service_enquiry", priority: "high", title: "✅ Payment received", message: `${o.orderNo} is paid. B2B ${inr(o.amount)}. You can complete the job.` },
            CANCELLED: { category: "service_enquiry", priority: "medium", title: "❌ Order cancelled", message: `${o.orderNo} · ${o.customerName} was cancelled` },
            FOLLOW_UP_DUE: { category: "service_enquiry", priority: "medium", title: "⏰ Follow-up due", message: `${o.orderNo} · ${o.customerName} was due ${dateTime(o.nextFollowUpAt)}` },
          }[kind] as { category: NotificationCategory; priority: NotificationPriority; title: string; message: string };
          addNotification({ ...n, link });
        }
      },
    });
  }, [user?.user_id, user?.role, addNotification]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return null;

  if (!user || user.role !== "service_partner") {
    return <Navigate to="/login" replace />;
  }

  return <PremiumPortalShell sidebar={<ServicePartnerNavbar />} roleLabel="Service partner workspace" userLabel={user.name || user.email}><Outlet /></PremiumPortalShell>;
}
