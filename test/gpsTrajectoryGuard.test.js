'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { GpsTrajectoryGuard }=require('../sensors/03_resolve_position/GpsTrajectoryGuard');
const { SensorNormalizer }=require('../sensors/02_select/SensorNormalizer');
const { createSensorPipeline }=require('../sensors/SensorPipeline');

const origin=1800000000000;
const point=(east,north=0)=>({latitude:36+north/111139,
    longitude:14+east/(111139*Math.cos(36*Math.PI/180))});

test('isolated CCRP spike stays pending and return to the old track clears it',()=>{
    const guard=new GpsTrajectoryGuard();
    for(let i=0;i<5;i++) assert.equal(guard.observe('gps',point(i*.3),origin+i*1000).accepted,true);
    const spike=guard.observe('gps',point(80),origin+5000);
    assert.equal(spike.reason,'TRAJECTORY_PENDING');
    assert.deepEqual(guard.observe('gps',point(80),origin+5000),spike);
    assert.equal(guard.observe('gps',point(2),origin+6000).accepted,true);
    assert.equal(guard.sources.get('gps').pending.length,0);
});

test('three coherent displaced CCRP fixes establish a new trajectory without changing another source',()=>{
    const guard=new GpsTrajectoryGuard();
    guard.observe('main',point(0),origin);
    guard.observe('backup',point(100),origin);
    assert.equal(guard.observe('main',point(80),origin+1000).accepted,false);
    assert.equal(guard.observe('main',point(81),origin+2000).accepted,false);
    const recovered=guard.observe('main',point(82),origin+3000);
    assert.equal(recovered.reason,'NEW_TRAJECTORY');
    assert.equal(guard.sources.get('main').accepted.length,3);
    assert.equal(guard.sources.get('backup').accepted.length,1);
});

test('ordinary departure and a curved local track are admitted without waiting for a long average',()=>{
    const guard=new GpsTrajectoryGuard();
    guard.observe('gps',point(0),origin);
    for(let i=1;i<=12;i++) {
        const angle=i*.12;
        const radius=i*.4;
        assert.equal(guard.observe('gps',point(radius*Math.sin(angle),radius*Math.cos(angle)),
            origin+i*1000).accepted,true);
    }
});

test('a CCRP trajectory outlier does not reach the operational EMA',()=>{
    const normalizer=new SensorNormalizer();
    const operational=[];
    const pipeline=createSensorPipeline({
        app:{config:{settings:{gnssCorrection:'off',gnssSensors:[
            {sensorId:'gps', $source:'gps',fromBow:6,fromCenter:0}]}}},
        sensorNormalizer:normalizer,
        sensorDerivedData:{process:s=>({...s,derived:{vmg:null}})},
        aisEngine:{getOwnGeometry:()=>({length:12,beam:4}),setResolvedVesselReference(){}},
        windEngine:new Proxy({applyNormalizedPosition:m=>operational.push(m)},
            {get:(target,key)=>target[key] || (()=>{})})
    });
    const feed=(metres,ms)=>{
        const time=origin+ms;
        normalizer.ingest({path:'navigation.headingTrue',source:'compass',timestamp:time,
            receivedAt:time,value:0});
        normalizer.ingest({path:'navigation.position',source:'gps',timestamp:time,
            receivedAt:time,value:point(metres)});
        pipeline.process(time);
        return operational.at(-1);
    };
    assert.equal(feed(0,0).valid,true);
    assert.equal(feed(15,1000).valid,false);
    assert.equal(feed(.2,2000).valid,true);
    assert.ok(Math.abs(operational.at(-1).value.longitude-point(.2).longitude)<.00001);
});
