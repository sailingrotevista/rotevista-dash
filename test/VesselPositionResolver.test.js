'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { vesselReference, displacementOnVesselAxes } = require('../sensors/03_resolve_position/VesselPositionResolver');

const position = { latitude: 36, longitude: 14 };
const geometry = { length: 12, beam: 4 };
const sensor = { sensorId: 'gps.main', $source: 'venus.gps', fromBow: 5, fromCenter: 1.5 };
const settings = { gnssSensors: [sensor], gnssCorrection: 'off' };
const metres = (a, b) => ({
    north: (b.latitude - a.latitude) * Math.PI / 180 * 6371000,
    east: (b.longitude - a.longitude) * Math.PI / 180 * 6371000 * Math.cos(a.latitude * Math.PI / 180),
});

test('signed CCRP difference follows vessel forward and starboard axes', () => {
    const north = { latitude: position.latitude + 3 / 6371000 * 180 / Math.PI, longitude: position.longitude };
    const east = { latitude: position.latitude,
        longitude: position.longitude + 2 / (6371000 * Math.cos(position.latitude * Math.PI / 180)) * 180 / Math.PI };
    const ahead = displacementOnVesselAxes(position, north, 0);
    assert.ok(Math.abs(ahead.forwardMeters - 3) < .001);
    assert.ok(Math.abs(ahead.starboardMeters) < .001);
    const starboard = displacementOnVesselAxes(position, east, 0);
    assert.ok(Math.abs(starboard.forwardMeters) < .001);
    assert.ok(Math.abs(starboard.starboardMeters - 2) < .001);
    const turned = displacementOnVesselAxes(position, north, Math.PI / 2);
    assert.ok(Math.abs(turned.starboardMeters + 3) < .001);
});

test('raw starboard antenna projects to CCRP and bow using heading', () => {
    const fix = vesselReference(position, 'venus.gps', 0, geometry, settings);
    assert.equal(fix.valid, true);
    assert.equal(fix.reference, 'antenna');
    const center = metres(position, fix.center);
    assert.ok(Math.abs(center.north + 1) < .001);
    assert.ok(Math.abs(center.east + 1.5) < .001);
    const bow = metres(fix.center, fix.bow);
    assert.ok(Math.abs(bow.north - 6) < .001);
    assert.ok(Math.abs(bow.east) < .001);
});

test('Signal K corrected copies and in-place fixes are not corrected twice', () => {
    for (const [source, mode] of [['gps.main.ccrp', 'both'], ['venus.gps', 'replace']]) {
        const fix = vesselReference(position, source, Math.PI / 2, geometry,
            { ...settings, gnssCorrection: mode });
        assert.equal(fix.valid, true);
        assert.equal(fix.reference, 'ccrp');
        assert.deepEqual(fix.center, position);
        assert.ok(Math.abs(metres(position, fix.bow).east - 6) < .001);
    }
});

test('a server-corrected center remains usable without heading while bow stays unavailable', () => {
    const fix = vesselReference(position, 'gps.main.ccrp', null, geometry,
        { ...settings, gnssCorrection: 'both' });
    assert.equal(fix.valid, true);
    assert.deepEqual(fix.center, position);
    assert.equal(fix.bow, null);
    assert.equal(fix.bowStatus, 'MISSING_HEADING');
});

test('a server-corrected center remains valid without vessel dimensions', () => {
    const fix = vesselReference(position, 'gps.main.ccrp', 0, {},
        { ...settings, gnssCorrection: 'both' });
    assert.equal(fix.valid, true);
    assert.deepEqual(fix.center, position);
    assert.equal(fix.bow, null);
    assert.equal(fix.hull, null);
    assert.equal(fix.bowStatus, 'MISSING_DIMENSIONS');
});

test('a declared in-place CCRP without an antenna offset is not accepted as verified', () => {
    const fix = vesselReference(position, 'venus.gps', 0, geometry,
        {...settings, gnssCorrection:'replace', gnssSensors:[{...sensor, fromBow:null}]});
    assert.equal(fix.valid, false);
    assert.equal(fix.reason, 'MISSING_ANTENNA_OFFSET');
});

test('unknown reference, absent offset or heading cannot manufacture a center', () => {
    assert.equal(vesselReference(position, 'other', 0, geometry, settings).reason, 'UNKNOWN_REFERENCE');
    assert.equal(vesselReference(position, 'other', null, geometry, settings).reason, 'UNKNOWN_REFERENCE');
    assert.equal(vesselReference(position, 'gps.main.ccrp', 0, geometry, settings).reason, 'UNKNOWN_REFERENCE');
    assert.equal(vesselReference(position, 'venus.gps', 0, geometry,
        { ...settings, gnssSensors: [{ ...sensor, fromCenter: null }] }).reason, 'MISSING_ANTENNA_OFFSET');
    assert.equal(vesselReference(position, 'venus.gps', null, geometry, settings).reason, 'MISSING_HEADING');
    assert.equal(vesselReference(position, 'venus.gps', 0, geometry,
        {...settings, gnssSensors:[sensor, {...sensor}]}).reason, 'UNKNOWN_REFERENCE');
});

test('different antenna names, offsets and CCRP modes use the current Signal K settings', () => {
    const sources = [
        { sensorId: 'Stern', $source: 'receiver.one', fromBow: 9, fromCenter: -1 },
        { sensorId: 'Bow', $source: 'receiver.two', fromBow: 2, fromCenter: 1 },
    ];
    for (const active of sources) {
        const configured = { gnssCorrection: 'both', gnssSensors: sources };
        const raw = vesselReference(position, active.$source, 0, geometry, configured);
        assert.equal(raw.valid, true);
        const displacement = metres(position, raw.center);
        assert.ok(Math.abs(displacement.north - (active.fromBow - geometry.length / 2)) < .001);
        assert.ok(Math.abs(displacement.east + active.fromCenter) < .001);
        const copy = vesselReference(raw.center, `${active.sensorId}.ccrp`, 0, geometry, configured);
        assert.equal(copy.reference, 'ccrp');
        assert.deepEqual(copy.center, raw.center);
        const replaced = vesselReference(raw.center, active.$source, 0, geometry,
            { ...configured, gnssCorrection: 'replace' });
        assert.deepEqual(replaced.center, raw.center);
        const noCorrection = vesselReference(position, active.$source, 0, geometry,
            { ...configured, gnssCorrection: 'off' });
        assert.deepEqual(noCorrection.center, raw.center);
    }
});
