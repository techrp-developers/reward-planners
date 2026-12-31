const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateCollection, present } = require('../utils/festivalCollection');
const section = { title: 'Deals', image: '', ids: [4, 3, 4], layout: 'rail', visible: true };
const body = {
  module: 'product',
  title: 'Festival',
  subtitle: '',
  starts: 1,
  ends: 3,
  priority: 2,
  published: true,
  home: true,
  background: '#321123',
  accent: '#FFDDEE',
  image: '',
  sections: [section],
};

test('preserves order and hides disabled selections on mobile', () => {
  const value = validateCollection({ ...body, sections: [section, { ...section, visible: false }] });
  assert.deepEqual(
    present(value).sections.map((s) => s.ids),
    [[4, 3]]
  );
  assert.equal(present(value, true).sections.length, 2);
});
test('incomplete drafts are private until ready to publish', () => {
  assert.doesNotThrow(() => validateCollection({ ...body, published: false, sections: [] }));
  for (const patch of [
    { sections: [] },
    { starts: 3 },
    { module: 'bus' },
    { priority: -1 },
    { image: 'bad' },
    { sections: [{ ...section, ids: [] }] },
    { sections: [{ ...section, layout: 'category' }] },
  ]) {
    assert.throws(() => validateCollection({ ...body, ...patch }), { status: 400 });
  }
});
test('service view all remains within the mobile listing limit', () => {
  assert.throws(
    () =>
      validateCollection({
        ...body,
        module: 'service',
        sections: [{ ...section, ids: Array.from({ length: 31 }, (_, i) => i + 1) }],
      }),
    /30 services/
  );
});
