'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WindEngine } = require('../wind/windEngine');
const { createRotevistaApi, registerApiRoutes, BASE } = require('../api/rotevistaApiV1');

const T = Date.UTC(2026, 11, 22, 12);
const P = 'navigation.position', STW = 'navigation.speedThroughWater', SOG = 'navigation.speedOverGround';
const AWS = 'environment.wind.speedApparent', AWA = 'environment.wind.angleApparent';
const TWA = 'environment.wind.angleTrueWater', MAG = 'navigation.headingMagnetic', TRUE = 'navigation.headingTrue';
function m(value, expiresAt = T + 20000, timestamp = T - 1000, source = 'instrument') {
    return { value, valid: true, status: 'VALID', timestamp, expiresAt, source };
}
function windFixture(measurements) {
    const engine = new WindEngine({ debug() {} }, () => ({}));
    engine.fetchOpenMeteoForecast = () => {};
    engine.normalizedPositionManaged = engine.normalizedSogManaged = engine.normalizedStwManaged =
        engine.normalizedAwsManaged = engine.normalizedTwsManaged = engine.normalizedAnglesManaged = true;
    engine.applyNormalizedPosition(measurements[P] || null, T);
    engine.applyNormalizedSog(measurements[SOG] || null, T);
    engine.applyNormalizedStw(measurements[STW] || null, T);
    engine.applyNormalizedAws(measurements[AWS] || null, T);
    engine.applyNormalizedTws(measurements['environment.wind.speedTrue'] || null, T);
    for (const path of Object.keys(require('../shared/angularSensorPaths.json')))
        engine.applyNormalizedAngle(path, measurements[path] || null, T);
    return engine;
}
function frame(now, measurements, windReadings, extra = {}) {
    return { frame: { sampledAt: now, sensors: { measurements }, windReadings,
        diagnostics: { status: 'RUNNING', lastRun: new Date(now).toISOString() },
        targets: [{ id: 'mmsi:123456789', isProjected: true, trail: [{ lat: 1, lon: 2, t: T - 5000 }] }],
        alerts: { revision: 3, banner: { id: 'danger' } }, ...extra },
        tracks: [{ id: 'mmsi:123456789', retentionMs: 900000, points: [{ lat: 1, lon: 2, t: T - 5000 }] }],
        histories: { depth: [{ val: 4, time: T }] }, config: {} };
}
function environment(service) { return service.interface.getEnvironment().derivedWind; }

test('derived wind follows STW, then SOG, then marks the zero-speed fallback incomplete', () => {
    const measurements = { [P]: m({ latitude: 36, longitude: 14 }), [AWS]: m(10), [AWA]: m(0.5),
        [STW]: m(4, T + 1000), [SOG]: m(2, T + 3000) };
    const engine = windFixture(measurements);
    let now = T;
    const service = createRotevistaApi({ clock: () => now });
    service.start();
    try {
        const sample = () => service.update(frame(now, measurements, engine.getWindReadings(now)));
        sample();
        let tws = environment(service).speedTrue;
        assert.equal(tws.valid, true);
        assert.deepEqual(tws.inputs.map(i => i.path), [AWS, AWA, STW]);
        assert.equal(tws.expiresAt, T + 1000);
        now = T + 1500; sample();
        tws = environment(service).speedTrue;
        assert.equal(tws.valid, true);
        assert.deepEqual(tws.inputs.map(i => i.path), [AWS, AWA, SOG]);
        assert.equal(tws.expiresAt, T + 3000);
        now = T + 3500; sample();
        for (const name of ['speedTrue', 'angleTrueWater']) {
            const result = environment(service)[name];
            assert.equal(result.valid, false);
            assert.equal(result.status, 'INCOMPLETE');
            assert.equal(result.value, null);
            assert.ok(Number.isFinite(result.estimate));
        }
    } finally { service.stop(); }
});

test('derived TWD uses WMM position, not instrument variation, and expires with every input', () => {
    const measurements = { [P]: m({ latitude: 36, longitude: 14 }, T + 1000),
        [MAG]: m(1), [TWA]: m(0.5) };
    const engine = windFixture(measurements);
    let now = T;
    const service = createRotevistaApi({ clock: () => now });
    service.start();
    try {
        const readings = engine.getWindReadings(now);
        assert.deepEqual(readings.dependencies.directionTrue, [TWA, MAG, P]);
        service.update(frame(now, measurements, readings));
        const direction = environment(service).directionTrue;
        assert.equal(direction.valid, true);
        assert.equal(direction.model.name, 'WMM-2025');
        assert.equal(direction.expiresAt, T + 1000);
        now = T + 1000;
        assert.equal(environment(service).directionTrue.status, 'STALE');
        assert.equal(environment(service).directionTrue.value, null);
    } finally { service.stop(); }
});

test('TWD requires an available heading or native direction and rejects missing model provenance', () => {
    const measurements = { [MAG]: m(1), [TWA]: m(0.5) };
    const engine = windFixture(measurements);
    assert.equal(engine.getWindReadings(T).twd, null);
    const service = createRotevistaApi({ clock: () => T });
    service.start();
    try {
        const readings = { twd: 1.5, derived: { directionTrue: true },
            dependencies: { directionTrue: [TWA, MAG] } };
        service.update(frame(T, measurements, readings));
        assert.equal(environment(service).directionTrue.status, 'INCOMPLETE');
        assert.equal(environment(service).directionTrue.value, null);
    } finally { service.stop(); }
});

test('true heading, native TWD and COG fallback retain their actual dependencies', () => {
    const COG = 'navigation.courseOverGroundTrue', TWD = 'environment.wind.directionTrue';
    const measurements = { [TWA]: m(0.5), [TRUE]: m(1), [COG]: m(2), [SOG]: m(3) };
    const engine = windFixture(measurements);
    assert.deepEqual(engine.getWindReadings(T).dependencies.directionTrue, [TWA, TRUE]);
    engine.applyNormalizedAngle(TRUE, null, T);
    assert.deepEqual(engine.getWindReadings(T).dependencies.directionTrue, [TWA, COG, SOG]);
    engine.applyNormalizedSog(null, T);
    assert.equal(engine.getWindReadings(T).twd, null);
    engine.applyNormalizedAngle(TWD, m(4), T);
    assert.equal(engine.getWindReadings(T).twd, 4);
    assert.equal(engine.getWindReadings(T).derived.directionTrue, false);
});

test('near-zero STW override includes both speed selection inputs', () => {
    const measurements = { [AWS]: m(10), [AWA]: m(0.5), [STW]: m(0.1), [SOG]: m(2, T + 1000) };
    const engine = windFixture(measurements);
    const readings = engine.getWindReadings(T);
    assert.deepEqual(new Set(readings.dependencies.speedTrue), new Set([AWS, AWA, STW, SOG]));
    const service = createRotevistaApi({ clock: () => T });
    service.start();
    try {
        service.update(frame(T, measurements, readings));
        assert.equal(environment(service).speedTrue.expiresAt, T + 1000);
    } finally { service.stop(); }
});

test('COG and all normalized navigation fields are available in the v1 contract', () => {
    const paths = [P, STW, SOG, 'navigation.courseOverGroundTrue', TRUE, MAG];
    const measurements = Object.fromEntries(paths.map(path => [path, m(1)]));
    measurements[P] = m({ latitude: 36, longitude: 14 });
    const service = createRotevistaApi({ clock: () => T });
    service.start();
    try {
        service.update(frame(T, measurements, null));
        const nav = service.interface.getNavigation();
        for (const key of ['position','speedThroughWater','speedOverGround','courseOverGroundTrue','headingTrue','headingMagnetic'])
            assert.equal(nav[key].valid, true, key);
        assert.equal(nav.courseOverGroundTrue.unit, 'rad');
    } finally { service.stop(); }
});

test('AIS loss, error, initialization and stale states agree across getters and HTTP', () => {
    const measurements = { [P]: m({ latitude: 36, longitude: 14 }) };
    let now = T;
    const service = createRotevistaApi({ clock: () => now });
    const routes = new Map();
    registerApiRoutes({ get: (path, handler) => routes.set(path, handler) }, service);
    const http = path => {
        let body, status;
        routes.get(BASE + '/' + path)({ query: {} }, {
            header() {}, status(s) { status = s; return this; }, json(v) { body = v; },
        });
        return { status, body };
    };
    service.start();
    try {
        const update = (status, lastRun = now) => service.update(frame(now, measurements, null, {
            diagnostics: { status, lastRun: new Date(lastRun).toISOString() },
        }));
        update('RUNNING');
        assert.equal(service.interface.getAis().targets.length, 1);
        assert.equal(service.interface.getAis().targets[0].positionKind, 'projected');
        for (const [status, expected] of [['WAITING_OWN_GPS','waiting-own-gps'], ['ERROR','error'], ['INITIALIZING','initializing']]) {
            update(status);
            assert.equal(service.interface.getAis().availability, expected);
            assert.deepEqual(service.interface.getAis().targets, []);
            assert.equal(service.interface.getTracks()[0].historical, true);
            assert.equal(service.interface.getTracks()[0].availability, expected);
            assert.deepEqual(http('ais').body.ais, service.interface.getAis());
            assert.deepEqual(http('ais/tracks').body.tracks, service.interface.getTracks());
            assert.equal(http('alerts').body.alerts.banner.id, 'danger');
        }
        update('RUNNING');
        now = T + 20000; measurements[P] = m({ latitude: 36, longitude: 14 }, now + 20000, now);
        update('RUNNING', T - 60001);
        assert.equal(service.interface.getAis().availability, 'stale');
        assert.deepEqual(service.interface.getAis().targets, []);
        now += 1; update('RUNNING');
        measurements[P] = { ...measurements[P], expiresAt: now };
        service.update(frame(now, measurements, null));
        assert.equal(service.interface.getAis().availability, 'waiting-own-gps');
    } finally { service.stop(); }
});

test('consumer reconnects after Dash restart without retaining stale data', () => {
    const key = Symbol.for('sailingrotevista.dash.api.v1');
    const first = createRotevistaApi({ clock: () => T }), second = createRotevistaApi({ clock: () => T });
    const events = [];
    first.start();
    const old = globalThis[key];
    old.subscribe(e => events.push('old:' + e.type));
    first.update(frame(T, { [P]: m({ latitude: 36, longitude: 14 }) }, null));
    first.stop();
    assert.equal(old.getState(), null);
    assert.equal(globalThis[key], undefined);
    second.start();
    try {
        const current = globalThis[key];
        assert.notEqual(current, old);
        const unsubscribe = current.subscribe(e => events.push('new:' + e.type));
        second.update(frame(T, { [P]: m({ latitude: 36, longitude: 14 }) }, null));
        assert.ok(current.getNavigation().position.valid);
        unsubscribe(); unsubscribe();
        assert.deepEqual(events, ['old:update', 'old:stopped', 'new:update']);
    } finally { second.stop(); }
});

test('1 Hz updates reuse AIS copies and never clone histories or unrelated sections', () => {
    const copies = [];
    const service = createRotevistaApi({ clock: () => T, cloneValue: value => {
        copies.push(value);
        return structuredClone(value);
    } });
    const input = frame(T, { [P]: m({ latitude: 36, longitude: 14 }) }, null);
    input.frame.targets = Array.from({ length: 500 }, (_, i) => ({ id: 'boat' + i,
        trail: Array.from({ length: 60 }, (_, j) => ({ lat: 36, lon: 14, t: T - j })) }));
    input.tracks = input.frame.targets.map(t => ({ id: t.id, retentionMs: 900000, points: t.trail }));
    input.histories.depth = Array.from({ length: 1000 }, (_, i) => ({ val: i, time: T - i }));
    service.start();
    try {
        for (let i = 0; i < 10; i++) service.update(input);
        assert.equal(copies.filter(Array.isArray).length, 2, 'one target copy and one track copy');
        assert.ok(!copies.includes(input.histories));
        copies.length = 0;
        service.interface.getNavigation();
        service.interface.getEnvironment();
        assert.equal(copies.length, 2);
        assert.ok(copies.every(v => !v.targets && !v.ais && !v.tracks));
        const nav = service.interface.getNavigation();
        nav.position.value.latitude = 0;
        assert.equal(service.interface.getNavigation().position.value.latitude, 36);
    } finally { service.stop(); }
});

