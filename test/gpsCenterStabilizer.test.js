'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { GpsCenterStabilizer }=require('../sensors/03_resolve_position/GpsCenterStabilizer');
const { createSensorPipeline }=require('../sensors/SensorPipeline');
const { separationMeters }=require('../sensors/03_resolve_position/VesselPositionResolver');

const origin=1800000000000;
const base={latitude:36,longitude:14};
const east=metres=>({latitude:36,longitude:14+metres/(6371000*Math.cos(36*Math.PI/180))*180/Math.PI});

test('CCRP EMA smooths at low speed, follows faster movement, and never advances on a repeated fix',()=>{
    const filter=new GpsCenterStabilizer();
    assert.deepEqual(filter.observe(base,'gps',origin,0).center,base);
    const slow=filter.observe(east(10),'gps',origin+1000,0);
    assert.ok(Math.abs(separationMeters(base,slow.center)-1.5)<.01);
    const repeat=filter.observe(east(10),'gps',origin+1000,0);
    assert.deepEqual(repeat.center,slow.center);
    const fast=filter.observe(east(20),'gps',origin+2000,3);
    assert.ok(fast.alpha>.6);
    assert.ok(separationMeters(slow.center,fast.center)>separationMeters(base,slow.center));
    assert.deepEqual(filter.observe(east(100),'backup',origin+3000,0).center,east(100));
    assert.deepEqual(filter.observe(east(110),'backup',origin+14000,0).center,east(110));
});

test('pipeline publishes stabilized center and bow with raw fix provenance unchanged',()=>{
    const settings={gnssCorrection:'off',gnssSensors:[{sensorId:'gps', $source:'gps',fromBow:6,fromCenter:0}]};
    const app={config:{settings}};
    const measurements=[];
    const normalizer={getSourceDiagnostics:()=>[],getUsableGpsFixes:()=>[],getGpsSourceSog:()=>0,setGpsSourcePriority(){},
        tick:()=>({measurements:measurements.shift()})};
    const ais={getOwnGeometry:()=>({length:12,beam:4}),setResolvedVesselReference(){}};
    const operational=[];
    const wind=new Proxy({applyNormalizedPosition:m=>operational.push(m)}, {get:(target,key)=>target[key] || (()=>{})});
    const pipeline=createSensorPipeline({app,sensorNormalizer:normalizer,
        sensorDerivedData:{process:s=>({...s,derived:{vmg:null}})},aisEngine:ais,windEngine:wind});
    for(let i=0;i<2;i++) measurements.push({
        'navigation.position':{valid:true,value:i?east(10):base,source:'gps',timestamp:origin+i*1000,
            expiresAt:origin+i*1000+10000},
        'navigation.headingTrue':{valid:true,value:0,timestamp:origin+i*1000,
            expiresAt:origin+i*1000+5000},
        'navigation.speedOverGround':{valid:true,value:0,timestamp:origin+i*1000,
            expiresAt:origin+i*1000+5000},
    });
    pipeline.process(origin);
    pipeline.process(origin+1000);
    const ref=pipeline.getVesselReference();
    assert.equal(ref.valid,true);
    assert.ok(Math.abs(separationMeters(base,ref.center)-1.5)<.01);
    assert.ok(Math.abs(separationMeters(ref.center,ref.bow)-6)<.01);
    assert.ok(Math.abs(separationMeters(base,ref.rawCenter)-10)<.01);
    assert.equal(ref.timestamp,origin+1000);
    assert.ok(Math.abs(separationMeters(base,operational.at(-1).value)-1.5)<.01);
    assert.deepEqual(operational.at(-1).rawValue,east(10));
    assert.equal(operational.at(-1).timestamp,origin+1000);
});

test('GPS diagnostics compare independent CCRP centers only with close fix and heading times',()=>{
    const north={latitude:base.latitude+3/6371000*180/Math.PI,longitude:base.longitude};
    const other=east(2);
    other.latitude=north.latitude;
    const settings={gnssCorrection:'both',gnssSensors:[
        {sensorId:'Alpha',$source:'alpha.raw',fromBow:6,fromCenter:0},
        {sensorId:'Beta',$source:'beta.raw',fromBow:6,fromCenter:0}
    ]};
    const fixes=[
        {source:'Alpha.ccrp',timestamp:origin,value:base,selected:true},
        {source:'Beta.ccrp',timestamp:origin+1000,value:other,selected:false},
        {source:'alpha.raw',timestamp:origin+3000,value:base,selected:false}
    ];
    const pipeline=createSensorPipeline({app:{config:{settings}},
        sensorNormalizer:{getSourceDiagnostics:()=>[],getUsableGpsFixes:()=>fixes,
            getGpsSourceSog:()=>0,setGpsSourcePriority(){},tick:()=>({measurements:{
                'navigation.position':{valid:true,value:base,source:'Alpha.ccrp',timestamp:origin,expiresAt:origin+10000},
                'navigation.headingTrue':{valid:true,value:0,timestamp:origin+1000,expiresAt:origin+6000}
            }})},
        sensorDerivedData:{process:s=>({...s,derived:{vmg:null}})},
        aisEngine:{getOwnGeometry:()=>({length:12,beam:4}),setResolvedVesselReference(){}},
        windEngine:new Proxy({}, {get:()=>()=>{}})});
    pipeline.process(origin+3000);
    const checks=pipeline.getVesselReference().sourceChecks;
    const beta=checks.find(check=>check.source==='Beta.ccrp');
    assert.equal(beta.timeSkewMs,1000);
    assert.equal(beta.sameAntennaAsSelected,false);
    assert.ok(Math.abs(beta.forwardMeters-3)<.001);
    assert.ok(Math.abs(beta.starboardMeters-2)<.001);
    const copy=checks.find(check=>check.source==='alpha.raw');
    assert.equal(copy.sameAntennaAsSelected,true);
    assert.equal(copy.forwardMeters,null);
    assert.equal(copy.starboardMeters,null);
});

test('an unmapped antenna remains a provisional navigation position, not a verified center',()=>{
    const raw={valid:true,value:base,source:'unconfigured.gps',timestamp:origin,expiresAt:origin+10000};
    const observed=[];
    const pipeline=createSensorPipeline({app:{config:{settings:{gnssCorrection:'both',gnssSensors:[]}}},
        sensorNormalizer:{getSourceDiagnostics:()=>[],getUsableGpsFixes:()=>[],setGpsSourcePriority(){},
            tick:()=>({measurements:{'navigation.position':raw,
                'navigation.headingTrue':{valid:true,value:0,timestamp:origin,expiresAt:origin+5000}}})},
        sensorDerivedData:{process:s=>({...s,derived:{vmg:null}})},
        aisEngine:{getOwnGeometry:()=>({length:12,beam:4}),setResolvedVesselReference(){}},
        windEngine:new Proxy({applyNormalizedPosition:m=>observed.push(m)},
            {get:(target,key)=>target[key] || (()=>{})})});
    pipeline.process(origin);
    assert.equal(pipeline.getVesselReference().reason,'UNKNOWN_REFERENCE');
    assert.equal(observed[0].valid,true);
    assert.equal(observed[0].status,'PROVISIONAL_REFERENCE');
    assert.deepEqual(observed[0].value,base);
    assert.deepEqual(observed[0].rawValue,base);
});

test('a configured antenna without offsets cannot claim an operational center',()=>{
    const observed=[];
    const pipeline=createSensorPipeline({
        app:{config:{settings:{gnssCorrection:'off',gnssSensors:[
            {$source:'receiver.raw',sensorId:'Receiver',fromBow:null,fromCenter:1},
        ]}}},
        sensorNormalizer:{getSourceDiagnostics:()=>[],getUsableGpsFixes:()=>[],setGpsSourcePriority(){},
            tick:()=>({measurements:{'navigation.position':{valid:true,value:base,source:'receiver.raw',
                timestamp:origin,expiresAt:origin+10000},
                'navigation.headingTrue':{valid:true,value:0,timestamp:origin,expiresAt:origin+5000}}})},
        sensorDerivedData:{process:s=>({...s,derived:{vmg:null}})},
        aisEngine:{getOwnGeometry:()=>({length:12,beam:4}),setResolvedVesselReference(){}},
        windEngine:new Proxy({applyNormalizedPosition:m=>observed.push(m)},
            {get:(target,key)=>target[key] || (()=>{})}),
    });
    pipeline.process(origin);
    assert.equal(pipeline.getVesselReference().valid,false);
    assert.equal(pipeline.getVesselReference().reason,'MISSING_ANTENNA_OFFSET');
    assert.equal(observed[0].valid,true);
    assert.equal(observed[0].reference,'antenna');
    assert.equal(observed[0].status,'PROVISIONAL_REFERENCE');
    assert.deepEqual(observed[0].value,base);
});
