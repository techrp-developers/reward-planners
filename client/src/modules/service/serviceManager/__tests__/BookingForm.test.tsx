import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), action: vi.fn(), versions: vi.fn(), restore: vi.fn(), rules: vi.fn() }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  getBookingForm: mocks.get, saveBookingFormDraft: mocks.save, bookingFormAction: mocks.action,
  bookingFormVersions: mocks.versions, restoreBookingForm: mocks.restore, saveDocumentRules: mocks.rules,
}));
import BookingFormTab from '../master/BookingFormTab';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const field = { key: 'income_source', label: 'Main income source', input_type: 'radio', placeholder: null, help_text: null, options: [{ value: 'salary', label: 'Salary' }, { value: 'business', label: 'Business' }], is_required: true, visible_when: null, required_when: null, validation: {}, prefill: null, variant_ids: null, sort_order: 0, is_active: true };
const config = (extra = {}) => ({
  service: { id: 13, name: 'Income Tax Return Filing', pricing_mode: 'legacy', publication_status: 'published' },
  variants: [{ id: 1, title: 'Salaried', variant_name: 'Salaried', variant_code: 'IT001', status: 1, pricing_mode: null }, { id: 2, title: 'Business', variant_name: 'Business', variant_code: 'IT002', status: 1, pricing_mode: null }],
  input_types: ['text', 'number', 'email', 'mobile', 'date', 'dropdown', 'radio', 'checkbox', 'textarea'], rule_ops: ['equals', 'not_equals', 'in', 'not_in', 'filled', 'empty'],
  formats: ['pincode', 'pan', 'gstin', 'vehicle_number'], prefill: ['name', 'mobile', 'email'], address_requirements: ['billing', 'service_location'],
  published: { id: 5, version_no: 1, state: 'published', definition: { fields: [field], settings: { address_requirement: 'billing', allow_someone_else: true } }, note: 'First', updated_at: '2026-12-03T05:00:00Z', published_at: '2026-12-03T05:00:00Z', token: '1' },
  draft: null, documents: [{ id: 38, document_name: 'Aadhaar card', document_key: 'aadhaar_card', requirement_type: 'mandatory', is_mandatory: 1, condition_note: null, condition_rule: null, applies_to_variant_ids: null, instructions: null, is_expirable: 0, requires_document_number: 0, number_label: null }],
  orders_with_snapshot: 4, enquiry_only: false, ...extra,
});

it('adds a field to a draft and shows every server validation error without publishing', async () => {
  mocks.get.mockResolvedValue(config());
  mocks.save.mockRejectedValue({ isAxiosError: true, response: { data: { message: 'Field 2: a label is required.', errors: ['Field 2: a label is required.', 'Field 2: the field key must start with a letter.'], warnings: [] } } });
  render(<BookingFormTab serviceId={13} />);
  await screen.findByText(/Published version 1/);
  expect(screen.getByText(/4 order\(s\) have booking details frozen/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Add field/ }));
  expect(screen.getByText(/unsaved changes/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Enter the question customers will see.')).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.change(screen.getAllByLabelText(/Question/)[1], { target: { value: 'Preferred application type' } });
  fireEvent.change(screen.getAllByLabelText(/Answer type/)[1], { target: { value: 'dropdown' } });
  fireEvent.click(screen.getAllByRole('radio', { name: 'Optional' })[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Add at least two options, one per line.')).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.change(screen.getAllByLabelText(/Options, one per line/)[1], { target: { value: 'Salary\nSalary' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Each option must be different.')).toBeTruthy();
  fireEvent.change(screen.getAllByLabelText(/Options, one per line/)[1], { target: { value: 'Salary\nBusiness' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Field 2: the field key must start with a letter.')).toBeTruthy();
  expect(mocks.save.mock.calls[0][0]).toBe(13);
  expect(mocks.save.mock.calls[0][1].definition.fields).toHaveLength(2);
  expect(mocks.action).not.toHaveBeenCalled();
});

it('publishes the draft with an automatic audit reason and the current concurrency token', async () => {
  const draft = { ...config().published, id: 6, version_no: null, state: 'draft', token: 'draft-token' };
  mocks.get.mockResolvedValue(config({ draft }));
  mocks.action.mockResolvedValue({ version_no: 2, warnings: [] });
  render(<BookingFormTab serviceId={13} />);
  const publish = await screen.findByRole('button', { name: 'Publish booking form' }) as HTMLButtonElement;
  expect(publish.disabled).toBe(false);
  expect(screen.queryByLabelText(/Change reason/)).toBeNull();
  fireEvent.click(publish);
  await vi.waitFor(() => expect(mocks.action).toHaveBeenCalledWith(13, 'publish', { reason: 'Booking form updated from Service dashboard', token: 'draft-token' }));
  expect(await screen.findByText(/Version 2 published/)).toBeTruthy();
});

it('explains that enquiry-only services keep using the enquiry form', async () => {
  mocks.get.mockResolvedValue(config({ enquiry_only: true, published: null }));
  render(<BookingFormTab serviceId={30} />);
  expect(await screen.findByText(/enquiry-only, so customers use the Enquiry form/)).toBeTruthy();
  expect(screen.getByText(/Not published: customers are asked only for applicant details/)).toBeTruthy();
});
