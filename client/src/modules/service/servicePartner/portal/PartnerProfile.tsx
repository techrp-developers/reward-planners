import { useEffect, useState } from "react";
import { FiBriefcase, FiCreditCard, FiInfo, FiMail, FiMapPin, FiPhone } from "react-icons/fi";
import BrandLogo from "../../../../common/components/BrandLogo";
import { partnerApi, apiError, dateOnly, type PartnerProfile as Profile } from "./partnerApi";
import { Card, PageTitle, Loading, ErrorBox } from "./ui";

// Read-only: Reward Planners verifies and maintains partner details from "Service Partner Logins".
const mask = (v: string | null, keep = 4) => (v ? (v.length > keep ? "•".repeat(Math.min(8, v.length - keep)) + v.slice(-keep) : v) : null);

function Row({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="py-3 border-b border-gray-100 last:border-0 sm:grid sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-gray-500">{label}</dt>
      <dd className={`mt-1 text-sm sm:mt-0 sm:col-span-2 ${value ? "font-semibold text-gray-900" : "text-gray-400"} ${mono ? "font-mono tracking-wide" : ""}`}>{value || "Not provided"}</dd>
    </div>
  );
}

export default function PartnerProfile() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { partnerApi.me().then(setProfile).catch((e) => setError(apiError(e, "Could not load your profile."))); }, []);

  if (error) return <ErrorBox message={error} />;
  if (!profile) return <Loading label="Loading profile…" />;

  const address = [profile.addressLine, profile.city, profile.state, profile.pincode].filter(Boolean).join(", ");

  return (
    <div className="space-y-6">
      <PageTitle eyebrow={`Partner ID ${profile.partnerCode}`} title="Business profile" subtitle="Your business details as registered with Reward Planners." />

      <div className="flex items-start gap-3 p-4 text-sm text-blue-800 border border-blue-200 bg-blue-50 rounded-2xl">
        <FiInfo className="mt-0.5 shrink-0" />
        <p>These details are verified and maintained by Reward Planners. To change anything (logo, GSTIN, address or bank account), contact your Reward Planners account manager.</p>
      </div>

      {/* Identity card */}
      <div className="overflow-hidden bg-white border border-purple-100 shadow-sm rounded-2xl">
        <div className="h-20 bg-gradient-to-r from-[#2D1846] via-[#852BAF] to-[#C04EBD]" />
        <div className="flex flex-col gap-4 px-6 pb-6 -mt-10 sm:flex-row sm:items-end">
          <div className="flex items-center justify-center w-32 h-20 p-2 overflow-hidden bg-white border border-gray-200 shadow rounded-xl">
            {profile.logoUrl ? <img src={profile.logoUrl} alt={`${profile.businessName} logo`} className="object-contain max-w-full max-h-full" /> : <span className="text-2xl font-extrabold text-[#852BAF]">{profile.businessName.charAt(0)}</span>}
          </div>
          <div className="flex-1">
            <h2 className="text-xl font-bold text-gray-900">{profile.businessName}</h2>
            {profile.legalName && profile.legalName !== profile.businessName && <p className="text-sm text-gray-500">{profile.legalName}</p>}
            <div className="flex flex-wrap mt-2 text-sm text-gray-600 gap-x-5 gap-y-1">
              {profile.phone && <span className="inline-flex items-center gap-1"><FiPhone /> {profile.phone}</span>}
              {profile.email && <span className="inline-flex items-center gap-1"><FiMail /> {profile.email}</span>}
              {profile.city && <span className="inline-flex items-center gap-1"><FiMapPin /> {[profile.city, profile.state].filter(Boolean).join(", ")}</span>}
            </div>
          </div>
          <div className="text-right">
            <span className={`inline-block px-3 py-1 text-xs font-semibold border rounded-full ${profile.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"}`}>{profile.status === "ACTIVE" ? "Active partner" : "Suspended"}</span>
            {profile.createdAt && <p className="mt-1 text-xs text-gray-400">Partner since {dateOnly(profile.createdAt)}</p>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Business details">
          <dl>
            <Row label="Business / brand name" value={profile.businessName} />
            <Row label="Legal name" value={profile.legalName} />
            <Row label="Contact person" value={profile.contactName} />
            <Row label="Mobile" value={profile.phone} />
            <Row label="Login email" value={profile.email} />
            <Row label="GSTIN" value={profile.gstin} mono />
            <Row label="PAN" value={mask(profile.pan)} mono />
          </dl>
        </Card>

        <div className="space-y-6">
          <Card title="Business address">
            <div className="flex items-start gap-3 text-sm">
              <FiBriefcase className="mt-0.5 text-[#852BAF] shrink-0" />
              <p className={address ? "text-gray-800" : "text-gray-400"}>{address || "Not provided"}</p>
            </div>
          </Card>

          <Card title="Payout account">
            <div className="flex items-start gap-3 mb-2 text-xs text-gray-500"><FiCreditCard className="mt-0.5 shrink-0" /> Reward Planners settles your B2B amounts to this account.</div>
            <dl>
              <Row label="Account holder" value={profile.bankAccountName} />
              <Row label="Account number" value={mask(profile.bankAccountNumber)} mono />
              <Row label="IFSC" value={profile.bankIfsc} mono />
              <Row label="UPI ID" value={profile.upiId} />
            </dl>
          </Card>
        </div>
      </div>

      <Card title="Services">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Service</th><th>Listed as</th><th>Pricing</th><th>Status</th></tr></thead>
            <tbody>
              {profile.verticals.map((v) => (
                <tr key={v.code} className="border-t border-gray-100">
                  <td className="py-3 font-semibold">{v.name}</td>
                  <td className="py-3 text-gray-600">{v.providerName || "—"}</td>
                  <td className="py-3 text-gray-600">B2B</td>
                  <td className="py-3">{!v.isLive ? <span className="text-gray-400">Coming soon</span> : v.status === "ACTIVE" ? <span className="text-emerald-600">Active</span> : <span className="text-red-600">Suspended</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="How your B2B invoice looks">
        <div className="max-w-xl p-5 mx-auto bg-white border border-gray-200 shadow-sm rounded-xl">
          <div className="flex items-start justify-between pb-3 border-b-2 border-[#215EB1]">
            <div className="w-28"><BrandLogo /></div>
            <div className="text-right">
              <p className="text-[9px] font-bold tracking-widest text-gray-400">SERVICE PARTNER</p>
              {profile.logoUrl ? <img src={profile.logoUrl} alt="" className="object-contain h-8 ml-auto" /> : <p className="font-bold text-[#102B4E]">{profile.businessName}</p>}
              {(profile.gstin || profile.city) && <p className="text-[9px] text-gray-500">{[profile.gstin && `GSTIN ${profile.gstin}`, [profile.city, profile.state].filter(Boolean).join(", ")].filter(Boolean).join(" / ")}</p>}
            </div>
          </div>
          <p className="mt-3 text-lg font-bold text-[#102B4E]">B2B invoice</p>
          <p className="text-xs text-gray-500">Billed to Reward Planners · Service provided by {profile.legalName || profile.businessName}</p>
        </div>
      </Card>
    </div>
  );
}
