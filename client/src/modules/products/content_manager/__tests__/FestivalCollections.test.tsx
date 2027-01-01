import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import FestivalCollections from '../component/FestivalCollections';

const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: mocks }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('keeps offer pages separate and saves a brand shortcut without featuring it on home', async () => {
  mocks.get.mockResolvedValue({ data: { data: [] } });
  mocks.post.mockResolvedValue({ data: { data: { id: 15 } } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FestivalCollections module="product" pageType="promotion" />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText('Create offer page'));
  fireEvent.change(screen.getByLabelText('Collection title'), {target:{value:'Christmas shop'}});
  fireEvent.change(screen.getByLabelText('Layout'), {target:{value:'brand'}});
  fireEvent.click(screen.getByText('Save draft'));
  await waitFor(()=>expect(mocks.post).toHaveBeenCalledWith('/content/festivals',expect.objectContaining({
    pageType:'promotion',title:'Christmas shop',home:false,sections:[expect.objectContaining({layout:'brand'})],
  })));
});

it.each(['product', 'service'] as const)(
  'creates an unpublished %s collection with a category',
  async (module) => {
    mocks.get.mockResolvedValue({ data: { data: [] } });
    mocks.post.mockResolvedValue({ data: { data: { id: 15 } } });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FestivalCollections module={module} />
      </QueryClientProvider>
    );
    fireEvent.click(await screen.findByText('Create collection'));
    fireEvent.change(screen.getByLabelText('Collection title'), { target: { value: 'New Year' } });
    fireEvent.change(screen.getByLabelText('Layout'), { target: { value: 'category' } });
    fireEvent.click(screen.getByText('Save draft'));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(
        '/content/festivals',
        expect.objectContaining({
          title: 'New Year',
          module,
          published: false,
          sections: [expect.objectContaining({ layout: 'category', ids: [] })],
        })
      )
    );
  }
);
