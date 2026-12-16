import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), reset: vi.fn() }));
vi.mock('../master/masterApi', async importOriginal => ({ ...await importOriginal<typeof import('../master/masterApi')>(), getServiceContent: mocks.get, saveServiceContent: mocks.save, resetServiceContent: mocks.reset }));
import ServiceContentTab from '../master/ServiceContentTab';
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

const journey = { title: 'How it works', steps: [{ title: 'Share details', text: 'Tell us about your income.' }] };
const common = {
  description: { text: 'File your return with a CA.' },
  included: { features: ['Salary income'], details: [] },
  journey,
  important: { when_required: null, paragraphs: [] },
  faq: { title: 'FAQ', items: [{ question: 'Who should file?', answer: 'Anyone with taxable income.' }] },
};
const sources = (over = {}) => ({ description: 'inherited', included: 'inherited', journey: 'inherited', important: 'not_configured', faq: 'inherited', ...over });
const content = (schemaReady = true) => ({
  schema_ready: schemaReady,
  service: { id: 5, name: 'ITR filing' },
  variants: [{ id: 11, name: 'Salaried', title: 'Salaried', short_description: '', status: 1 }, { id: 12, name: 'Business', title: 'Business', short_description: 'For owners', status: 1 }],
  common: { value: common, configured: { description: true, included: true, journey: true, important: false, faq: true } },
  by_variant: {
    11: { sources: sources(), effective: common, custom: { description: null, included: null, journey: null, important: null, faq: null }, documents: [{ document_key: 'pan', document_name: 'PAN card', requirement: 'mandatory', requirement_type: 'mandatory', condition_note: null }] },
    12: {
      sources: sources({ included: 'custom' }),
      effective: { ...common, included: { features: ['Business income'], details: [] } },
      custom: { description: null, included: { features: ['Business income'], details: [] }, journey: null, important: null, faq: null },
      documents: [{ document_key: 'pan', document_name: 'PAN card', requirement: 'mandatory', requirement_type: 'mandatory', condition_note: null }, { document_key: 'gst', document_name: 'GST certificate', requirement: 'mandatory', requirement_type: 'mandatory', condition_note: null }],
    },
  },
});
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('article') as HTMLElement;
const editFor = (value: string) => fireEvent.change(screen.getByLabelText('Edit Content For'), { target: { value } });

it('common content: saves once for the service, shows how many variants use it and what is not configured', async () => {
  mocks.get.mockResolvedValue(content()); mocks.save.mockResolvedValue({});
  render(<ServiceContentTab serviceId={5} onOpenDocuments={vi.fn()} />);
  await screen.findByText('Service page content');
  expect(card("What's included").textContent).toContain('Used by 1 of 2 variants');
  expect(card('Important information').textContent).toContain('Content Not Configured');
  fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
  fireEvent.change(screen.getByLabelText('Step 2 title'), { target: { value: 'Expert files' } });
  fireEvent.click(card('How it works').querySelector('footer button') as HTMLElement);
  await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledWith(5, 'journey', { scope: 'common', value: { title: 'How it works', steps: [journey.steps[0], { title: 'Expert files', text: '' }] } }));
});

it('variant: inherited sections show common content read-only; customising saves for that variant only', async () => {
  mocks.get.mockResolvedValue(content()); mocks.save.mockResolvedValue({});
  render(<ServiceContentTab serviceId={5} onOpenDocuments={vi.fn()} />);
  await screen.findByText('Service page content');
  editFor('11');
  const journeyCard = card('How it works');
  expect(journeyCard.textContent).toContain('Inherited from Service');
  expect(journeyCard.querySelector('input[aria-label="Step 1 title"]')).toBeNull();
  fireEvent.click(screen.getAllByRole('radio', { name: 'Customize for This Variant' })[2]); // description, included, journey
  fireEvent.change(screen.getByLabelText('Step 1 title'), { target: { value: 'Upload Form 16' } });
  fireEvent.click(card('How it works').querySelector('footer button') as HTMLElement);
  await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledWith(5, 'journey', { scope: 11, value: { title: 'How it works', steps: [{ title: 'Upload Form 16', text: 'Tell us about your income.' }] } }));
});

it('variant: custom section can be reset to common content after confirmation; preview shows resolved content and documents', async () => {
  mocks.get.mockResolvedValue(content()); mocks.reset.mockResolvedValue({});
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<ServiceContentTab serviceId={5} onOpenDocuments={vi.fn()} />);
  await screen.findByText('Service page content');
  editFor('12');
  expect(card("What's included").textContent).toContain('Custom for This Variant');
  const preview = screen.getByRole('article', { name: 'Customer preview' });
  expect(preview.textContent).toContain('Business income');
  expect(preview.textContent).toContain('GST certificate');
  expect(preview.textContent).not.toContain('Salary income');
  fireEvent.click(screen.getByRole('button', { name: 'Reset to Common Content' }));
  expect(mocks.reset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Reset to Common Content' }));
  await vi.waitFor(() => expect(mocks.reset).toHaveBeenCalledWith(5, 'included', 12));
  expect(confirm).toHaveBeenCalledTimes(2);
});

it('saving is disabled until the migration is applied; documents open the Documents tab', async () => {
  mocks.get.mockResolvedValue(content(false));
  const openDocuments = vi.fn();
  render(<ServiceContentTab serviceId={5} onOpenDocuments={openDocuments} />);
  expect((await screen.findByRole('alert')).textContent).toContain('20261212_02');
  expect((card('FAQs').querySelector('footer button') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Add or edit required documents' }));
  expect(openDocuments).toHaveBeenCalled();
});
