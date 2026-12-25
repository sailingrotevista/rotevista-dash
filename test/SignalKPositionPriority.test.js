'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { positionPriority, positionPriorityPolicy } = require('../sensors/02_select/SignalKPositionPriority');
const { GpsNormalizer } = require('../sensors/02_select/sensorNormalizer/GpsNormalizer');

const time = Date.UTC(2026, 11, 24);
const point = { latitude: 36, longitude: 14 };

test('Signal K path override takes precedence over active groups without a Dash setting', () => {
    const observed = ['gps.a', 'gps.b'];
    const settings = { priorityGroups: [{ sources: ['gps.a', 'gps.b'] }],
        priorityOverrides: { 'navigation.position': [{ sourceRef: 'gps.b', timeout: 5000 },
            { sourceRef: 'gps.a', timeout: 5000 }] } };
    assert.deepEqual(positionPriority(settings, observed), ['gps.b', 'gps.a']);
    assert.deepEqual(positionPriority({ priorityGroups: [{ inactive: true, sources: observed }] }, observed), []);
});

test('active group order adapts when sources are reordered, with no path override', () => {
    const observed = ['receiver.one', 'receiver.two', 'ReceiverTwo.ccrp'];
    const group = sources => ({ priorityGroups: [{ sources }],
        priorityOverrides: { 'navigation.position': [] } });
    assert.deepEqual(positionPriority(group(['receiver.two', 'ReceiverTwo.ccrp', 'receiver.one']), observed),
        ['receiver.two', 'ReceiverTwo.ccrp', 'receiver.one']);
    assert.deepEqual(positionPriority(group(['ReceiverTwo.ccrp', 'receiver.one', 'receiver.two']), observed),
        ['ReceiverTwo.ccrp', 'receiver.one', 'receiver.two']);
});

test('fallback duration follows Signal K settings rather than a fixed Dash value', () => {
    const settings = { priorityGroups: [{ sources: ['gps.a', 'gps.b'] }],
        priorityDefaults: { fallbackMs: 3000 } };
    const policy = positionPriorityPolicy(settings, ['gps.a', 'gps.b']);
    assert.deepEqual(policy, { sources: ['gps.a', 'gps.b'], fallbackMs: 3000, timeouts: {} });
    const gps = new GpsNormalizer();
    gps.setPreferredSources(policy.sources, policy.fallbackMs);
    for (const source of policy.sources) gps.ingest({ path: 'navigation.position', source,
        value: point, timestamp: time, receivedAt: time });
    assert.equal(gps.tick(time).measurements['navigation.position'].source, 'gps.a');
    gps.ingest({ path: 'navigation.position', source: 'gps.b', value: point,
        timestamp: time + 3000, receivedAt: time + 3000 });
    const fallback = gps.tick(time + 3000).measurements['navigation.position'];
    assert.equal(fallback.source, 'gps.b');
    assert.equal(fallback.selectionReason, 'PRIORITY_FALLBACK');
});

test('path override can set a different fallback for the preferred GPS', () => {
    const policy = positionPriorityPolicy({ priorityDefaults: { fallbackMs: 15000 },
        priorityOverrides: { 'navigation.position': [
            { sourceRef: 'gps.b', timeout: 2000 }, { sourceRef: 'gps.a', timeout: 8000 },
        ] } }, ['gps.a', 'gps.b']);
    assert.deepEqual(policy, { sources: ['gps.b', 'gps.a'], fallbackMs: 15000,
        timeouts: { 'gps.b': 2000, 'gps.a': 8000 } });
});

test('Signal K preference selects among comparable fixes and an invalid source fails over', () => {
    const gps = new GpsNormalizer();
    gps.setPreferredSources(['gps.b', 'gps.a']);
    for (const source of ['gps.a', 'gps.b']) gps.ingest({ path: 'navigation.position', source,
        value: point, timestamp: time, receivedAt: time });
    assert.equal(gps.tick(time).measurements['navigation.position'].source, 'gps.b');
    assert.equal(gps.getSourceDiagnostics(time).find(source => source.source === 'gps.b').signalKPriorityRank, 1);
    gps.ingest({ path: 'navigation.position', source: 'gps.b', value: null,
        timestamp: time + 1000, receivedAt: time + 1000 });
    assert.equal(gps.tick(time + 1000).measurements['navigation.position'].source, 'gps.a');
});
