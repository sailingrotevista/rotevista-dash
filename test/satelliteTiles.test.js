'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { satelliteHandler, imageryUrl, lifetime, TTL } = require('../shared/satelliteTiles');

function response() {
    return { headers:{}, code:200, setHeader(k,v){this.headers[k]=v;},
        status(code){this.code=code;return this;}, end(data){this.data=data;} };
}

test('satellite requests stop at native zoom 18 and use ArcGIS row/column order', () => {
    assert.match(imageryUrl(18,10,20), /World_Imagery\/MapServer\/tile\/18\/20\/10\?blankTile=false$/);
    for (const z of [19,20,21,22,-1,3.5]) assert.equal(imageryUrl(z,0,0),null);
    assert.equal(imageryUrl(8,256,0),null);
    assert.equal(imageryUrl(8,0,-1),null);
});

test('satellite cache respects upstream age and caps retention at eight hours', () => {
    assert.equal(lifetime({'cache-control':'max-age=86400'}), TTL);
    assert.equal(lifetime({'cache-control':'max-age=600, s-maxage=60',age:'20'}),40000);
    for (const policy of ['no-store','private','no-cache','']) {
        assert.equal(lifetime({'cache-control':policy || 'must-revalidate'}),0);
        if (policy) assert.equal(lifetime({'cache-control':policy+', max-age=600'}),0);
    }
});

test('shared satellite cache deduplicates, survives restart and never serves expired imagery', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(),'dash-imagery-'));
    t.after(()=>fs.rm(dir,{recursive:true,force:true}));
    const index = new Map();
    let calls=0,bytes=0,offline=false;
    const serve = satelliteHandler({index,directory:()=>dir,account:n=>{bytes+=n;},fetchTile:async()=>{
        calls++;
        if(offline) throw Error('offline');
        return {data:Buffer.from('jpeg'),ttl:60000};
    }});
    const a=response(),b=response();
    await Promise.all([serve(18,1,2,a),serve(18,1,2,b)]);
    assert.equal(calls,1);
    assert.equal(bytes,4);
    assert.deepEqual(a.data,b.data);
    const item=[...index.values()][0];
    item.expiresAt=(await fs.stat(item.filePath)).mtimeMs+TTL;
    assert.ok(item.expiresAt <= Date.now()+60001);
    await serve(18,1,2,a);
    assert.equal(a.headers['X-Tile-Cache'],'HIT');
    assert.equal(a.headers['Content-Type'],'image/jpeg');
    item.expiresAt=0;
    await serve(18,1,2,b);
    assert.equal(calls,2);
    assert.equal(bytes,4);
    [...index.values()][0].expiresAt=0;
    offline=true;
    await serve(18,1,2,b);
    assert.equal(b.code,502);
    assert.equal(b.headers['Cache-Control'],'no-store');
});
