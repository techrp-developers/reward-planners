const check = (ok, message) => {
  if (!ok) throw Object.assign(new Error(message), { status: 400 });
};

function moduleKey(value) {
  check(['product', 'service'].includes(value), 'Choose Products or Services.');
  return value;
}

function validateCollection(body) {
  check(body && typeof body === 'object', 'Missing collection.');
  const module = moduleKey(body.module);
  const { starts, ends, priority, published, revision } = body;
  check(
    [starts, ends].every((n) => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000) && starts < ends,
    'Choose an end time after the start.'
  );
  check(Number.isInteger(priority) && priority >= 0 && priority <= 999, 'Priority must be 0 to 999.');
  check(typeof published === 'boolean', 'Select a publication status.');
  const text = (value, max, required = false) => {
    check(
      typeof value === 'string' && value.trim().length <= max && (!required || value.trim()),
      'Check the titles and text lengths.'
    );
    return value.trim();
  };
  const image = (value) => {
    check(
      typeof value === 'string' &&
        (value === '' || /^https:\/\/cdn\.rewardplanners\.com\/public\/festivals\/[\w-]+\.webp$/.test(value)),
      'Upload collection artwork first.'
    );
    return value;
  };
  const color = (value) => {
    check(typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value), 'Choose a valid theme colour.');
    return value;
  };
  check(Array.isArray(body.sections) && body.sections.length <= 12, 'Use up to 12 sections.');
  const pageType = body.pageType ?? 'festival';
  check(['festival', 'promotion'].includes(pageType), 'Choose a collection type.');
  const selected = new Set();
  const sections = body.sections.map((section) => {
    check(section && ['grid', 'rail', 'category', 'brand', 'banner'].includes(section.layout), 'Invalid section layout.');
    const { layout, visible } = section;
    check(
      typeof visible === 'boolean' &&
        Array.isArray(section.ids) &&
        section.ids.length <= 100 &&
        section.ids.every((n) => Number.isSafeInteger(n) && n > 0),
      'Choose valid items.'
    );
    const ids = [...new Set(section.ids)];
    check(!published || !visible || !['banner','brand'].includes(layout) || section.image,
      'Upload artwork for each visible banner and brand logo.');
    check(module !== 'service' || ids.length <= 30, 'Choose up to 30 services per section.');
    check(layout !== 'category' || ids.length <= 1, 'Choose one category.');
    check(!published || !visible || ids.length, 'Select items for each visible section.');
    if (layout !== 'category') ids.forEach((id) => selected.add(id));
    return { title: text(section.title, 60, true), image: image(section.image), layout, visible, ids };
  });
  check(selected.size <= 100, 'Choose at most 100 distinct items per collection.');
  check(!published || sections.some((s) => s.visible && s.ids.length), 'Add at least one visible section.');
  const config = {
    pageType,
    title: text(body.title, 60, true),
    subtitle: text(body.subtitle, 90),
    image: image(body.image),
    background: color(body.background),
    accent: color(body.accent),
    countdown: body.countdown === true,
    home: body.home === true,
    sections,
  };
  return { module, starts, ends, priority, published, revision, config };
}

function present(row, admin = false) {
  const { config, ...fields } = row;
  const data = typeof config === 'string' ? JSON.parse(config) : config;
  return {
    ...fields,
    ...data,
    published: Boolean(row.published),
    sections: admin ? data.sections : data.sections.filter((s) => s.visible),
  };
}

module.exports = { moduleKey, validateCollection, present, check };
