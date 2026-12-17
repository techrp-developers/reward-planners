const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { processingDaysSql } = require('../utils/serviceProcessingTime');
test('text estimates round trip and ranges use their upper deadline', { skip: process.env.SERVICE_MANAGER_DB_TEST !== 'true' }, async () => {
  require('dotenv').config({path:path.resolve(__dirname,'../../../../.env')});
  const host = process.env.DB_HOST || 'localhost';
  assert.ok(['localhost','127.0.0.1','::1'].includes(host));
  const conn = await require('mysql2/promise').createConnection({host,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',database:process.env.DB_NAME||'rewardplanners_db'});
  try {
    await conn.query('CREATE TEMPORARY TABLE processing_estimates (estimate VARCHAR(100))');
    for (const [value,expected] of [['5',5],['2-7 days',7],['2–7 days',7],['On approval',null]]) {
      await conn.query('DELETE FROM processing_estimates');
      await conn.query('INSERT INTO processing_estimates VALUES (?)',[value]);
      const [[row]] = await conn.query(`SELECT estimate, ${processingDaysSql('estimate')} AS day_count FROM processing_estimates`);
      assert.equal(row.estimate,value);
      assert.equal(row.day_count == null ? null : Number(row.day_count),expected);
    }
    const [[column]] = await conn.query("SHOW COLUMNS FROM services LIKE 'estimated_days'");
    assert.equal(column.Type,'varchar(100)');
  } finally { await conn.end(); }
});
