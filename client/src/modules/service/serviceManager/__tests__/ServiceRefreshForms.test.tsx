import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** Background refreshes must never overwrite what a manager is typing or the version they save against. */
const mocks = vi.hoisted(() => ({ detail: vi.fn(), patch: vi.fn(), content: vi.fn(), save: vi.fn(), noInterceptor: { use: () => 0, eject: () => {} } }));
vi.mock('../../../../common/api/api', () => ({ api: { patch: mocks.patch, post: vi.fn(), interceptors: { request: mocks.noInterceptor, response: mocks.noInterceptor } } }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  getMasterService: mocks.detail, masterCategories: async () => [{ id: 1, name: 'Tax Filing', service_scope: 'in_house', status: 1 }],
  getRewardRuleCapability: async () => ({ can_configure: false }), getServiceContent: mocks.content, saveServiceContent: mocks.save,
}));
import { ServiceRefreshScope } from '../shared/ServiceRefreshScope';
import ServiceMasterEditor from '../master/ServiceMasterEditor';
import ServiceContentTab from '../master/ServiceContentTab';
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

const detail = (version: string, name: string) => ({ service: { id: 21, version, name, category_id: 1, pricing_mode: 'legacy', publication_status: 'draft' }, variants: [], enquiry_fields: [], enquiry_version: 'e1', order_count: 0 });
function mount(ui: React.ReactNode) {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><ServiceRefreshScope userId={7}><MemoryRouter initialEntries={['/service/master/21?section=basic']}><Routes><Route path="/service/master/:serviceId" element={ui} /></Routes></MemoryRouter></ServiceRefreshScope></QueryClientProvider>);
  return client;
}
const nameInput = () => screen.getByRole('textbox', { name: 'Service name' }) as HTMLInputElement;

it('a clean form shows the refreshed service; a dirty form keeps its values and its version', async () => {
  const user = userEvent.setup();
  mocks.detail.mockResolvedValue(detail('v1', 'Tax filing'));
  const client = mount(<ServiceMasterEditor />);
  await screen.findByDisplayValue('Tax filing');

  // Another manager renames the service: with no unsaved edits, the form follows.
  mocks.detail.mockResolvedValue(detail('v2', 'Tax filing (updated)'));
  await act(() => client.invalidateQueries());
  await screen.findByDisplayValue('Tax filing (updated)');

  // Now the manager edits; a further change elsewhere must not touch their input.
  await user.clear(nameInput()); await user.type(nameInput(), 'My new name');
  mocks.detail.mockResolvedValue(detail('v3', 'Changed by someone else'));
  await act(() => client.invalidateQueries());
  expect(await screen.findByText('This service has been updated elsewhere. Review the latest version before saving.')).toBeTruthy();
  expect(nameInput().value).toBe('My new name');

  // Saving sends the version the manager started from, so the server's conflict check applies.
  mocks.patch.mockRejectedValue(Object.assign(new Error('conflict'), { isAxiosError: true, response: { status: 409, data: { message: 'This service was changed by someone else. Reload and try again.' } } }));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect((mocks.patch.mock.calls[0][1] as FormData).get('version')).toBe('v2');
  expect(await screen.findByText('This service was changed by someone else. Reload and try again.')).toBeTruthy();
  expect(screen.queryByText('Service details saved.')).toBeNull();
  expect(nameInput().value).toBe('My new name');

  // Reviewing is deliberate and confirmed; it then shows the latest saved version.
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await user.click(screen.getByRole('button', { name: 'Review latest version' }));
  await screen.findByDisplayValue('Changed by someone else');
  expect(screen.queryByText(/updated elsewhere/)).toBeNull();
});

const content = (description: string, faq: string) => {
  const common = { description: { text: description }, included: { features: [], details: [] }, journey: { title: '', steps: [] }, important: { when_required: null, paragraphs: [] }, faq: { title: 'FAQ', items: [{ question: faq, answer: 'Yes' }] } };
  const sources = { description: 'inherited', included: 'inherited', journey: 'inherited', important: 'inherited', faq: 'custom' };
  return { schema_ready: true, service: { id: 21, name: 'ITR' }, variants: [{ id: 11, name: 'Salaried', title: 'Salaried', short_description: '', status: 1 }],
    common: { value: common, configured: { description: true, included: false, journey: false, important: false, faq: true } },
    by_variant: { 11: { sources, effective: { ...common, faq: { title: 'FAQ', items: [{ question: 'Custom question', answer: 'Only here' }] } }, custom: { description: null, included: null, journey: null, important: null, faq: { title: 'FAQ', items: [{ question: 'Custom question', answer: 'Only here' }] } }, documents: [] } } };
};

it('common content refreshes inherited previews, keeps custom variant content and never replaces an unsaved section', async () => {
  mocks.content.mockResolvedValue(content('Old description', 'Old common question'));
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><ServiceRefreshScope userId={7}><ServiceContentTab serviceId={21} onOpenDocuments={vi.fn()} /></ServiceRefreshScope></QueryClientProvider>);
  const description = await screen.findByLabelText('Description shown on the service page') as HTMLTextAreaElement;
  fireEvent.change(description, { target: { value: 'My unsaved description' } });

  mocks.content.mockResolvedValue(content('Description changed elsewhere', 'New common question'));
  await act(() => client.invalidateQueries());
  // The section being edited keeps the typed text and explains what happened...
  expect(await screen.findByText('Description has been updated elsewhere. Review the latest version before saving.')).toBeTruthy();
  expect((screen.getByLabelText('Description shown on the service page') as HTMLTextAreaElement).value).toBe('My unsaved description');
  // ...while sections without edits show the refreshed common content.
  expect(await screen.findByDisplayValue('New common question')).toBeTruthy();

  // The variant's own FAQ is unchanged; its preview resolves inherited sections from the new common content.
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.change(screen.getByLabelText('Edit Content For'), { target: { value: '11' } });
  expect(screen.getAllByText('Description changed elsewhere').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Custom question').length).toBeGreaterThan(0);
  expect(screen.queryByText('New common question')).toBeNull();
});
