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

test('shoppable pages require brand and banner artwork and preserve selected products', () => {
  const image = 'https://cdn.rewardplanners.com/public/festivals/winter.webp';
  const sections = ['brand','banner','grid'].map(layout=>({...section,layout,image}));
  const page = present(validateCollection({...body,pageType:'promotion',sections}));
  assert.equal(page.pageType,'promotion');
  assert.deepEqual(page.sections.map(s=>s.layout),['brand','banner','grid']);
  assert.deepEqual(page.sections[0].ids,[4,3]);
  for(const layout of ['brand','banner']) {
    assert.throws(()=>validateCollection({...body,sections:[{...section,layout}]}),{status:400});
  }
});

test('posters and CMS links resolve to the same collection with the right module',()=>{
  const { contentNavigation, campaignNavigation } = require('../utils/contentNavigation');
  const url='rewardplanners://festival/7';
  for (const module of ['product','service']) {
    const expected={destination:'collection_page',targetId:7,module};
    assert.deepEqual(contentNavigation({module,redirect_link:url}),expected);
    assert.deepEqual(campaignNavigation({module,redirect_type:'external_url',redirect_url:url}),expected);
  }
  assert.equal(contentNavigation({redirect_link:url+'?invalid'}),null);
});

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
