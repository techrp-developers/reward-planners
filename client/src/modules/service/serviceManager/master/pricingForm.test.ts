import { expect, test } from 'vitest';
import type { ServiceDetail, Variant } from './masterApi';
import { initialPricing, priceLabel, pricingBody, validatePricing } from './pricingForm';

test('fixed fees can be set and removed without rewriting unrelated fees', () => {
  const initial = initialPricing({ price: '1000', govt_fee_type: 'fixed', govt_fee: '75.50' } as Variant,
    { gst_rate: null } as ServiceDetail['service']);
  const context = { initial, mode: 'fixed_price', pricingMode: 'fixed_price', version: '1',
    serviceGstRate: null, live: false, mrpSupported: true, capability: null } as const;
  expect(initial.govt_fee).toBe('75.5');
  expect(pricingBody(initial, context)).not.toHaveProperty('govt_fee');
  expect(pricingBody({ ...initial, govt_fee: '125.25' }, context)).toMatchObject({ govt_fee_type: 'fixed', govt_fee: '125.25' });
  for (const govt_fee of ['', '0']) {
    expect(pricingBody({ ...initial, govt_fee }, context)).toMatchObject({ govt_fee_type: 'none', govt_fee: null });
  }
  for (const govt_fee of ['-1', '1.001']) {
    expect(validatePricing({ ...initial, govt_fee }, context).govt_fee).toBeTruthy();
  }
  expect(priceLabel('fixed_price', 'extra')).toBe('MRP excl. GST ₹');
  expect(priceLabel('legacy', 'extra')).toContain('GST included');
});
