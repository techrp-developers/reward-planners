const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const XLSX = require('xlsx');

/** Bulk upload commit on a disposable copy of the local schema (dropped afterwards). */
const enabled = process.env.SERVICE_MASTER_DB_TEST === 'true';
const server = path.resolve(__dirname, '../../../..');
const fileEnv = enabled ? require('dotenv').parse(fs.readFileSync(path.join(server, '.env'))) : {};
const source = fileEnv.DB_NAME || 'rewardplanners_db';
const schema = `rp_test_bulk_${crypto.randomBytes(4).toString('hex')}`;
if (enabled) process.env.DB_NAME = schema;

test('category display order is automatic; bulk upload creates draft services, variants with auto codes, fixed and enquiry pricing', { skip: !enabled }, async () => {
  const host = fileEnv.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.match(schema, /^rp_test_bulk_[a-f0-9]{8}$/);
  const admin = await mysql.createConnection({ host, user: fileEnv.DB_USER || 'root', password: fileEnv.DB_PASSWORD || '', port: Number(fileEnv.DB_PORT || 3306) });
  let created = false, db = null;
  try {
    await admin.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [schema]);
    created = true;
    const [tables] = await admin.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [source]);
    for (const { name } of tables) await admin.query('CREATE TABLE ??.?? LIKE ??.??', [schema, name, source, name]);
    db = require('../../../../config/database');
    const [[{ current }]] = await db.query('SELECT DATABASE() AS current');
    assert.equal(current, schema);

    const { createWorkspaceModel } = require('../models/managerWorkspaceModel');
    const { createServiceMasterModel } = require('../models/serviceMasterModel');
    const { createBulkUploadModel } = require('../models/serviceBulkUploadModel');
    const master = createServiceMasterModel(db);
    const workspace = createWorkspaceModel(db, { serviceMaster: master });
    const bulk = createBulkUploadModel(db, { serviceMaster: master, workspace });
    const manager = 10;
    await workspace.save('categories', null, { name: 'Tax & Compliance', status: 1, reason: 'bulk test' }, manager);
    await workspace.save('categories', null, { name: 'Legal', status: 1, reason: 'bulk test' }, manager);
    // Display order is automatic on create, kept on edit, and changed with move up / down.
    const order = async () => (await db.query("SELECT name, sort_order FROM service_categories ORDER BY sort_order, id"))[0].map(row => [row.name, Number(row.sort_order)]);
    assert.deepEqual(await order(), [['Tax & Compliance', 1], ['Legal', 2]]);
    const [[legalRow]] = await db.query("SELECT * FROM service_categories WHERE name='Legal'");
    await workspace.save('categories', legalRow.id, { name: 'Legal', description: 'Edited', status: 1, reason: 'bulk test', version: JSON.stringify(legalRow) }, manager);
    assert.deepEqual(await order(), [['Tax & Compliance', 1], ['Legal', 2]], 'editing keeps the order');
    assert.deepEqual(await workspace.moveCategory(legalRow.id, 'up', manager), { moved: true, position: 1 });
    assert.deepEqual(await order(), [['Legal', 1], ['Tax & Compliance', 2]]);
    assert.deepEqual(await workspace.moveCategory(legalRow.id, 'up', manager), { moved: false, position: 1 });

    const file = bulk.template('xlsx');
    const result = await bulk.upload({ buffer: file.body, fileName: file.fileName, commit: true }, manager);
    assert.deepEqual(result.rows.map(row => [row.result, row.errors.join(' ')]), [['created', ''], ['created', ''], ['created', ''], ['created', '']]);
    assert.equal(result.summary.created, 4);

    const [services] = await db.query("SELECT id, name, service_code, publication_status FROM services WHERE service_scope='in_house' ORDER BY id");
    assert.deepEqual(services.map(row => [row.name, row.publication_status]), [['Income Tax Return', 'draft'], ['GST Registration', 'draft'], ['Succession Certificate', 'draft']]);
    assert.deepEqual(services.map(row => row.service_code), ['IT001', 'GR001', 'SC001']);
    const [variants] = await db.query('SELECT service_id, variant_name, variant_code, pricing_mode, price, gst_rate, price_includes_gst, short_description, status FROM service_variants ORDER BY id');
    const [salaried, business, proprietorship, standard] = variants;
    assert.equal(salaried.service_id, business.service_id, 'rows with one service name become variants of one service');
    assert.deepEqual([salaried.pricing_mode, Number(salaried.price), Number(salaried.gst_rate), Number(salaried.price_includes_gst)], ['fixed_price', 999, 18, 0]);
    assert.deepEqual([Number(business.price), Number(business.price_includes_gst)], [2499, 1]);
    assert.equal(business.short_description, 'ITR filing for salaried individuals', 'a blank description uses the common one');
    assert.equal(Number(proprietorship.gst_rate), 0);
    assert.equal(standard.pricing_mode, 'enquiry_only');
    assert.ok(variants.every(row => /^[A-Z]{2}\d{3}$/.test(row.variant_code) && Number(row.status) === 0));

    const again = await bulk.upload({ buffer: file.body, fileName: file.fileName, commit: true }, manager);
    assert.deepEqual(again.rows.map(row => row.status), ['exists', 'exists', 'exists', 'exists'], 're-uploading never duplicates');
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM service_variants'))[0][0].n, 4);

    const csv = Buffer.from('Service name,Variant name,Pricing,MRP,Add GST,GST rate\nNotary,Standard,Price,300,Yes,18\n');
    const [[legal]] = await db.query("SELECT id FROM service_categories WHERE name='Legal'");
    const csvResult = await bulk.upload({ buffer: csv, fileName: 'notary.csv', categoryId: legal.id, commit: true }, manager);
    assert.equal(csvResult.rows[0].result, 'created', csvResult.rows[0].errors.join(' '));
    assert.ok(XLSX.version);
  } finally {
    try { if (db) await db.end(); } catch { /* pool already closed */ }
    try { if (created) await admin.query('DROP DATABASE ??', [schema]); } finally { await admin.end(); }
  }
});
