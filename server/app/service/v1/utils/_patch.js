const fs=require('fs');
function rep(file, pairs){let s=fs.readFileSync(file,'utf8');for(const [a,b,n=1] of pairs){const c=s.split(a).length-1;if(c!==n){throw new Error(`${file}: expected ${n} of ${JSON.stringify(a)} got ${c}`)}s=s.split(a).join(b)}fs.writeFileSync(file,s)}
rep('utils/serviceMasterSchema.js',[[`function resetMasterSchemaCache() { cached = null; cachedAt = 0; }
module.exports = { masterSchemaReady, resetMasterSchemaCache };`,`function resetMasterSchemaCache() { cached = null; cachedAt = 0; }

/**
 * SQL condition for a service a customer may see or buy: active, published (once the
 * Service Master columns exist) and in an active category. Existing services were
 * migrated as 'published', so legacy catalogue behaviour is unchanged; only drafts
 * and archived services drop out. \`alias\` is a trusted table alias, never input.
 */
async function liveServiceSql(conn, alias) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid alias');
  const published = await masterSchemaReady(conn) ? \` AND \${alias}.publication_status = 'published'\` : '';
  return \`\${alias}.status = 1\${published} AND \${alias}.category_id IN (SELECT live_c.id FROM service_categories live_c WHERE live_c.status = 1)\`;
}
module.exports = { masterSchemaReady, resetMasterSchemaCache, liveServiceSql };`]]);
rep('models/serviceModel.js',[
 [`const path = require("path");`,`const path = require("path");\nconst { liveServiceSql } = require("../utils/serviceMasterSchema");\nconst live = (alias) => liveServiceSql(db, alias);`],
 [`      JOIN service_categories c ON c.id = s.category_id
      WHERE s.status = 1
    \`;`,`      JOIN service_categories c ON c.id = s.category_id
      WHERE \${await live("s")}
    \`;`],
 [`    WHERE category_id = ? AND status = 1
    ORDER BY sort_order ASC`,`    WHERE category_id = ? AND \${await live("services")}
    ORDER BY sort_order ASC`],
 [`     WHERE id = ? AND status = 1\`,`,`     WHERE id = ? AND \${await live("services")}\`,`],
 [`        AND s.status = 1\${itemWindow}`,`        AND \${liveS}\${itemWindow}`],
 [`    AND s.status = 1\n\n    ORDER BY srs.sort_order ASC`,`    AND \${await live("s")}\n\n    ORDER BY srs.sort_order ASC`,2],
 [`      AND s.status = 1\n\n      ORDER BY`,`      AND \${await live("s")}\n\n      ORDER BY`],
 [`    WHERE s.status = 1\n\n    ORDER BY\n      s.total_orders DESC`,`    WHERE \${await live("s")}\n\n    ORDER BY\n      s.total_orders DESC`],
 [`    WHERE status = 1\n      AND name LIKE ?`,`    WHERE \${await live("services")}\n      AND name LIKE ?`],
]);
