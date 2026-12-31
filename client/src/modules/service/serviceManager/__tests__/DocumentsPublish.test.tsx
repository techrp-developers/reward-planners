import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Required documents: any authorised Service Manager saves and publishes directly (no approval step). */
const mocks = vi.hoisted(() => ({ config: vi.fn(), save: vi.fn(), action: vi.fn(), suggestions: vi.fn(async () => [] as unknown[]) }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  getDocumentConfig: mocks.config, saveDocumentDraft: mocks.save, documentAction: mocks.action, getDocumentSuggestions: mocks.suggestions,
}));
import DocumentsTab from '../master/DocumentsTab';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const pan = { document_key: 'pan_card', document_name: 'PAN card', document_type: null, subject: 'applicant', requirement_type: 'mandatory', condition_rule: null, condition_note: null,
  applies_to_variant_ids: null, instructions: null, requires_document_number: false, number_label: null, is_expirable: false, sort_order: 1 };
const config = (draft: unknown) => ({
  service: { id: 24, name: 'PAN', publication_status: 'draft' }, variants: [{ id: 1, title: 'New PAN', variant_code: null, status: 1 }],
  condition_fields: [], rule_ops: [], live: { version_no: null, documents: [], custom_variant_ids: [] }, draft, orders_with_frozen_requirements: 0, orders_to_freeze_on_publish: 0,
});
const draft = { id: 9, version_no: null, state: 'draft', review_state: 'editing', source: null, note: null, definition: { documents: [pan], custom_variant_ids: [] }, updated_by_name: 'dummy test',
  submitted_by: null, submitted_by_name: null, submitted_at: null, approved_by_name: null, approved_at: null, published_by_name: null, published_at: null,
  updated_at: '2026-12-14T17:11:00Z', token: '9:1:editing', validation: { errors: [], warnings: [] } };

it('publishes a saved draft directly, without submit or approval', async () => {
  const user = userEvent.setup();
  mocks.config.mockResolvedValue(config(draft));
  mocks.action.mockResolvedValue({ version_no: 1 });
  render(<DocumentsTab serviceId={24} />);
  await user.click(await screen.findByRole('button', { name: 'Publish documents' }));
  expect(mocks.action).toHaveBeenCalledWith(24, 'publish', { token: '9:1:editing', reason: 'Published from Service Master' });
  expect(mocks.save).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Submit for approval|Approve|Send back/ })).toBeNull();
  expect(screen.queryByText(/approve your submission|Waiting for approval/i)).toBeNull();
  expect(await screen.findByText(/Published\. New bookings use these documents/)).toBeTruthy();
});

it('saves unsaved edits first, then publishes that draft with the optional change note', async () => {
  const user = userEvent.setup();
  mocks.config.mockResolvedValue(config(null));
  mocks.save.mockResolvedValue({ draft: { ...draft, token: '9:2:editing' }, warnings: [] });
  mocks.action.mockResolvedValue({ version_no: 1 });
  render(<DocumentsTab serviceId={24} />);
  await user.click(await screen.findByRole('button', { name: 'Add document' }));
  await user.type(screen.getByRole('combobox', { name: 'Document name' }), 'Aadhaar card');
  await user.type(screen.getByRole('textbox', { name: /Change note/ }), 'Added PAN');
  await user.click(screen.getByRole('button', { name: 'Publish documents' }));
  expect(mocks.save).toHaveBeenCalledWith(24, { definition: { documents: [expect.objectContaining({ document_name: 'Aadhaar card', document_key: 'aadhaar_card', requirement_type: 'mandatory' })], custom_variant_ids: [] }, token: undefined });
  expect(mocks.action).toHaveBeenCalledWith(24, 'publish', { token: '9:2:editing', reason: 'Added PAN' });
});

it('suggests document names used by other services and reuses their key and settings', async () => {
  const user = userEvent.setup();
  mocks.suggestions.mockResolvedValueOnce([{ document_key: 'aadhaar', document_name: 'Aadhaar card', document_type: 'identity', subject: 'applicant', instructions: 'Front and back', used_by: 3 }]);
  mocks.config.mockResolvedValue(config(null));
  mocks.save.mockResolvedValue({ draft: { ...draft, token: '9:2:editing' }, warnings: [] });
  mocks.action.mockResolvedValue({ version_no: 1 });
  const { container } = render(<DocumentsTab serviceId={24} />);
  await user.click(await screen.findByRole('button', { name: 'Add document' }));
  await vi.waitFor(() => expect(container.querySelector('datalist option[value="Aadhaar card"]')).toBeTruthy());
  expect(screen.queryByText(/Stable key/)).toBeNull();
  await user.type(screen.getByRole('combobox', { name: 'Document name' }), 'Aadhaar card');
  await user.click(screen.getByRole('button', { name: 'Publish documents' }));
  expect(mocks.save).toHaveBeenCalledWith(24, { definition: { documents: [expect.objectContaining({ document_key: 'aadhaar', document_type: 'identity', instructions: 'Front and back' })], custom_variant_ids: [] }, token: undefined });
});

it('selects a variant, customizes its list and saves it separately from common documents', async () => {
  const user = userEvent.setup();
  const serviceConfig = {
    ...config(null),
    variants: [
      { id: 1, title: 'New PAN', variant_code: null, status: 1 },
      { id: 2, title: 'Business PAN', variant_code: 'PAN-B', status: 1 },
    ],
  };
  mocks.config.mockResolvedValue(serviceConfig);
  mocks.save.mockResolvedValue({ draft: { ...draft, token: '9:2:editing' }, warnings: [] });
  render(<DocumentsTab serviceId={24} />);
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Edit Required Documents For' }), '2');
  await user.click(screen.getByRole('radio', { name: 'Customize for This Variant' }));
  await user.click(await screen.findByRole('button', { name: 'Add document' }));
  await user.type(screen.getByRole('combobox', { name: 'Document name' }), 'Business proof');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));

  expect(mocks.save).toHaveBeenCalledWith(24, {
    definition: {
      documents: [expect.objectContaining({ document_name: 'Business proof', applies_to_variant_ids: [2] })],
      custom_variant_ids: [2],
    },
    token: undefined,
  });
});

it('keeps shared documents editable across unsaved switches and isolates custom selections', async () => {
  const user = userEvent.setup();
  mocks.config.mockResolvedValue({ ...config(draft), variants: [
    { id: 1, title: 'Individual', status: 1 }, { id: 2, title: 'Business', status: 1 },
  ] });
  mocks.save.mockResolvedValue({ draft, warnings: [] });
  render(<DocumentsTab serviceId={24} />);
  const scope = await screen.findByRole('combobox', { name: 'Edit Required Documents For' });
  await user.selectOptions(scope, '2');
  await user.click(screen.getByRole('radio', { name: 'Customize for This Variant' }));
  await user.click(screen.getByRole('checkbox', { name: /PAN card/ }));
  await user.selectOptions(scope, 'common');
  await user.click(screen.getByRole('button', { name: 'Add document' }));
  await user.type(screen.getAllByRole('combobox', { name: 'Document name' })[1], 'Passport');
  await user.selectOptions(scope, '1');
  await user.click(screen.getByRole('radio', { name: 'Customize for This Variant' }));
  await user.selectOptions(scope, '2');
  expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(2);
  await user.click(screen.getByRole('checkbox', { name: /Passport/ }));
  await user.selectOptions(scope, 'common');
  expect(screen.getAllByRole('combobox', { name: 'Document name' })).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(mocks.save.mock.calls[0][1].definition.documents).toEqual([
    expect.objectContaining({ is_common: true, applies_to_variant_ids: [1] }),
    expect.objectContaining({ is_common: true, applies_to_variant_ids: [1, 2] }),
  ]);
});
