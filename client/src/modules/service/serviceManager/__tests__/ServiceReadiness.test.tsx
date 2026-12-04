import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ options: vi.fn(), pricing: vi.fn(), content: vi.fn(), support: vi.fn(), claims: vi.fn() }));
vi.mock('../shared/workspaceApi', async importOriginal => ({ ...await importOriginal<typeof import('../shared/workspaceApi')>(), catalogueOptions: mocks.options }));
vi.mock('../master/diagnosticsApi', () => ({
  diagnostics: { pricing: mocks.pricing, content: mocks.content },
  supportTrust: { support: mocks.support, claims: mocks.claims, saveSupport: vi.fn(), approveSupport: vi.fn(), saveClaim: vi.fn(), reviewClaim: vi.fn() },
}));
import PricingAuditPage from '../master/PricingAuditPage';
import { ContentDiagnostics } from '../master/ContentDiagnostics';
import SupportTrustPage from '../settings/SupportTrustPage';

beforeEach(() => { mocks.options.mockResolvedValue([]); });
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
