import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

/** The editor shows only the settings for the effective pricing mode of the selected variant. */
const mocks = vi.hoisted(() => ({ detail: vi.fn(), patch: vi.fn(), bookingForm: vi.fn(), preview: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: { patch: mocks.patch, post: vi.fn(), put: vi.fn() } }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  getMasterService: mocks.detail, masterCategories: async () => [{ id: 1, name: 'Advisory', service_scope: 'in_house', status: 1 }], previewPricing: mocks.preview,
  getRewardRuleCapability: async () => ({ can_configure: false }), getBookingForm: mocks.bookingForm,
}));
import ServiceMasterEditor from '../master/ServiceMasterEditor';
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });
/** Matches the POST /master/pricing/preview contract (PreviewResult). The pricing form requests a preview
 *  after a debounce whenever it is open, so every test needs a resolving implementation. */
const previewFor = async (body: Record<string, unknown>) => {
  const regularPayable = body.price === '300' ? '300.00' : '1178.82';
  return {
    without_redemption: { professional_fee: String(body.price), gst_rate: '18.00', gst_amount: '45.76', govt_fee_type: 'none', govt_fee: null, follow_up_fee_type: 'none', follow_up_fee: null },
    steps: { mrp_source: 'approved_mrp', mrp_shown: String(body.approved_mrp), regular_payable: regularPayable, gst_inclusive: true, rp_coins: 0, rp_benefit: '0.00', rp_price: regularPayable, earn_coins: 0 },
    wallet_capabilities: { redemption_enabled: false, earning_enabled: false, unavailable_reason: 'Wallet settlement is disabled.' },
    warnings: [],
  };
};
beforeEach(() => { mocks.preview.mockImplementation(previewFor); });

const base = { variant_name: '', gst_rate: '', govt_fee_type: 'none', govt_fee: null, govt_fee_gst_applicable: 0, follow_up_fee_type: 'none', follow_up_fee: null,
  earn_reward_type: 'fixed', earn_reward_value: '0', max_earn_reward: null, redemption_type: 'fixed', redemption_value: '0', max_redemption_amount: null,
  can_earn_reward: 0, can_redeem_reward: 0, status: 1, staged: [], pricing_version: 1 };
const service = { id: 30, version: 's1', name: 'Financial Consultation', category_id: 1, pricing_mode: 'fixed_price', publication_status: 'draft', status: 0, show_enquiry: 0, gst_rate: '18.00', hsn_sac: '998311' };
const fixed = { ...base, id: 1, title: 'Consultation call', pricing_mode: 'fixed_price', price: '999.00', approved_mrp: '1500.00', price_includes_gst: 0, version: 'a1', pricing: { pricing_mode: 'fixed_price', payable_without_redemption: '1178.82' } };
const enquiry = { ...base, id: 2, title: 'Assisted filing', pricing_mode: 'enquiry_only', price: '500.00', version: 'b1', pricing: { pricing_mode: 'enquiry_only' } };
const detail = { service, variants: [fixed, enquiry], enquiry_fields: [], enquiry_version: 'e1', order_count: 0 };
const open = (search: string) => render(<MemoryRouter initialEntries={[`/service/master/30?${search}`]}><Routes><Route path="/service/master/:serviceId" element={<ServiceMasterEditor />} /></Routes></MemoryRouter>);
const price = () => screen.queryByRole('spinbutton', { name: /Selling price/ }) as HTMLInputElement | null;

it('mixed-mode service: asks for the variant first, then shows only that variant’s pricing or enquiry settings', async () => {
  const user = userEvent.setup();
  mocks.detail.mockResolvedValue(detail);
  open('section=pricing');
  expect(await screen.findByText(/Choose the variant whose pricing, enquiry or customer form/)).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: /Pricing mode/ })).toBeNull();
  expect(screen.queryByText(/Tax defaults \(HSN\/SAC and default GST rate\)/)).toBeNull();

  await user.selectOptions(screen.getByRole('combobox', { name: /Variant/ }), '2');
  expect(await screen.findByRole('button', { name: 'Enquiry configuration' })).toBeTruthy();
  expect(price()).toBeNull();
  expect(screen.queryByText(/Tax defaults \(HSN\/SAC and default GST rate\)/)).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Pricing preview' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Save enquiry configuration' })).toBeTruthy();

  await user.selectOptions(screen.getByRole('combobox', { name: /Variant/ }), '1');
  await screen.findByRole('button', { name: 'Pricing, GST & rewards' });
  expect(price()?.value).toBe('999');
  expect(screen.getByText(/Tax defaults \(HSN\/SAC and default GST rate\)/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
});

it('switching a fixed-price variant to Enquiry Only hides pricing at once, keeps typed values and saves without price or reward fields', async () => {
  const user = userEvent.setup();
  mocks.detail.mockResolvedValue({ ...detail, variants: [fixed] });
  mocks.patch.mockResolvedValue({ data: { data: { ...fixed, service_id: 30 } } });
  open('section=pricing&variant_id=1');
  await user.clear(await screen.findByRole('spinbutton', { name: /Selling price/ }));
  await user.type(price()!, '1200');
  const mode = screen.getByRole('combobox', { name: /Pricing mode/ });

  await user.selectOptions(mode, 'enquiry_only');
  expect(price()).toBeNull();
  expect(screen.queryByText(/Tax defaults \(HSN\/SAC and default GST rate\)/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Enquiry configuration' })).toBeTruthy();
  expect(screen.getByText(/Saved prices and reward settings are kept and used again if you switch back/)).toBeTruthy();

  // Switching back restores what was typed: nothing is erased by hiding it.
  await user.selectOptions(mode, 'fixed_price');
  expect(price()?.value).toBe('1200');

  // A hidden required price never blocks an enquiry-only save, and no zero price or reward rule is sent.
  await user.clear(price()!);
  await user.selectOptions(mode, 'enquiry_only');
  await user.click(screen.getByRole('button', { name: 'Save enquiry configuration' }));
  expect(mocks.patch).toHaveBeenCalledTimes(1);
  const [url, body] = mocks.patch.mock.calls[0];
  expect(url).toBe('/v1/service-manager/master/variants/1/pricing');
  expect(body).toEqual({ pricing_mode: 'enquiry_only', reason: 'Updated from Service Master', version: 'a1', confirm_live_change: false });
  expect(await screen.findByText(/is now set to Enquiry Only/)).toBeTruthy();
});

it('a variant following the service default can override it, and returns to the default with an empty mode', async () => {
  const user = userEvent.setup();
  const inheriting = { ...fixed, pricing_mode: null };
  mocks.detail.mockResolvedValue({ ...detail, service: { ...service, pricing_mode: 'enquiry_only', show_enquiry: 1 }, variants: [{ ...inheriting, pricing: { pricing_mode: 'enquiry_only' } }] });
  mocks.patch.mockResolvedValue({ data: { data: { service_id: 30 } } });
  open('section=pricing&variant_id=1');
  const mode = await screen.findByRole('combobox', { name: /Pricing mode/ }) as HTMLSelectElement;
  expect(mode.value).toBe('');
  expect(within(mode).getByRole('option', { name: 'Use service default (Enquiry Only)' })).toBeTruthy();
  expect(price()).toBeNull();
  await user.selectOptions(mode, 'fixed_price');
  expect(price()?.value).toBe('999');
  await user.selectOptions(mode, '');
  expect(price()).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Save enquiry configuration' }));
  expect(mocks.patch.mock.calls[0][1]).toMatchObject({ pricing_mode: null });
});

it('customer form: enquiry-only variants get only the enquiry form; bookable variants get only the booking form', async () => {
  const user = userEvent.setup();
  mocks.detail.mockResolvedValue(detail);
  mocks.bookingForm.mockReturnValue(new Promise(() => {}));
  open('section=booking&variant_id=2');
  expect(await screen.findByRole('heading', { name: 'Enquiry form' })).toBeTruthy();
  expect(screen.getByText(/This variant is Enquiry Only/)).toBeTruthy();
  expect(mocks.bookingForm).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Additional enquiry form' })).toBeNull();

  await user.selectOptions(screen.getByRole('combobox', { name: /Variant/ }), '1');
  expect(await screen.findByText(/This variant is bookable/)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Enquiry form' })).toBeNull();
  expect(mocks.bookingForm).toHaveBeenCalledWith(30, undefined);
});

it('new services and variants explain the pricing mode without asking for prices or duplicate content', async () => {
  mocks.detail.mockResolvedValue(detail);
  render(<MemoryRouter initialEntries={['/service/master/new?category_id=1']}><Routes><Route path="/service/master/new" element={<ServiceMasterEditor />} /></Routes></MemoryRouter>);
  const mode = await screen.findByRole('combobox', { name: /Default pricing mode/ }) as HTMLSelectElement;
  expect(mode.value).toBe('fixed_price');
  expect(screen.getByText(/Customer can book and pay online/)).toBeTruthy();
  await userEvent.setup().selectOptions(mode, 'enquiry_only');
  expect(screen.getByText(/Customer submits requirements for a quotation/)).toBeTruthy();
  expect(screen.queryByRole('spinbutton', { name: /price/i })).toBeNull();
});

it('shows field-level pricing errors and only the single server-calculated preview', async () => {
  const user = userEvent.setup();
  mocks.detail.mockResolvedValue({ ...detail, variants: [fixed] });
  open('section=pricing&variant_id=1');

  const sellingPrice = await screen.findByRole('spinbutton', { name: /Selling price/ });
  expect(screen.getByRole('group', { name: 'Service Pricing' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'GST Configuration' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Reward Rules' })).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Pricing preview' })).toBeTruthy();
  expect(await screen.findByText('Regular payable')).toBeTruthy();
  expect(screen.queryByText('Customer See Now')).toBeNull();

  await user.clear(screen.getByRole('spinbutton', { name: /MRP \(₹\)/ }));
  await user.type(screen.getByRole('spinbutton', { name: /MRP \(₹\)/ }), '100');
  await user.clear(sellingPrice);
  await user.type(sellingPrice, '300');
  await user.click(screen.getByRole('radio', { name: 'GST Included' }));
  await vi.waitFor(() => expect(mocks.preview).toHaveBeenCalledWith(
    expect.objectContaining({ price: '300', approved_mrp: '100', price_includes_gst: 1 }),
    expect.any(AbortSignal),
  ));
  expect(await screen.findByText(/MRP cannot be lower than the regular payable ₹300.00/)).toBeTruthy();
  expect(screen.queryByText(/MRP cannot be lower than the regular payable ₹1,178.82/)).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(mocks.patch).not.toHaveBeenCalled();
  expect(screen.getByText('Pricing Preview')).toBeTruthy();
});
