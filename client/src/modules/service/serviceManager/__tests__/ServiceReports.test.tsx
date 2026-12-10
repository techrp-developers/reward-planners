import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const mockApi = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: mockApi }));
import ServiceReportsPage from '../reports/pages/ServiceReportsPage';
const summary = { metrics: { orders: 4, completed_orders: 1, revenue: '125.50' }, performance: [{ status: 'completed', total: 1 }], trend: [{ month: '2026-11', amount: '125.50' }], top: [{ id: 1, name: 'Passport', completed_orders: 1, amount: '125.50' }], definitions: { revenue: 'Paid completed value', coins: 'Wallet credits', dates: 'UTC creation dates' } };
const response = { data: { success: true, data: summary } };
afterEach(() => { cleanup(); mockApi.get.mockReset(); });
const mount = () => render(<MemoryRouter><ServiceReportsPage /></MemoryRouter>);
it('renders report totals and top services without dashboard shortcuts', async () => {
  mockApi.get.mockResolvedValue(response); mount();
  const totals = await screen.findByRole('region', { name: 'Report totals' });
  expect(within(totals).getByText('25.0%')).toBeTruthy();
  expect(screen.getByText('Passport')).toBeTruthy();
  expect(screen.queryByText('Manage your workspace')).toBeNull();
});
it('applies the complete date range and clears it with All time', async () => {
  mockApi.get.mockResolvedValue(response); mount();
  await screen.findByRole('region', { name: 'Report totals' });
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-28' } });
  expect(mockApi.get).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await vi.waitFor(() => expect(mockApi.get).toHaveBeenLastCalledWith('/v1/service-manager/dashboard/summary', { params: { from: '2026-11-01', to: '2026-11-28' } }));
  fireEvent.click(screen.getByRole('button', { name: 'All time' }));
  await vi.waitFor(() => expect(mockApi.get).toHaveBeenLastCalledWith('/v1/service-manager/dashboard/summary', { params: { from: undefined, to: undefined } }));
});
it('shows a retryable error instead of reporting zero revenue on request failure', async () => {
  mockApi.get.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(response); mount();
  await screen.findByRole('alert');
  expect(screen.queryByRole('region', { name: 'Report totals' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('region', { name: 'Report totals' })).toBeTruthy();
});
