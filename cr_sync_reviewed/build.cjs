const fs=require('fs'),x=require('../server/node_modules/xlsx'),assert=require('assert'),cp=require('child_process')
// Local scratch harness only. A fresh, isolated, TCP-disabled MariaDB instance is required.
// Never load application configuration. Pin reviewed inputs before extracting any schema.
const pipe=process.env.CR_PHASE2_PIPE
assert(/^crphase2_[a-f0-9]{32}$/.test(pipe||''),'Isolated scratch pipe required')
const dir=process.env.USERPROFILE+'/Desktop/',read=f=>fs.readFileSync(dir+f,'utf8').replace(/\r/g,''),write=(f,s)=>fs.writeFileSync(__dirname+'/'+f,s+'\n')
function db(input,database='',error=''){
 const r=cp.spawnSync('C:/xampp/mysql/bin/mysql.exe',['--no-defaults','--protocol=PIPE','--socket='+pipe,'--user=root','--default-character-set=utf8mb4','-BrN',...(database?[database]:[])],{input,encoding:'utf8',maxBuffer:10000000})
 if(error){assert(r.status && r.stderr.includes(error),r.stderr.slice(-450)||'missing '+error);return}
 if(r.status!==0)throw Error(r.stderr?.slice(-600)||r.error)
 return r.stdout.replace(/\r/g,'').replace(/\n$/,'')
}
assert(db('select @@datadir,@@skip_networking').includes(pipe+'\\\t1'))
for(const [file,hash] of Object.entries({
 'clean_restoration_data.sql':'9083E5FA137DB7EC0344838991BD2D6D3F27939A455EB9AFCD34F301D7C15CF5',
 'clean_restoration_data.xlsx':'F39ADC957C2715FD7A55EA5A73FF56CC661FCBDDFBDBC9FF34C99C2F4DD84BC7',
 'cr_sync/02_sync_catalogue_pricing.sql':'ABD06DB66E8C50623B26FC86F4AEA974D9292C3A293050E35466E24A801CFBC9'
}))assert.equal(require('crypto').createHash('sha256').update(fs.readFileSync(dir+file)).digest('hex').toUpperCase(),hash)
const P='essential_clean_restoration_', T='service_types',V='providers',C='categories',F='category_fields',O='provider_categories',R='service_pricing',M=R+'_categories',H=R+'_history',sync=[T,V,C,F,O,R,M,H],protectedTables=['enquiries','enquiry_items','enquiry_activities','enquiry_photos','enquiry_photo_uploads','payments','schema_migrations'],all=[...sync,...protectedTables]
const book=x.read(fs.readFileSync(dir+'clean_restoration_data.xlsx')),sheet=k=>x.utils.sheet_to_json(book.Sheets[k],{header:1,defval:null}),dump=read('clean_restoration_data.sql'),local=read('cr_sync/local_00_schema.txt'),orig=read('cr_sync/02_sync_catalogue_pricing.sql')
const ddl={},data={},cols={},schema=sheet('Schema').slice(1)
for(const k of all){
 const [head,...rows]=sheet(k);cols[k]=head
 const start=dump.indexOf('CREATE TABLE IF NOT EXISTS '+String.fromCharCode(96)+P+k+String.fromCharCode(96)); assert(start>=0)
 ddl[k]=dump.slice(start,dump.indexOf(';\n',start)+1)
 assert.deepStrictEqual([...ddl[k].matchAll(/^  `(\w+)` /gm)].map(m=>m[1]),head)
 assert(local.includes(P+k+'\t'+head.length+'\t'+head.join(',')))
 assert.deepStrictEqual(schema.filter(a=>a[0]===P+k).map(a=>a[1]),head)
 if(sync.includes(k)){
 data[k]=rows.map(row=>Object.fromEntries(head.map((h,i)=>[h,row[i]])))
 assert.equal(orig.split('\n').filter(l=>l.startsWith('INSERT '+(k===O?'IGNORE ':'')+'INTO '+P+k+' ')).length,rows.length)
 }
}


const scratch='review'+Date.now(),q=s=>db(s,scratch)
const order=[...sync,...protectedTables]
db('CREATE DATABASE '+scratch+' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;')
const structure=order.map(k=>ddl[k].replace(/ AUTO_INCREMENT=\d+/,'').replace('IF NOT EXISTS ','')).join('\n')
q(structure)
const actual=q("SELECT table_name,column_name,column_type,is_nullable,column_key,ifnull(column_default,'NULL'),extra FROM information_schema.columns WHERE table_schema=database() order by table_name,ordinal_position").split('\n').map(l=>l.split('\t'))
let diffs=schema.map((r,i)=>[r,actual[i]]).filter(([a,b])=>a.map(v=>v??'NULL').join('|')!==b.join('|'))

const lit=v=>v===null?'NULL':typeof v==='number'?String(v):"'"+v.replace(/'/g,"''")+"'"
assert(diffs.every(([a,b])=>a.every((v,i)=>i===5?lit(v)===b[i]:v===b[i])))
const rowsOf=k=>data[k].map(r=>'('+Object.values(r).map(v=>typeof v==='string'&&/^\d+\.\d+$/.test(v)?v:lit(v).replace(/"/g,'\\"')).join(',')+')').join(',')
for(const k of sync)assert(dump.includes('REPLACE INTO '+String.fromCharCode(96)+P+k+String.fromCharCode(96)+' VALUES '+rowsOf(k)+';'))
const names=all.map(k=>lit(P+k)).join(','),scope='table_schema=DATABASE() AND table_name IN ('+names+')'
const info=[
 ['tables','table_name,table_type,engine,table_collation'],
 ['columns','table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression'],
 ['statistics','table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation'],
 ['key_column_usage','table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),\'SELF\',referenced_table_schema)'],
 ['referential_constraints','table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option',scope.replace('table_schema','constraint_schema')],
 ['check_constraints','table_name,constraint_name,check_clause',scope.replace('table_schema','constraint_schema')]
]
const meta=info.map(([table,fields,filter=scope])=>['SELECT '+fields+' FROM information_schema.'+table+' WHERE '+filter+' ORDER BY 1,2,3',
"(SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY("+fields+"),256) ORDER BY "+fields.split(',').slice(0,3).join(',')+" SEPARATOR ''),256) FROM information_schema."+table+' WHERE '+filter+')',table])
const migrations=local.split('migration_name\tapplied_at\n')[1].trim().split('\n').map(l=>l.split('\t')[0])
const union=rows=>rows.join('\nUNION ALL\n')
const dependencies="SELECT table_schema,table_name,referenced_table_schema,referenced_table_name,constraint_name,column_name,referenced_column_name FROM information_schema.key_column_usage WHERE referenced_table_schema=DATABASE() AND referenced_table_name IN ("+names+") ORDER BY 1,2,5,ordinal_position"
const triggers='SELECT event_object_table,trigger_name,action_timing,event_manipulation FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table IN ('+names+') ORDER BY 1,2'
const checks=meta.map(([,expr,name])=>[expr+' <=> '+lit(q('SELECT '+expr)),name])
const sc=[
"SELECT DATABASE() db_name,VERSION() server_version,@@sql_mode sql_mode,@@time_zone session_zone,@@system_time_zone system_zone,@@tx_isolation isolation_level,@@foreign_key_checks fk_checks,@@check_constraint_checks checks_enabled",
"SELECT e.expected,IF(t.table_name IS NULL,'MISSING','FOUND') presence,t.engine,t.table_collation,c.character_set_name FROM ("+union([...all.map(k=>P+k),'eusers','customer_wallet'].map(n=>'SELECT '+lit(n)+' expected'))+") e LEFT JOIN information_schema.tables t ON t.table_schema=DATABASE() AND t.table_name=e.expected LEFT JOIN information_schema.collations c ON c.collation_name=t.table_collation ORDER BY e.expected",
"SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND (LEFT(table_name,4)='svc_' OR LEFT(table_name,"+P.length+")='"+P+"') ORDER BY 1",
...meta.map(m=>m[0]),dependencies,triggers,
"SELECT table_name,column_name,column_type FROM information_schema.columns WHERE table_schema=DATABASE() AND ((table_name='customer_wallet' AND column_name IN ('user_id','balance')) OR (table_name='eusers' AND column_name IN ('user_id','name'))) ORDER BY 1,2",
...checks.map(([expr,name])=>"SELECT '"+name+"' metadata_section,("+expr+") matches_export"),
"DELIMITER //\nBEGIN NOT ATOMIC\nIF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='"+P+"schema_migrations' AND column_name='migration_name') THEN SELECT * FROM "+P+"schema_migrations ORDER BY migration_name; ELSE SELECT 'Missing migration ledger or key' problem; END IF;\nEND//\nDELIMITER ;"]
const schemaSQL='-- MariaDB 10.4 read-only inventory. Compare migration names separately from dates.\n'+sc.join(';\n\n')
write('00_schema_check.sql',schemaSQL)
const inventory=q(schemaSQL)
assert(checks.every(([,name])=>inventory.includes(name+'\t1')))
console.log('issues checked',checks.length)
console.log('metadata OK')

const keys={ [T]:['code'],[V]:['code'],[C]:['service_type_id','code'],[F]:['category_id','field_key'],[O]:['provider_id','category_id'],[R]:['provider_id','service_code'],[M]:['pricing_id','category_id'],[H]:['pricing_id','version']}
const test=(n,ok)=>{assert(ok,n);console.log('PASS '+n)}
const byId=(k,id)=>{let r=data[k].find(a=>a.id===id);assert(r,k);return r}
const scoped=orig.split('\n').filter(l=>l.trim()&&!l.startsWith('--'))
assert.deepEqual(scoped.splice(0,2),['SET NAMES utf8mb4;','START TRANSACTION;'])
const lookup=(k,id,field='code')=>lit(byId(k,id)[field])
for(const k of sync){
 const columns=cols[k].filter(f=>f!=='id')
 const updates=columns.filter(f=>!keys[k].includes(f)&&!['provider_id','created_by','created_at'].includes(f))
 for(const row of data[k]){
 const cat= row.category_id&&byId(C,row.category_id)
 const catSQL=cat&&"(SELECT c.id FROM "+P+C+" c JOIN "+P+T+" t ON t.id=c.service_type_id WHERE t.code="+lookup(T,cat.service_type_id)+" AND c.code="+lit(cat.code)+")"
 const pv=row.provider_id&&"(SELECT id FROM "+P+V+" WHERE code="+lookup(V,row.provider_id)+")"
 const p=row.pricing_id&&byId(R,row.pricing_id)
 const priceSQL=p&&"(SELECT sp.id FROM "+P+R+" sp JOIN "+P+V+" pv ON pv.id=sp.provider_id WHERE pv.code="+lookup(V,p.provider_id)+" AND sp.service_code="+lit(p.service_code)+")"
 const vals=columns.map(f=>({category_id:catSQL,provider_id:pv,pricing_id:priceSQL,service_type_id:'t.id'})[f]||lit(row[f]).replace(/"/g,'\\"')).join(',')
 let sql='INSERT '+(k===O?'IGNORE ':'')+'INTO '+P+k+' ('+columns.join(',')+') '
 if(k===H)sql+='SELECT '+vals+' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM '+P+H+' h WHERE h.pricing_id='+priceSQL+' AND h.version='+row.version+' AND h.action='+lit(row.action)+')'
 else {
 sql+=k===C?'SELECT '+vals+' FROM '+P+T+' t WHERE t.code='+lookup(T,row.service_type_id):'VALUES ('+vals+')'
 if(k!==O)sql+=' ON DUPLICATE KEY UPDATE '+updates.map(f=>f+'=VALUES('+f+')').join(', ')
 }
 const idx=scoped.indexOf(sql+';')
 if(idx===-1){const a=scoped.find(l=>l.startsWith('INSERT INTO '+P+k+' '))||''; const i=[...sql].findIndex((c,j)=>a[j]!==c);throw Error(k+' '+i+' '+a.slice(i,i+45)+' vs '+sql.slice(i,i+45))}
 scoped.splice(idx,1)
 }
}
test('all original DML accounted for',!scoped.length)




const src={},insert={},conflicts={},missing={},duplicates={},invalid={},mapped={},result={},projection={}
const noStaff=['created_by','updated_by','published_by','changed_by']
for(const k of sync){
 const fields=cols[k].filter(c=>c!=='id'&&!noStaff.includes(c)),ordinary=fields.filter(c=>!c.endsWith('_id')&&c!=='snapshot')
 const rows=data[k].map(r=>{
  assert(noStaff.every(c=>r[c]==null))
  const p=r.pricing_id?byId(R,r.pricing_id):null,c=r.category_id?byId(C,r.category_id):null,t=(c||r.service_type_id)?byId(T,c?.service_type_id??r.service_type_id):null,v=(p||r.provider_id)?byId(V,p?.provider_id??r.provider_id):null
  if(k===M)assert(r.provider_id===p.provider_id&&data[O].some(a=>a.provider_id===v.id&&a.category_id===c.id))
  const row={...v&&{provider_code:v.code},...p&&{price_code:p.service_code},...t&&{type_code:t.code},...c&&{category_code:c.code}}
  for(const f of ordinary) row[f]=r[f]
  if(k===H){
   const a=JSON.parse(r.snapshot)
   assert(a.service_code===p.service_code&&a.provider_id===String(v.id)&&a.version===r.version)
   assert.deepEqual(Object.keys(a).filter(n=>n.endsWith('_id')),['provider_id'])
   for(const [type,cat] of a.mappings)assert(data[M].some(m=>m.pricing_id===p.id&&byId(C,m.category_id).code===cat&&byId(T,byId(C,m.category_id).service_type_id).code===type))
   const parts=r.snapshot.split('"provider_id":"'+v.id+'"')
   assert.equal(parts.length,2)
   row.snap_a=parts[0]+'"provider_id":"';row.snap_b='"'+parts[1]
  }
  return row
 })
 const s=rows[0],table=P+k,pk=keys[k],first=pk[0]
 const source=union(rows.map((r,i)=>'SELECT '+Object.entries(r).map(([f,v])=>lit(v)+(i?'':' AS '+f)).join(',')))
 const expressions={category_id:'c.id',provider_id:'v.id',pricing_id:'p.id',service_type_id:'t.id',snapshot:'CONCAT(s.snap_a,v.id,s.snap_b)'}
 const joins=(s.provider_code?' LEFT JOIN '+P+V+' v ON v.code=s.provider_code':'')+(s.price_code?' LEFT JOIN '+P+R+' p ON p.provider_id=v.id AND p.service_code=s.price_code':'')+(s.type_code?' LEFT JOIN '+P+T+' t ON t.code=s.type_code':'')+(s.category_code?' LEFT JOIN '+P+C+' c ON c.service_type_id=t.id AND c.code=s.category_code':'')
 const label=[...Object.keys(s).filter(f=>['provider_code','price_code','type_code','category_code','code','service_code','field_key','version'].includes(f))].map(f=>'s.'+f)
 src[k]="(SELECT CONCAT_WS('/',"+label.join(',')+") AS expected_key,"+fields.map(f=>expressions[f]?expressions[f]+' AS '+f:'s.'+f).join(',')+'\nFROM (\n'+source+'\n) s'+joins+') e'
 const key=pk.map(f=>'a.'+f+'=e.'+f).join(' AND ')
 const different=fields.filter(f=>!['created_at','updated_at'].includes(f)).map(f=>'NOT (BINARY a.'+f+' <=> BINARY e.'+f+')').join(' OR ')
 conflicts[k]='SELECT a.'+pk.join(',a.')+' FROM '+table+' a LEFT JOIN '+src[k]+' ON '+key+'\nWHERE e.'+first+' IS NULL OR '+different
 missing[k]='SELECT e.expected_key FROM '+src[k]+' LEFT JOIN '+table+' a ON '+key+' WHERE a.'+first+' IS NULL'
 duplicates[k]='SELECT '+pk.join(',')+' FROM '+table+' GROUP BY '+pk.join(',')+' HAVING COUNT(*)>1'
 invalid[k]='SELECT 1 FROM '+table+' WHERE '+pk.map(f=>'NULLIF(TRIM('+f+"),'') IS NULL").join(' OR ')
 const refs=fields.filter(f=>f.endsWith('_id'))
 if(refs.length)mapped[k]='SELECT 1 FROM '+src[k]+' WHERE '+refs.map(f=>'e.'+f+' IS NULL').join(' OR ')+(k===M?' OR NOT EXISTS (SELECT 1 FROM '+P+O+' o WHERE o.provider_id=e.provider_id AND o.category_id=e.category_id)':'')
 insert[k]='INSERT INTO '+table+' ('+fields.join(',')+')\nSELECT e.'+fields.join(',e.')+' FROM '+src[k]+'\nLEFT JOIN '+table+' a ON '+key+' WHERE a.'+first+' IS NULL'
}
const fk={}
for(const k of all)for(const [,name,left,right,ref] of ddl[k].replaceAll(String.fromCharCode(96),'').matchAll(/CONSTRAINT (\w+) FOREIGN KEY \(([^)]+)\) REFERENCES (\w+) \(([^)]+)\)/g)){
 const a=left.split(', '),b=ref.split(', ')
 fk[name]='SELECT 1 FROM '+P+k+' x LEFT JOIN '+right+' y ON '+a.map((v,i)=>'x.'+v+'=y.'+b[i]).join(' AND ')+' WHERE '+a.map(v=>'x.'+v+' IS NOT NULL').join(' AND ')+' AND y.'+b[0]+' IS NULL'
}
console.log('FKs',Object.keys(fk).length)
const counts=union(all.map(k=>"SELECT '"+k+"' table_label,COUNT(*) row_count_actual FROM "+P+k))
const priceReport="SELECT v.code provider,p.service_code,"+cols[R].filter(c=>!['id','provider_id','vendor_cost','vendor_cost_note',...noStaff,'created_at','updated_at'].includes(c)).slice(1).map(f=>'p.'+f).join(',')+",SHA2(JSON_ARRAY(p.vendor_cost,p.vendor_cost_note),256) cost_digest FROM "+P+R+" p JOIN "+P+V+" v ON v.id=p.provider_id ORDER BY 1,2"
const digest=union(protectedTables.map(k=>{
 const hash='SHA2(JSON_ARRAY('+cols[k].join(',')+'),256)'
 return "SELECT '"+k+"' protected_table,COUNT(*) n,"+[1,17,33,49].map((i,n)=>"LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING("+hash+","+i+",16),16,10) AS UNSIGNED))),16,'0') AS checksum_"+n).join(',')+' FROM '+P+k
}))
const dateProblem='SELECT 1 FROM '+P+R+' WHERE effective_from>=effective_to OR YEAR(effective_from)=0 OR YEAR(effective_to)=0'
const ledger='(SELECT COUNT(*) FROM '+P+'schema_migrations)='+migrations.length+' AND (SELECT COUNT(*) FROM '+P+'schema_migrations WHERE BINARY migration_name IN ('+migrations.map(lit).join(',')+'))='+migrations.length
const matters={...fk,invalid_period:dateProblem,ledger_difference:'SELECT 1 WHERE NOT ('+ledger+')'}
for(const k of sync)for(const [n,r] of Object.entries({duplicates,invalid,conflicts,missing,mapped}))if(r[k])matters[k+'_'+n]=r[k]
const verify=[
counts,digest,
'SELECT COUNT(*) total,COUNT(IF(is_active=1,1,NULL)) active_count,COUNT(IF(is_published=1,1,NULL)) published,COUNT(IF(is_published=0,1,NULL)) unpublished,COUNT(IF(is_active=1 AND is_published=1 AND (effective_from IS NULL OR effective_from<=NOW()) AND (effective_to IS NULL OR effective_to>NOW()),1,NULL)) live_now FROM '+P+R,
priceReport,
'SELECT v.code provider,t.code service_type,c.code category,p.service_code,m.treatment_code,m.is_default,m.sort_order FROM '+P+O+' o JOIN '+P+V+' v ON v.id=o.provider_id JOIN '+P+C+' c ON c.id=o.category_id JOIN '+P+T+' t ON t.id=c.service_type_id LEFT JOIN '+P+M+' m ON m.provider_id=o.provider_id AND m.category_id=o.category_id LEFT JOIN '+P+R+' p ON p.id=m.pricing_id ORDER BY 1,2,3,4',
'SELECT v.code,p.service_code,COUNT(h.id) history_rows,COUNT(DISTINCT h.version) versions,MAX(h.version) latest FROM '+P+R+' p JOIN '+P+V+' v ON v.id=p.provider_id LEFT JOIN '+P+H+' h ON h.pricing_id=p.id GROUP BY v.code,p.service_code ORDER BY 1,2',
...sync.map(k=>"SELECT '"+k+"' missing_from_target,e.expected_key FROM ("+missing[k]+") e ORDER BY 2"),
...Object.entries(matters).map(([n,s])=>"SELECT '"+n+"' issue,COUNT(*) findings FROM ("+s+") findings_table")
].join(';\n\n')+';'
write('03_verify.sql','-- Standalone read-only. All findings must be zero after sync. Compare the four checksum words together.\n'+verify)
q(verify)

const guard=(predicate,message)=>"IF "+predicate+" THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT="+lit(message)+"; END IF;"
const stop=(sql,msg)=>guard('EXISTS ('+sql+')',msg)
const customerState="(SELECT SHA2(GROUP_CONCAT(CONCAT_WS('|',protected_table,n,checksum_0,checksum_1,checksum_2,checksum_3) ORDER BY protected_table),256) FROM ("+digest+") z)"
const blocks=[
'-- Phase 2 review only. Dedicated MariaDB 10.4 session, strict mode. No automatic transaction decision.',
'-- Exact subset policy. Differences block the entire batch. Never continue after errors.',
'DELIMITER //',
'BEGIN NOT ATOMIC',
'DECLARE affected BIGINT DEFAULT 0;', 'DECLARE initial_state CHAR(64);',
"DECLARE EXIT HANDLER FOR SQLWARNING SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='SQL warning. Stop and discard pending changes';",
guard("@@in_transaction<>0 OR @@autocommit<>1 OR @@tx_isolation<>'REPEATABLE-READ' OR @@foreign_key_checks<>1 OR @@unique_checks<>1 OR @@check_constraint_checks<>1 OR @@group_concat_max_len<65536 OR @@character_set_client<>'utf8mb4' OR @@collation_connection<>'utf8mb4_general_ci' OR @@sql_mode NOT REGEXP 'STRICT_(TRANS|ALL)_TABLES' OR VERSION() NOT LIKE '10.4.%MariaDB%'","Incompatible session or transaction"),
'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;',
'START TRANSACTION;',
...all.map(k=>"SELECT '"+k+"' before_rows,COUNT(*) n FROM "+P+k+' FOR UPDATE;'),
...sync.flatMap(k=>[stop(duplicates[k],'Duplicate '+k),stop(invalid[k],'Empty key '+k)]),
...checks.map(([test,n])=>guard('NOT ('+test+')','Schema conflict '+n)),
stop(triggers,'Unexpected trigger'),
stop(dependencies.split(' ORDER BY')[0]+' AND (table_schema<>DATABASE() OR table_name NOT IN ('+names+'))','External FK requires review'),
guard('NOT ('+ledger+')','Migration records differ'),
'SET initial_state='+customerState+';',digest+';',priceReport+';',

...Object.entries(fk).map(([n,s])=>stop(s,'Orphan '+n)),stop(dateProblem,'Invalid effective period'),
...sync.map(k=>stop(conflicts[k],'Conflict '+k)),
...sync.flatMap(k=>['\n-- '+k,...(mapped[k]?[stop(mapped[k],'Unresolved '+k)]:[]),insert[k]+';','SET affected=ROW_COUNT();',"SELECT '"+k+"' table_label,affected inserted_rows,0 updated_rows,"+data[k].length+'-affected skipped_rows;',guard('(SELECT COUNT(*) FROM '+P+k+')<>'+data[k].length,'Count mismatch '+k),stop(conflicts[k],'Post-check '+k),stop(duplicates[k],'Post-check duplicate '+k)]),
counts+';','SET initial_state='+customerState+';',digest+';',priceReport+';',
guard('@@in_transaction<>1','Transaction lost'),
"SELECT 'REVIEW PENDING' status_message,@@in_transaction transaction_open;",
'END//','DELIMITER ;']
const syncSQL=blocks.join('\n')
write('02_sync_catalogue_pricing.sql',syncSQL)
const init=sync.map(k=>cols[k].includes('id')?'ALTER TABLE '+P+k+' AUTO_INCREMENT='+(1000+100*sync.indexOf(k))+';':'').join('\n')+
'INSERT INTO '+P+'schema_migrations (migration_name) VALUES '+migrations.map(n=>'('+lit(n)+')').join(',')+';'
q(init)
const run=sql=>q(syncSQL+'\n'+sql)



const expected=sync.map(k=>k+'\t'+data[k].length).join('\n')
const first=run(verify+'\nSELECT @@in_transaction; ROLLBACK;\n'+counts+';')
test('empty first 151 and rollback',first.includes(expected)&&first.includes('\n1\n'+sync.map(k=>k+'\t0').join('\n')))
const base=[T,V,C].map(k=>insert[k]+';').join('\n')
const fixture=base+
"INSERT INTO "+P+"enquiries (id,enquiry_no,service_type_id,customer_user_id,customer_name,customer_mobile,city_area,pincode,provider_id) SELECT 77,'TEST',t.id,999,'Fixture','000','Test','000000',v.id FROM "+P+T+" t CROSS JOIN "+P+V+" v WHERE t.code='CLEANING';"+
"INSERT INTO "+P+"enquiry_items (id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,answers_json) SELECT 78,77,id,service_type_id,name,'Fixture','{}' FROM "+P+C+" WHERE code='SPORTS_SHOE';"+
"INSERT INTO "+P+"enquiry_photos (enquiry_item_id,storage_key) VALUES(78,'test');"+
"INSERT INTO "+P+"enquiry_photo_uploads (reference_id,customer_user_id,storage_key,claimed_item_id) VALUES('fixture',999,'test',78);"+
"INSERT INTO "+P+"enquiry_activities (enquiry_id,staff_user_id,activity_type) VALUES(77,88,'NOTE');"+
"INSERT INTO "+P+"payments (enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status) VALUES(77,999,1,'COINS_ONLY',10,10,0,'PAID');"
q(fixture)
const before=q(verify),protectedBefore=q(digest),originalCounts=q(counts)
test('before missing pricing',before.includes('service_pricing_missing\t18'))
const fail=(statement,msg)=>{db(statement,scratch,msg);test(msg,q(counts)===originalCounts&&q(digest)===protectedBefore)}
for(const [field,msg] of [['provider_code','provider'],['category_code','category']]){
 const bad=src[O].replace(new RegExp("'[^']+' AS "+field),"'UNKNOWN' AS "+field)
 fail(syncSQL.replaceAll(src[O],bad),'Unresolved '+O)
}
fail("START TRANSACTION;\n"+syncSQL,'Incompatible session')
// Capture only the five newly populated catalogue tables, in foreign-key order.
const capture=sync.slice(3).map(k=>"SELECT CONCAT('INSERT INTO "+P+k+" VALUES (',CONCAT_WS(',',"+cols[k].map(f=>'QUOTE('+f+')').join(',')+"),');') FROM "+P+k+";").join('\n')
const attempt=run(capture+'\n'+verify+'\nSELECT @@in_transaction; ROLLBACK;')
test('rollback protected fixture',q(verify)===before&&attempt.endsWith('\n1'))
test('first partial 135',sync.every(k=>attempt.includes(k+'\t'+([T,V,C].includes(k)?0:data[k].length)+'\t0\t'+([T,V,C].includes(k)?data[k].length:0)+'\n')))
test('protected inside',attempt.split(protectedBefore).length===4)
const replay=attempt.split('\n').filter(l=>l.startsWith('INSERT INTO '+P))
assert.equal(replay.length,135)
const filled=replay.join('\n')
q(filled)
test('exact replay',run('ROLLBACK;').includes('REVIEW PENDING') && sync.every(k=>q('SELECT COUNT(*) FROM '+P+k)===String(data[k].length)))
q("UPDATE "+P+R+" SET created_by=801,updated_by=802,published_by=803 WHERE is_published=1; UPDATE "+P+H+" SET changed_by=804;")
const after=q(verify)
const issues=after.split('\n').slice(-Object.keys(matters).length).filter(l=>!l.endsWith('\t0'))
console.log('issues',issues)
test('all verification checks',!issues.length&&after.startsWith(expected)&&after.includes('\n18\t18\t15\t3\t15\n'))
const state=all.map(k=>'SELECT * FROM '+P+k+' ORDER BY 1,2;').join('\n')
const populated=q(state)
const again=run(state+'\nROLLBACK;')
test('second run zero writes and attribution identical',again.endsWith(populated)&&sync.every(k=>again.includes(k+'\t0\t0\t'+data[k].length+'\n')))
test('history references remapped',q("SELECT COUNT(*) FROM "+P+H+" h JOIN "+P+R+" p ON h.pricing_id=p.id WHERE p.provider_id>=1100 AND JSON_VALUE(h.snapshot,'$.provider_id')=p.provider_id")==='33')
test('customer data unchanged',q(digest)===protectedBefore)
function reject(change,msg){
 db(change+'\n'+syncSQL,scratch,msg)
 test(msg,q(digest)===protectedBefore)
}


const calculator=require('../server/app/Essential/CleanAndRestoration/services/pricingCalculator')
const priceData=q('SELECT JSON_OBJECT('+cols[R].map(f=>lit(f)+','+f).join(',')+') FROM '+P+R).split('\n').map(l=>JSON.parse(l))
let comparisons=0
for(const p of data[R])for(const coins of [0,20,9999]){
 const wallet={availability:calculator.WALLET.AVAILABLE,coins}
 const selected=priceData.find(a=>a.service_code===p.service_code)
 const fields=['standardPrice','rpPrice','employeePays','employeePaysAtMaxRedemption','maxRedemption','applicableCoins','available']
 const project=r=>fields.map(f=>calculator.catalogueOption(r,wallet)[f])
 assert.deepStrictEqual(project(p),project(selected));comparisons++
}
test('calculator '+comparisons,comparisons===54)
reject("UPDATE "+P+R+" SET rp_price=1 WHERE service_code='SHOE_CLEANING';",'Conflict '+R)
q("UPDATE "+P+R+" SET rp_price=300 WHERE service_code='SHOE_CLEANING';")
reject("UPDATE "+P+H+" SET snapshot='{}' WHERE version=1;",'Conflict '+H)
reject("INSERT INTO "+P+H+" (pricing_id,version,action,snapshot) SELECT pricing_id,version,action,snapshot FROM "+P+H+" LIMIT 1;",'Duplicate '+H)
const damaged=scratch+'bad'
db('CREATE DATABASE '+damaged+' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;')
db(structure.replace(/  UNIQUE KEY .code. \(.code.\)/,'  KEY secondary_code (code)')+'\n'+init,damaged)
db(syncSQL,damaged,'Schema conflict columns')
db("INSERT INTO "+P+T+"(code,name) VALUES('A','first'),('a','duplicate');\n"+syncSQL,damaged,'Duplicate '+T)
test('schema drift and duplicate code',db('SELECT COUNT(*) FROM '+P+V,damaged)==='0')
