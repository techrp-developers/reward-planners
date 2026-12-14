import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Required documents: any authorised Service Manager saves and publishes directly (no approval step). */
const mocks = vi.hoisted(() => ({ config: vi.fn(), save: vi.fn(), action: vi.fn() }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  getDocumentConfig: mocks.config, saveDocumentDraft: mocks.save, documentAction: mocks.action,
}));
import DocumentsTab from '../master/DocumentsTab';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const pan = { document_key: 'pan_card', document_name: 'PAN card', document_type: null, subject: 'applicant', requirement_type: 'mandatory', condition_rule: null, condition_note: null,
  applies_to_variant_ids: null, instructions: null, requires_document_number: false, number_label: null, is_expirable: false, sort_order: 1 };
const config = (draft: unknown) => ({
  service: { id: 24, name: 'PAN', publication_status: 'draft' }, variants: [{ id: 1, title: 'New PAN', variant_code: null, status: 1 }],
  condition_fields: [], rule_ops: [], live: { version_no: null, documents: [] }, draft, orders_with_frozen_requirements: 0, orders_to_freeze_on_publish: 0,
});
const draft = { id: 9, version_no: null, state: 'draft', review_state: 'editing', source: null, note: null, definition: { documents: [pan] }, updated_by_name: 'dummy test',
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
  await user.click(await screen.findByRole('button', { name: /Start a draft/ }));
  await user.type(screen.getByRole('textbox', { name: /Change note/ }), 'Added PAN');
  await user.click(screen.getByRole('button', { name: 'Publish documents' }));
  expect(mocks.save).toHaveBeenCalledWith(24, { definition: { documents: [] }, token: undefined });
  expect(mocks.action).toHaveBeenCalledWith(24, 'publish', { token: '9:2:editing', reason: 'Added PAN' });
});
