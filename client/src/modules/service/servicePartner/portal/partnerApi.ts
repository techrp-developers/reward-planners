import axios from "axios";
import { api } from "../../../../common/api/api";

export type VerticalCode = "CLEAN_RESTORATION" | "LAUNDRY" | "TURF" | string;

export const VERTICAL_LABELS: Record<string, string> = {
  CLEAN_RESTORATION: "Cleaning & Restoration",
  LAUNDRY: "Laundry",
  TURF: "Turf Booking",
};

export type PartnerVertical = {
  code: VerticalCode;
  name: string;
  isLive: boolean;
  providerRefId: string | null;
  providerName?: string | null;
  status: "ACTIVE" | "SUSPENDED";
};

export type PartnerProfile = {
  id: string;
  partnerCode: string;
  businessName: string;
  legalName: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  logoUrl: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  upiId: string | null;
  status: "ACTIVE" | "SUSPENDED";
  createdAt?: string;
  verticals: PartnerVertical[];
};

export type MonthPoint = { month: string; net: number; orders: number; received?: number };

export type VerticalSummary = {
  vertical: VerticalCode;
  name: string;
  live: boolean;
  counts?: Record<string, number>;
  totalOrders?: number;
  activeOrders?: number;
  newToday?: number;
  overdueFollowUps?: number;
  paidOrders?: number;
  netEarnings?: number;
  monthNet?: number;
  pendingPayments?: number;
};

export type Dashboard = {
  totals: {
    totalOrders: number;
    activeOrders: number;
    newToday: number;
    overdueFollowUps: number;
    paidOrders: number;
    netEarnings: number;
    monthNet: number;
    pendingPayments: number;
    paidOut: number;
    payoutBalance: number;
    lastPayoutAt: string | null;
  };
  monthly: MonthPoint[];
  verticals: VerticalSummary[];
};

export type PartnerOrder = {
  vertical: VerticalCode;
  id: string;
  orderNo: string;
  status: string;
  statusLabel: string;
  customerName: string;
  customerMobile: string;
  location: string;
  summary: string;
  amount: number | null;
  paymentState: "PAID" | "PAYMENT_PENDING" | "NOT_BILLED";
  work: { stage: string; label: string; at: string } | null;
  nextFollowUpAt: string | null;
  createdAt: string;
};

export type EarningRow = {
  vertical: VerticalCode;
  id: string;
  orderNo: string;
  customerName: string;
  invoiceNo: string;
  paidAt: string;
  /** B2B amount payable to the partner. */
  net: number;
};

export type Payout = {
  id: string;
  vertical: string | null;
  amount: number;
  periodFrom: string | null;
  periodTo: string | null;
  reference: string | null;
  note: string | null;
  paidAt: string;
};

export type Earnings = {
  totals: { net: number; orders: number };
  payouts: Payout[];
  paidOut: number;
  transactions: EarningRow[];
};

type Envelope<T> = { success: boolean; data: T; message?: string };

export const partnerApi = {
  me: async () => (await api.get<Envelope<PartnerProfile>>("/partner/me")).data.data,
  dashboard: async () => (await api.get<Envelope<Dashboard>>("/partner/dashboard")).data.data,
  orders: async (params: Record<string, string | number | undefined>) =>
    (await api.get<Envelope<{ total: number; orders: PartnerOrder[]; page: number; limit: number }>>("/partner/orders", { params })).data.data,
  earnings: async (params: Record<string, string | undefined>) =>
    (await api.get<Envelope<Earnings>>("/partner/earnings", { params })).data.data,
  order: async (vertical: string, id: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (await api.get<Envelope<any>>(`/partner/orders/${vertical}/${id}`)).data.data,
  setStatus: async (vertical: string, id: string, body: { status: string; nextFollowUpAt?: string; note?: string }) =>
    api.patch(`/partner/orders/${vertical}/${id}/status`, body),
  setWork: async (vertical: string, id: string, body: { stage: string; note?: string }) =>
    api.patch(`/partner/orders/${vertical}/${id}/work`, body),
  addNote: async (vertical: string, id: string, body: { activityType: "CALL" | "NOTE"; note: string }) =>
    api.post(`/partner/orders/${vertical}/${id}/activities`, body),
  finalBill: async (vertical: string, id: string, body: { items: { itemId: string; finalPrice: number }[]; pickupFee: number; note?: string }) =>
    api.post(`/partner/orders/${vertical}/${id}/final-bill`, body),
  downloadInvoice: async (vertical: string, id: string, orderNo: string) => {
    const { data } = await api.get<Blob>(`/partner/orders/${vertical}/${id}/invoice`, { responseType: "blob" });
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url;
    a.download = `B2B-Invoice-${orderNo}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

export function apiError(error: unknown, fallback = "Something went wrong. Please try again.") {
  if (axios.isAxiosError(error)) {
    const d = error.response?.data as { message?: string; errors?: Record<string, string> } | Blob | undefined;
    if (d && !(d instanceof Blob)) {
      const first = d.errors ? Object.values(d.errors)[0] : null;
      return first || d.message || fallback;
    }
    if (error.response?.status === 409) return "Invoice is available after the customer pays.";
  }
  return fallback;
}

export const inr = (n: number | null | undefined) =>
  n == null ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: Number(n) % 1 ? 2 : 0 });

export const dateTime = (s?: string | null) =>
  s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

export const dateOnly = (s?: string | null) =>
  s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

export const STATUS_STYLES: Record<string, string> = {
  NEW: "bg-blue-50 text-blue-700 border-blue-200",
  CONTACTED: "bg-indigo-50 text-indigo-700 border-indigo-200",
  FOLLOW_UP: "bg-amber-50 text-amber-700 border-amber-200",
  PAYMENT_PENDING: "bg-orange-50 text-orange-700 border-orange-200",
  PAID: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CLOSED: "bg-gray-100 text-gray-700 border-gray-200",
  CANCELLED: "bg-red-50 text-red-700 border-red-200",
};
