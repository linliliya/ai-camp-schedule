const test=require('node:test'),assert=require('node:assert/strict');const {exportDrafts,importDrafts,additions}=require('../web-issue/archive.js');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=','base64');
const draft=()=>({id:'draft-test-1234',repo:'me/inbox',body:'保留原图\n![截图](camp-image:image-test-1234)',created:'2026-10-28T00:00:00Z',updated:'2026-10-28T00:00:00Z',uncertain:true,images:[{id:'image-test-1234',name:'截图.png',mime:'image/png',blob:new Blob([png],{type:'image/png'})}]});
test('self-contained archive preserves image bytes, stable paths and unknown-result state',async()=>{
  const row=draft(),text=await exportDrafts([row]),decoded=await importDrafts(text);assert.equal(decoded[0].id,row.id);assert.equal(decoded[0].uncertain,true);assert.equal(decoded[0].repo,row.repo);assert.equal(decoded[0].body,row.body);assert.deepEqual(Buffer.from(await decoded[0].images[0].blob.arrayBuffer()),png);
  assert.equal((await additions([row],decoded)).length,0);assert.equal((await additions([],decoded)).length,1);await assert.rejects(additions([{...row,body:'另一个版本'}],decoded),/不同内容/);
});
test('corrupted images, missing attachments and untrusted formats are rejected before merging',async()=>{
  const value=JSON.parse(await exportDrafts([draft()]));value.drafts[0].images[0].sha256='broken';await assert.rejects(importDrafts(JSON.stringify(value)),/校验失败/);
  const absent=JSON.parse(await exportDrafts([draft()]));absent.drafts[0].images=[];await assert.rejects(importDrafts(JSON.stringify(absent)),/截图缺失/);
  await assert.rejects(importDrafts('{broken'));await assert.rejects(importDrafts(JSON.stringify({format:'other',version:1,drafts:[]})));
});
test('exported volumes obey the same count and body limits as restore',async()=>{
  const {draftVolumes}=require('../web-issue/archive.js');
  const many=Array.from({length:201},(_,i)=>({...draft(),id:'draft-test-'+i,images:[],body:'一份短稿'}));
  assert.equal((await importDrafts(await exportDrafts(many.slice(0,200)))).length,200);
  await assert.rejects(exportDrafts(many),/200/);
  const volumes=draftVolumes(many);
  assert.deepEqual(volumes.map(rows=>rows.length),[200,1]);
  const images=Array.from({length:9},(_,i)=>({id:'image-test-'+i,name:'截图',mime:'image/png',blob:{size:10000000}}));
  assert.deepEqual(draftVolumes(many.slice(0,2).map(row=>({...row,images}))).map(rows=>rows.length),[1,1]);
  const roundtrip=[];
  for(const volume of volumes)roundtrip.push(...await importDrafts(await exportDrafts(volume)));
  assert.deepEqual(roundtrip,many);
  const long={...many[0],body:'甲'.repeat(55000)};
  assert.equal((await importDrafts(await exportDrafts([long])))[0].body,long.body);
  await assert.rejects(exportDrafts([draft(),{...long,body:long.body+'乙'}]),/第 2 份.*55,000/);
});
test('date types, invalid calendar days and broken image references cannot be exported or merged',async()=>{
  const packet=JSON.parse(await exportDrafts([draft()]));
  for(const updated of [1,null,'2026-02-31','2026-02-29T10:15:00Z','wrong']){
    packet.drafts[0].updated=updated;
    await assert.rejects(importDrafts(JSON.stringify(packet)),/日期/);
    await assert.rejects(exportDrafts([{...draft(),updated}]),/日期/);
  }
  await assert.rejects(exportDrafts([{...draft(),images:[]}]),/截图缺失/);
  const rows=[draft(),{...draft(),id:'draft-test-0002',body:'无图片',images:[]}];
  const reopened=await importDrafts(await exportDrafts(rows));
  assert.deepEqual(reopened.map(row=>row.images.length),[1,0]);
});
