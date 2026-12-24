import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
const db = new DatabaseSync('data/radar-v2.db');
mkdirSync('data/backups',{recursive:true});
const destination=`data/backups/before-tencent-only-${Date.now()}.db`;
await backup(db,destination);
console.log('Backup:',destination);
const exists=t=>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
const jobs=['ai_jobs','market_update_run','market_emotion_jobs'];
for(const t of jobs)if(exists(t)&&db.prepare("SELECT 1 FROM "+t+" WHERE status IN ('queued','running') LIMIT 1").get())throw Error('Active task: '+t);
const changes={};
db.exec('BEGIN IMMEDIATE');
try{
const commands={
 technology_industry_indices:"index_id NOT LIKE '90.pt%'",
 industry_index_first_seen:"index_id NOT LIKE '90.pt%'",
 industry_index_catalog:"id NOT LIKE '90.pt%'",
 industry_rotation_days:"index_code LIKE 'BK%'",
 market_heat_history:"secid NOT LIKE 'tencent:%'",
 market_heat_daily_snapshots:"scope NOT LIKE '%tencent-%'",
 market_heat_catalog:"scope NOT LIKE '%tencent-%'",
 stock_opportunity_market_cache:"cache_key NOT LIKE 'tencent-%'",
 stock_quotes:"payload_json LIKE '%eastmoney.com%'",
 market_update_run:"error LIKE '%东方财富%' OR error LIKE '%eastmoney.com%'"
};
for(const [table,where] of Object.entries(commands))if(exists(table))changes[table]=db.prepare('DELETE FROM '+table+' WHERE '+where).run().changes;
db.exec('COMMIT');
}catch(e){db.exec('ROLLBACK');throw e;}
console.log(changes);db.close();
