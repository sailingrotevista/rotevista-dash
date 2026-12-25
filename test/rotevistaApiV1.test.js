'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRotevistaApi, registerApiRoutes, BASE } = require('../api/rotevistaApiV1');
const KEY = Symbol.for('sailingrotevista.dash.api.v1');

function fixture(now) {
    const m = value => ({ value, valid: true, source: 'instrument', timestamp: now - 1000, expiresAt: now + 4000, status: 'VALID' });
    return {
        frame: { sampledAt: now, sensors: { measurements: {
            'navigation.position': m({ latitude: 36, longitude: 15 }),
            'navigation.speedOverGround': m(2), 'environment.wind.speedApparent': m(5),
        }, derived: { vmg: { ...m(1), source: 'DERIVED' } } },
        targets: [{ id: 'mmsi:123', isProjected: true, trail: [{ lat: 1, lon: 2, t: now - 1000 }] }],
        diagnostics: { status: 'RUNNING', lastRun: new Date(now).toISOString() },
        alerts: { revision: 1 }, motion: { valid: true }, windReadings: null },
        tracks: [{ id: 'mmsi:123', retentionMs: 900000, points: [{ lat: 1, lon: 2, t: now - 1000 }] }],
        histories: { depth: [{ val: 4, time: now - 1000 }, { val: 5, time: now }] },
        config: { historyMinutes: 5 },
    };
}

test('versioned read-only interface copies data and closes on stop', () => {
    const service = createRotevistaApi(), input = fixture(Date.now());
    assert.equal(service.read('state').status, 503);
    service.start();
    try {
        const api = globalThis[KEY];
        assert.equal(api.version, 1);
        assert.ok(Object.isFrozen(api));
        const events = [];
        const unsubscribe = api.subscribe(event => events.push(event.type));
        api.subscribe(() => { throw new Error('consumer failure'); });
        service.update(input);
        assert.deepEqual(events, ['update']);
        input.frame.targets[0].trail[0].lat = 99;
        input.tracks[0].points[0].lat = 99;
        const state = api.getState();
        state.navigation.position.value.latitude = 0;
        state.ais.targets[0].trail[0].lat = 0;
        assert.equal(api.getNavigation().position.value.latitude, 36);
        assert.equal(api.getTracks()[0].points[0].lat, 1);
        assert.deepEqual(service.read('navigation').body.navigation, api.getNavigation());
        unsubscribe();
        service.stop();
        assert.equal(globalThis[KEY], undefined);
        assert.equal(api.getState(), null);
        assert.deepEqual(events, ['update']);
        assert.equal(service.read('state').status, 503);
    } finally { service.stop(); }
});

test('measurements preserve timestamps and expire without a new observation', () => {
    const service = createRotevistaApi(), now = Date.now(), input = fixture(now);
    input.frame.sensors.measurements['navigation.position'].expiresAt = now - 1;
    service.start();
    try {
        service.update(input);
        const state = service.read('state').body;
        assert.equal(state.navigation.position.value, null);
        assert.equal(state.navigation.position.status, 'STALE');
        assert.equal(state.navigation.position.timestamp, now - 1000);
        assert.equal(state.health.navigation, 'stale');
        assert.equal(state.navigation.speedOverGround.unit, 'm/s');
        assert.equal(state.navigation.vmg.kind, 'derived');
        assert.equal(state.environment.depth.belowTransducer.status, 'UNAVAILABLE');
        assert.deepEqual(state.ais.targets, []);
        assert.equal(state.health.ais, 'waiting-own-gps');
        assert.equal(apiTrackAvailability(service), 'waiting-own-gps');
    } finally { service.stop(); }
});

test('vessel reference and GPS source diagnostics are copied and expire with the real fix', () => {
    let now = Date.now();
    const service = createRotevistaApi({ clock: () => now }), input = fixture(now);
    input.frame.vesselReference = { valid: true, source: 'gps.main.ccrp', reference: 'ccrp',
        center: { latitude: 36, longitude: 15 }, bow: { latitude: 36.00005, longitude: 15 },
        positionExpiresAt: now + 2000 };
    input.frame.gpsSources = [{ source: 'gps.main.ccrp', selected: true, eligible: true, score: 90 }];
    service.start();
    try {
        service.update(input);
        const nav = service.interface.getNavigation();
        assert.equal(nav.vesselReference.center.latitude, 36);
        assert.equal(nav.gpsSources[0].selected, true);
        nav.vesselReference.center.latitude = 0;
        assert.equal(service.interface.getNavigation().vesselReference.center.latitude, 36);
        now += 2000;
        const stale = service.interface.getNavigation().vesselReference;
        assert.equal(stale.valid, false);
        assert.equal(stale.reason, 'STALE_FIX');
        assert.equal(stale.center, null);
    } finally { service.stop(); }
});

function apiTrackAvailability(service) { return service.interface.getTracks()[0]?.availability; }

test('history and tracks validate ranges and cap results', () => {
    const service = createRotevistaApi(), now = Date.now();
    service.start();
    try {
        service.update(fixture(now));
        assert.equal(service.read('history', { channel: 'depth', limit: '1' }).body.points.length, 1);
        assert.equal(service.read('history', { channel: 'depth', from: String(now + 1), to: String(now) }).status, 400);
        assert.equal(service.read('history', { channel: 'depth', limit: '1001' }).status, 400);
        assert.equal(service.read('history', { channel: 'position' }).status, 400);
        assert.equal(service.read('ais/tracks', { id: 'unknown' }).body.tracks.length, 0);
        assert.equal(service.read('ais/tracks', { limit: '0' }).status, 400);
        assert.equal(service.read('ais/tracks', { from: String(now) }).body.tracks.length, 0);
    } finally { service.stop(); }
});

test('registers only versioned GET routes', () => {
    const routes = new Map(), service = createRotevistaApi();
    registerApiRoutes({ get: (path, handler) => routes.set(path, handler) }, service);
    assert.equal(routes.size, 9);
    assert.ok(routes.has(BASE + '/ais/tracks'));
    let status, body;
    routes.get(BASE + '/state')({ query: {} }, {
        header() {}, status(code) { status = code; return this; }, json(value) { body = value; },
    });
    assert.equal(status, 503);
    assert.ok(body.error);
});

test('derived wind retains input times and stale services do not expose current targets', () => {
    const service = createRotevistaApi(), now = Date.now(), input = fixture(now);
    input.frame.sensors.measurements['environment.wind.angleApparent'] = {
        value: 0.5, valid: true, source: 'wind', timestamp: now - 2000, expiresAt: now + 3000,
    };
    input.frame.windReadings = { tws: 4, derived: { speedTrue: true },
        dependencies: { speedTrue: ['environment.wind.speedApparent', 'environment.wind.angleApparent', 'navigation.speedOverGround'] } };
    input.frame.diagnostics.status = 'ERROR';
    service.start();
    try {
        service.update(input);
        const state = service.read('state').body;
        assert.equal(state.environment.derivedWind.speedTrue.timestamp, now - 2000);
        assert.equal(state.environment.derivedWind.speedTrue.expiresAt, now + 3000);
        assert.equal(state.health.ais, 'error');
        assert.deepEqual(state.ais.targets, []);
        input.frame.sampledAt = now - 6000;
        service.update(input);
        assert.equal(service.read('state').status, 503);
        assert.deepEqual(service.interface.getTracks(), []);
    } finally { service.stop(); }
});
