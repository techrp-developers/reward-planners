const db = require('../config/database');
const { randomUUID } = require('node:crypto');
const { getPublicUrl } = require('../utils/publicUrl');
const { moduleKey, validateCollection, present, check } = require('../utils/festivalCollection');
const { liveServiceSql } = require('../app/service/v1/utils/serviceMasterSchema');
const { attachCatalogPricing } = require('../app/service/v1/utils/catalogPricing');

const handle = (fn) => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    if (!err.status) console.error('[festival]', err.code || err.name);
    res
      .status(err.status || 500)
      .json({ success: false, message: err.status ? err.message : 'Could not load or save the collection.' });
  }
};

const order = ' ORDER BY priority DESC, starts DESC, id DESC';
exports.list = handle(async (req) => {
  const [rows] = await db.query('SELECT * FROM festival_collections WHERE module=?' + order, [
    moduleKey(req.query.module),
  ]);
  return rows.map((row) => present(row, true));
});

exports.save = handle(async (req) => {
  const data = validateCollection(req.body);
  if (data.published) {
    for (const categories of [true, false]) {
      const ids = [
        ...new Set(
          data.config.sections
            .filter((s) => s.visible && (s.layout === 'category') === categories)
            .flatMap((s) => s.ids)
        ),
      ];
      if (!ids.length) continue;
      const sql =
        data.module === 'product'
          ? categories
            ? 'SELECT category_id FROM categories WHERE category_id IN (?)'
            : 'SELECT product_id FROM eproducts WHERE is_deleted=0 AND product_id IN (?)'
          : categories
          ? 'SELECT id FROM service_categories WHERE status=1 AND id IN (?)'
          : `SELECT s.id FROM services s WHERE s.id IN (?) AND ${await liveServiceSql(db, 's')}`;
      const [matched] = await db.query(sql, [ids]);
      check(
        matched.length === ids.length,
        'Some selections are unavailable. Review the catalogue before publishing.'
      );
    }
  }
  const fields = [
    data.published,
    data.starts,
    data.ends,
    data.priority,
    JSON.stringify(data.config),
    data.module,
  ];
  let id = Number(req.params.id);
  if (req.params.id) {
    check(
      Number.isSafeInteger(id) && id > 0 && Number.isInteger(data.revision),
      'Invalid collection version.'
    );
    const [result] = await db.execute(
      'UPDATE festival_collections SET published=?, starts=?, ends=?, priority=?, config=?, revision=revision+1 WHERE module=? AND id=? AND revision=?',
      [...fields, id, data.revision]
    );
    if (!result.affectedRows)
      throw Object.assign(new Error('Collection changed elsewhere. Reload before editing.'), { status: 409 });
  } else {
    const [result] = await db.execute(
      'INSERT INTO festival_collections (published,starts,ends,priority,config,module) VALUES (?,?,?,?,?,?)',
      fields
    );
    id = result.insertId;
  }
  return { id };
});

exports.artwork = handle(async (req) => {
  check(req.file?.buffer, 'Choose an image.');
  const sharp = require('sharp');
  const input = sharp(req.file.buffer, { limitInputPixels: 24000000 });
  const meta = await input.metadata().catch(() => null);
  check(['jpeg', 'png', 'webp'].includes(meta?.format), 'Use JPEG, PNG or WebP.');
  const buffer = await input
    .rotate()
    .resize({ width: 1440, withoutEnlargement: true })
    .webp({ quality: 86 })
    .toBuffer();
  const key = 'public/festivals/' + randomUUID() + '.webp';
  await require('../utils/r2upload').uploadToR2(buffer, key, 'image/webp');
  return { url: getPublicUrl(key) };
});

exports.active = handle(async (req) => {
  const now = Date.now();
  const module = moduleKey(req.params.module);
  const id = Number(req.params.id);
  if (req.params.id) check(Number.isSafeInteger(id) && id > 0, 'Invalid collection.');
  const [rows] = await db.query(
    'SELECT * FROM festival_collections WHERE module=? AND published=1 AND starts<=? AND ends>?' +
      (id ? ' AND id=?' : '') +
      order,
    [module, now, now, ...(id ? [id] : [])]
  );
  if (!id)
    return rows
      .map((row) => present(row))
      .filter((row) => row.home)
      .map((row) => ({
        ...row,
        sections: row.sections.slice(0, 3),
      }));
  if (!rows.length) throw Object.assign(new Error('This festival is no longer available.'), { status: 404 });
  const collection = present(rows[0]);
  if (module === 'service') {
    const ids = [...new Set(collection.sections.flatMap((s) => (s.layout === 'category' ? [] : s.ids)))];
    const [services] = ids.length
      ? await db.query(
          `SELECT s.id, s.name, s.service_image FROM services s WHERE s.id IN (?) AND ${await liveServiceSql(
            db,
            's'
          )}`,
          [ids]
        )
      : [[]];
    await attachCatalogPricing(services, { serviceKey: 'id' });
    collection.services = services.map((s) => ({
      id: s.id,
      title: s.name,
      image: getPublicUrl(s.service_image),
      price: s.starting_price ?? null,
      from: Boolean(s.is_starting_price),
      enquiry: Boolean(s.enquiry_only),
    }));
  }
  return collection;
});
