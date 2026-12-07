import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ options: vi.fn(), pricing: vi.fn(), content: vi.fn(), support: vi.fn(), claims: vi.fn(), fractions: vi.fn(), tax: vi.fn(), unpaid: vi.fn(), reconcile: vi.fn(), close: vi.fn() }));
vi.mock('../shared/workspaceApi', async importOriginal => ({ ...await importOriginal<typeof import('../shared/workspaceApi')>(), catalogueOptions: mocks.options }));
vi.mock('../master/diagnosticsApi', () => ({
  diagnostics: { pricing: mocks.pricing, content: mocks.content, rewardFractions: mocks.fractions, taxConfiguration: mocks.tax },
  unpaidOrders: { report: mocks.unpaid, reconcile: mocks.reconcile, close: mocks.close },
  supportTrust: { support: mocks.support, claims: mocks.claims, saveSupport: vi.fn(), approveSupport: vi.fn(), saveClaim: vi.fn(), reviewClaim: vi.fn() },
}));
import PricingAuditPage from '../master/PricingAuditPage';
import { ContentDiagnostics } from '../master/ContentDiagnostics';
import SupportTrustPage from '../settings/SupportTrustPage';
import UnpaidOrdersPage from '../master/UnpaidOrdersPage';

beforeEach(() => {
  mocks.options.mockResolvedValue([]);
  mocks.fractions.mockResolvedValue({ generated_at: '', wallet_unit: 'whole coins (1 coin = ₹1)', current_policy: 'round down', findings: [{ variant_id: 42, service_id: 36, service_name: 'Voter ID', title: 'Voter ID', live: false, credited_coins: 17, issues: ['Fixed reward gain 17.50 is fractional.'] }] });
  mocks.tax.mockResolvedValue({ generated_at: '', checked: 2, missing_count: 1, note: 'No GST amount is shown or invented for these variants.', missing: [{ variant_id: 14, service_id: 1, service_name: 'PAN Card Services', title: 'New PAN', pricing_mode: 'legacy', price: '250.00', gst_rate: null, hsn_sac: '998311', published: true, missing: ['legacy GST-inclusive price without a GST rate (no tax breakdown possible)'] }] });
});

it('pricing audit lists fractional rewards and variants without GST settings', async () => {
  render(<MemoryRouter initialEntries={['/service/pricing-audit']}><Routes><Route path="/service/pricing-audit" element={<PricingAuditPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText('Fixed reward gain 17.50 is fractional.')).toBeTruthy();
  expect(screen.getByText('No (draft)')).toBeTruthy();
  expect(screen.getByText(/1 of 2 active variants cannot show GST/)).toBeTruthy();
  expect(screen.getByText('No GST amount is shown or invented for these variants.')).toBeTruthy();
});

it('unpaid orders: policy off, reserved coins visible, Razorpay check is read-only and closing needs a reason', async () => {
  mocks.unpaid.mockResolvedValue({
    policy: { enabled: false, requested: false, problems: [], minutes: null, from: null, late_payment_policy: 'reopen', grace_minutes: 30 }, schema_ready: true,
    totals: { orders: 1, coins_reserved: 250, under_review: 0 },
    orders: [{ parent_order_id: '8d7e31bf-2191-46e6-aaf5-453c17ad3345', order_ref: 'SP-ORD-1129', created_at: '2026-10-12 11:53:18', items: 1, payable: '350.00', coins_used: 250, reservation: 'reserved', payment_attempts: ['created'], statuses: 'pending_payment', payment_statuses: 'pending', closure: null, expires_at: null, expired: false, automatic: false, needs_manual_review: true }],
  });
  mocks.reconcile.mockResolvedValue({ outcome: 'unknown', checked_at: '', razorpay_orders: [] });
  const prompt = vi.spyOn(window, 'prompt').mockReturnValue('');
  render(<MemoryRouter><UnpaidOrdersPage /></MemoryRouter>);
  expect(await screen.findByText('SP-ORD-1129')).toBeTruthy();
  expect(screen.getByText(/no approved expiry policy/)).toBeTruthy();
  expect(screen.getByText('250 (reserved)')).toBeTruthy();
  expect(screen.getByText('Manual review (not automatic)')).toBeTruthy();
  screen.getByRole('button', { name: /Check Razorpay/ }).click();
  expect(await screen.findByText('Razorpay could not be reached — status uncertain')).toBeTruthy();
  screen.getByRole('button', { name: /Close/ }).click();
  expect(prompt).toHaveBeenCalled();
  expect(mocks.close).not.toHaveBeenCalled();
  prompt.mockRestore();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('pricing audit shows each surface and flags a mismatch', async () => {
  mocks.pricing.mockResolvedValue({
    variant: { id: 14, title: 'New PAN', service_id: 1, service_name: 'PAN Card Services' }, expected_payable: '250.00', result: 'mismatch', campaign: null, breakdown: { pricing_mode: 'legacy' }, rewards: null,
    wallet_capabilities: { settlement_enabled: false, redemption_enabled: false, earning_enabled: false, unavailable_reason: 'Reward points are not available for services right now.' },
    surfaces: [{ surface: 'Service details', endpoint: '/service/details/1', amount: '250.00', status: 'match' }, { surface: 'Category (starting price)', endpoint: '/service/by-category/1', amount: '350.00', status: 'mismatch' }], note: 'n',
  });
  render(<MemoryRouter initialEntries={['/service/pricing-audit?service_id=1&variant_id=14']}><Routes><Route path="/service/pricing-audit" element={<PricingAuditPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText('Mismatch found')).toBeTruthy();
  expect(mocks.pricing).toHaveBeenCalledWith(14);
  expect(screen.getByText('Category (starting price)')).toBeTruthy();
  expect(screen.getByText('No live offer — no strike-through is shown')).toBeTruthy();
});

it('content check is read-only and lists findings with guidance', async () => {
  mocks.content.mockResolvedValue({ generated_at: '', services: 1, summary: { variant_title: 1 }, policy: 'Read-only.', findings: [{ type: 'variant_title', severity: 'review', service_id: 13, service_name: 'ITR', variant_ids: [1, 4], variant_titles: ['Salary', 'Salary'], text: 'Salary', note: 'Keep if the difference is meaningful.' }] });
  render(<MemoryRouter><ContentDiagnostics serviceId={13} /></MemoryRouter>);
  expect(await screen.findByText('Keep if the difference is meaningful.')).toBeTruthy();
  expect(mocks.content).toHaveBeenCalledWith(13);
  expect(screen.queryByRole('button', { name: /delete|merge/i })).toBeNull();
});

it('support & trust shows drafts as not visible to customers and never invents a number', async () => {
  mocks.support.mockResolvedValue({ contacts: [{ id: 1, scope: 'default', scope_id: null, scope_name: 'All services', heading: 'Need help?', message: null, call_number: null, whatsapp_number: '+919876543210', email: null, working_hours: null, is_active: 1, approval_status: 'draft', updated_by_name: 'Manager', approved_by_name: null, approved_at: null }], company_contact: null });
  mocks.claims.mockResolvedValue([]);
  render(<MemoryRouter><SupportTrustPage /></MemoryRouter>);
  expect(await screen.findByText(/not shown to customers/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  expect(screen.getByText('No trust statistics')).toBeTruthy();
});
