import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ config: vi.fn(), save: vi.fn(), preview: vi.fn() }));
vi.mock('../home/homeApi', async importOriginal => ({
  ...await importOriginal<typeof import('../home/homeApi')>(),
  getHomeConfig: mocks.config, saveHomeDraft: mocks.save, previewHome: mocks.preview,
}));
import HomeScreenPage from '../home/HomeScreenPage';
afterEach(() => { cleanup(); vi.clearAllMocks(); });
// jsdom has no <dialog> modal API; the drawers call showModal()/close().
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };

const def = (label: string, renderer: string, extra = {}) => ({ label, renderer, placement: 'home', item_types: ['service'], sources: ['manual'], max_items: 12, ...extra });
const snapshot = { sections: [
  { section_key: 'quick_services', title: 'Quick Picks', is_active: 1, sort_order: 0, source_type: 'manual', show_see_all: 0, items: [{ item_type: 'service', service_id: 2, is_active: 1 }] },
  { section_key: 'popular_services', title: 'Most Booked', is_active: 1, sort_order: 1, source_type: 'manual', show_see_all: 0, items: [] },
] };
const config = { registry: { quick_services: def('Quick Picks', 'quick_picks_grid', { legacy: true }), popular_services: def('Most Booked Services', 'service_offer_cards', { legacy: true }) }, destinations: [], order_statuses: [],
  published: { id: 1, version_no: 3, published_at: '2026-12-02T07:00:00Z', snapshot }, draft: null, labels: { 'service:2': { name: 'Aadhaar Update', live: true } } };
const mount = (tab: string) => render(<MemoryRouter initialEntries={[`/service/home/${tab}`]}><Routes><Route path="/service/home/:tab" element={<HomeScreenPage />} /></Routes></MemoryRouter>);

it('reorders sections into a draft with the accessible move buttons and saves the new order', async () => {
  mocks.config.mockResolvedValue(config);
  mocks.save.mockImplementation(async (next: typeof snapshot) => ({ id: 9, token: 't', snapshot: next }));
  mount('layout');
  await screen.findByText('Most Booked');
  expect((screen.getByRole('button', { name: 'Publish changes' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Move Most Booked up' }));
  expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Save draft/ }));
  await vi.waitFor(() => expect(mocks.save).toHaveBeenCalled());
  expect(mocks.save.mock.calls[0][0].sections.map((s: { section_key: string }) => s.section_key)).toEqual(['popular_services', 'quick_services']);
});

it('shows enquiry-only services as Enquire Now in the mobile preview, never ₹0', async () => {
  mocks.config.mockResolvedValue(config);
  mocks.preview.mockResolvedValue({ state: 'draft', version_no: null, errors: [], warnings: [], skipped: [], sections: [
    { section_key: 'popular_services', renderer: 'service_offer_cards', title: 'Most Booked', see_all: { enabled: false }, items: [
      { item_type: 'service', title: 'Succession Certificate', cta_label: 'Enquire Now', pricing: { enquiry_only: true } },
      { item_type: 'service', title: 'Rent Agreement', cta_label: 'Book Now', pricing: { enquiry_only: false, payable: '885.00', discount_percent: null } },
    ] },
  ] });
  mount('quick-picks');
  await screen.findByText('Aadhaar Update');
  fireEvent.click(screen.getByRole('button', { name: /Preview/ }));
  const panel = await screen.findByRole('complementary', { name: 'Mobile preview' });
  const enquiry = within(panel).getByText('Succession Certificate').closest('.shm-p-coupon') as HTMLElement;
  expect(enquiry.querySelector('.shm-p-coupon-tear')).toBeTruthy();
  expect(within(enquiry).getAllByText('Enquire Now').length).toBeGreaterThan(0);
  expect(within(enquiry).queryByText(/₹\s?0/)).toBeNull();
  expect(within(panel).getByText(/885/)).toBeTruthy();
});

it('lets managers edit a Most Booked card subtitle, artwork, background and CTA', async () => {
  const withItem = { ...config, published: { ...config.published, snapshot: { sections: [snapshot.sections[0], { ...snapshot.sections[1], items: [{ item_type: 'service', service_id: 2, is_active: 1 }] }] } } };
  mocks.config.mockResolvedValue(withItem);
  mount('most-booked');
  await screen.findByText('Aadhaar Update');
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }));
  const drawer = (await screen.findByText('Short subtitle')).closest('form') as HTMLElement;
  fireEvent.change(within(drawer).getByLabelText('Short subtitle'), { target: { value: 'Same-day slots' } });
  expect(within(drawer).getByLabelText(/Upload \(PNG/)).toBeTruthy();
  expect(within(drawer).getByText('Card background')).toBeTruthy();
  fireEvent.change(within(drawer).getByLabelText('Type'), { target: { value: 'gradient' } });
  expect(within(drawer).getByLabelText('Gradient start')).toBeTruthy();
  fireEvent.change(within(drawer).getByLabelText(/CTA label/), { target: { value: 'Book Slot' } });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Apply to draft' }));
  expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
});
