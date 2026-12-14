import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../../../common/api/api";

interface Order {
  order_id: number;
  order_ref: string;
  total_amount: number;
  status: string;
  created_at: string;
  item_count: number;
  offer_item_count: number;
  product_name: string | null;
  brand_name: string | null;
  awb_number?: string;
}

interface OrderListResponse {
  success: boolean;
  orders: Order[];
  totalPages: number;
}

const statusTabs = [
  { value: "", label: "All Orders" },
  { value: "pending_payment", label: "Pending Payment" },
  { value: "paid", label: "Paid" },
  { value: "processing", label: "Processing" },
  { value: "shipped", label: "Shipped" },
  { value: "partially_shipped", label: "Partially Shipped" },
  { value: "delivery_failed", label: "Delivery Failed" },
  { value: "delivered", label: "Delivered" },
  { value: "rto", label: "Returned" },
  { value: "cancelled", label: "Cancelled" },
];

const ATTENTION = "__attention";

interface AttentionItem {
  shipment_id: number;
  order_id: number;
  order_ref: string;
  awb_number: string | null;
  courier_name: string | null;
  shipping_status: string;
  reason: string;
  last_booking_error: string | null;
  last_activity_at: string | null;
}

const attentionReasons: Record<string, string> = {
  courier_cancelled: "Cancelled at courier",
  booking_failed: "Courier booking failed",
  delivery_failed: "Delivery failed (NDR)",
  return_pending: "Return not processed",
  no_tracking_update: "No tracking update for 48h+",
};

const OrderList: React.FC = () => {
  const navigate = useNavigate();

  const [orders, setOrders] = useState<Order[]>([]);
  const [page, setPage] = useState<number>(1);
  const [status, setStatus] = useState("");
  const [totalPages, setTotalPages] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [attention, setAttention] = useState<AttentionItem[]>([]);

  const limit = 10;
  const attentionMode = status === ATTENTION;

  useEffect(() => {
    let active = true;
    const fetchOrders = async () => {
      try {
        setLoading(true);
        setError(null);

        if (status === ATTENTION) {
          const res = await api.get<{ success: boolean; data: AttentionItem[] }>("/logistics/needs-attention");
          if (!res.data.success) throw new Error();
          if (active) setAttention(res.data.data);
          return;
        }

        const res = await api.get<OrderListResponse>("/order/order-list", {
          params: { page, limit, status: status || undefined },
        });

        if (!res.data.success) throw new Error();

        if (!active) return;
        setOrders(res.data.orders);
        setTotalPages(Math.max(1, res.data.totalPages));
      } catch {
        if (active) setError("Unable to load orders.");
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchOrders();
    return () => {
      active = false;
    };
  }, [page, status]);

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
    }).format(amount);

  const getStatusBadge = (status: string) => {
    const map: Record<string, string> = {
      pending:    "bg-yellow-100 text-yellow-800 border-yellow-200",
      pending_payment: "bg-yellow-100 text-yellow-800 border-yellow-200",
      paid: "bg-emerald-100 text-emerald-800 border-emerald-200",
      completed:  "bg-green-100  text-green-800  border-green-200",
      delivered:  "bg-green-100  text-green-800  border-green-200",
      cancelled:  "bg-red-100    text-red-800    border-red-200",
      processing: "bg-blue-100   text-blue-800   border-blue-200",
      shipped:    "bg-indigo-100 text-indigo-800 border-indigo-200",
      partially_shipped: "bg-indigo-100 text-indigo-800 border-indigo-200",
      delivery_failed: "bg-orange-100 text-orange-800 border-orange-200",
      rto:        "bg-rose-100   text-rose-800   border-rose-200",
    };
    const cls = map[status.toLowerCase()] ?? "bg-gray-100 text-gray-700 border-gray-200";
    return `inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold uppercase tracking-wide ${cls}`;
  };

  return (
    <div className="w-full pb-8">
      <div>

        {/* Header */}
        <div className="flex items-start gap-4 mb-8">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Order List</h2>
            <p className="mt-1 text-sm text-gray-500">Manage and monitor all customer orders</p>
          </div>
        </div>

        <div className="flex gap-2 mb-6 overflow-x-auto border-b border-gray-200" aria-label="Filter orders by status">
          {[...statusTabs, { value: ATTENTION, label: "Needs Attention" }].map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={status === tab.value}
              onClick={() => {
                setStatus(tab.value);
                setPage(1);
              }}
              className={`shrink-0 border-b-2 px-4 py-3 text-sm font-semibold transition-colors cursor-pointer ${
                status === tab.value
                  ? "border-[#852BAF] text-[#852BAF]"
                  : "border-transparent text-gray-500 hover:text-[#852BAF] hover:border-purple-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* States */}
        {loading && (
          <div className="flex justify-center py-12">
            <div className="w-10 h-10 border-4 border-gray-200 border-t-[#852BAF] rounded-full animate-spin" />
          </div>
        )}
        {error && (
          <p className="px-4 py-3 mb-4 text-red-600 border border-red-200 bg-red-50 rounded-xl">{error}</p>
        )}

        {!loading && !error && attentionMode && (
          <div className="overflow-hidden border border-gray-100 rounded-2xl bg-white">
            <table className="min-w-full divide-y divide-gray-100">
              <thead>
                <tr>
                  {["Order Ref", "Issue", "Courier / AWB", "Last update", "Action"].map((h) => (
                    <th key={h} className="px-5 py-4 text-xs font-bold tracking-wider text-left text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {attention.length === 0 ? (
                  <tr><td colSpan={5} className="py-16 text-sm text-center text-gray-400">Nothing needs attention.</td></tr>
                ) : (
                  attention.map((item) => (
                    <tr key={item.shipment_id} className="hover:bg-purple-50/30">
                      <td className="px-5 py-4 font-semibold text-[#852BAF]">{item.order_ref}</td>
                      <td className="px-5 py-4 text-sm text-gray-700">
                        <span className="inline-flex rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-800">
                          {attentionReasons[item.reason] ?? item.reason}
                        </span>
                        {item.last_booking_error && (
                          <div className="mt-1 max-w-xs truncate text-xs text-gray-400" title={item.last_booking_error}>{item.last_booking_error}</div>
                        )}
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-600">
                        {item.courier_name ?? "-"}
                        {item.awb_number && <div className="text-xs text-gray-400">AWB: {item.awb_number}</div>}
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-600">
                        {item.last_activity_at ? new Date(item.last_activity_at).toLocaleString("en-IN") : "-"}
                      </td>
                      <td className="px-5 py-4">
                        <button
                          onClick={() => navigate(`/manager/order-view/${item.order_id}`)}
                          className="px-4 py-1.5 text-sm font-semibold bg-purple-50 text-[#852BAF] border border-purple-200 rounded-lg hover:bg-purple-100 cursor-pointer"
                        >
                          Resolve
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && !error && !attentionMode && (
          <>
            {/* Table */}
            <div className="overflow-hidden border border-gray-100 rounded-2xl bg-white">
              <table className="min-w-full divide-y divide-gray-100">
                <thead>
                  <tr>
                    {["Order Ref", "Product", "Brand", "Total", "Status", "Date", "Items", "Action"].map((h) => (
                      <th key={h} className="px-5 py-4 text-xs font-bold tracking-wider text-left text-gray-500 uppercase">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="bg-white divide-y divide-gray-50">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-16 text-sm text-center text-gray-400">
                        {status ? `No ${status.replace(/_/g, " ")} orders found` : "No orders found"}
                      </td>
                    </tr>
                  ) : (
                    orders.map((order) => (
                      <tr key={order.order_id} className="transition-colors hover:bg-purple-50/30">
                        <td className="px-5 py-4">
                          <a
                            href={`/crm/manager/order-view/${order.order_id}`}
                            className="font-semibold text-[#852BAF] hover:underline"
                          >
                            {order.order_ref}
                          </a>
                          {order.awb_number && (
                            <div className="text-xs text-gray-400 mt-0.5">AWB: {order.awb_number}</div>
                          )}
                          {Number(order.offer_item_count) > 0 && (
                            <span className="mt-1 inline-flex rounded-full border border-pink-200 bg-pink-50 px-2 py-0.5 text-[10px] font-bold text-[#FC3F78]">Offer applied</span>
                          )}
                        </td>

                        <td className="px-5 py-4 text-sm text-gray-700">{order.product_name ?? "-"}</td>

                        <td className="px-5 py-4 text-sm text-gray-700">{order.brand_name ?? "-"}</td>

                        <td className="px-5 py-4 text-sm font-semibold text-gray-900">
                          {formatCurrency(order.total_amount)}
                        </td>

                        <td className="px-5 py-4">
                          <span className={getStatusBadge(order.status)}>{order.status.replaceAll("_", " ")}</span>
                        </td>

                        <td className="px-5 py-4 text-sm text-gray-600">
                          {new Date(order.created_at).toLocaleDateString("en-IN")}
                        </td>

                        <td className="px-5 py-4 text-sm text-center text-gray-700">{order.item_count}</td>

                        <td className="px-5 py-4">
                          <button
                            onClick={() => navigate(`/manager/order-view/${order.order_id}`)}
                            className="px-4 py-1.5 text-sm font-semibold bg-purple-50 text-[#852BAF] border border-purple-200 rounded-lg hover:bg-gradient-to-r hover:from-[#852BAF] hover:to-[#FC3F78] hover:text-white hover:border-transparent transition-all cursor-pointer"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between px-4 py-3 mt-6 bg-white border border-gray-100 shadow-sm rounded-xl">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-4 py-2 text-sm font-medium bg-white border rounded-lg cursor-pointer disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed hover:bg-gray-50"
              >
                ← Prev
              </button>

              <span className="text-sm font-medium text-gray-600">
                Page {page} of {totalPages}
              </span>

              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-4 py-2 text-sm font-medium bg-white border rounded-lg cursor-pointer disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed hover:bg-gray-50"
              >
                Next →
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default OrderList;
