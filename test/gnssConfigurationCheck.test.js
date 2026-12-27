'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {checkGnssConfiguration} = require('../sensors/03_resolve_position/GnssConfigurationCheck');

const geometry = {length:12, beam:4};
const sensor = {sensorId:'Main', $source:'receiver.raw', fromBow:5, fromCenter:1};

test('GNSS configuration check distinguishes structural errors from physical verification', () => {
    const healthy = checkGnssConfiguration({gnssCorrection:'both', gnssSensors:[sensor]}, geometry, 'receiver.raw');
    assert.equal(healthy.status, 'unverified');
    assert.deepEqual(healthy.issues, []);
    const missing = checkGnssConfiguration({gnssCorrection:'off', gnssSensors:[{...sensor, fromBow:null}]},
        geometry, 'receiver.raw');
    assert.equal(missing.status, 'error');
    assert.ok(missing.issues.some(issue => issue.code === 'MISSING_ANTENNA_OFFSET'));
    const raw = checkGnssConfiguration({gnssCorrection:'off', gnssSensors:[sensor]}, geometry, 'receiver.raw');
    assert.equal(raw.status, 'warning');
    assert.deepEqual(raw.issues, [{code:'SIGNALK_CCRP_NOT_PUBLISHED', severity:'warning', source:null}]);
    const duplicate = checkGnssConfiguration({gnssCorrection:'both', gnssSensors:[sensor, {...sensor}]},
        geometry, 'receiver.raw');
    assert.ok(duplicate.issues.some(issue => issue.code === 'DUPLICATE_ANTENNA_IDENTITY'));
    const copy = checkGnssConfiguration({gnssCorrection:'replace', gnssSensors:[sensor]}, geometry, 'Main.ccrp');
    assert.ok(copy.issues.some(issue => issue.code === 'UNEXPECTED_CORRECTED_COPY'));
});

test('GNSS configuration check reports synchronized source discrepancies without certifying a match', () => {
    const settings = {gnssCorrection:'both', gnssSensors:[sensor,
        {sensorId:'Backup', $source:'backup.raw', fromBow:7, fromCenter:0}]};
    const same = {source:'Main.ccrp', sameAntennaAsSelected:true, separationMeters:6, timeSkewMs:100};
    const independent = {source:'backup.raw', sameAntennaAsSelected:false, separationMeters:11, timeSkewMs:100};
    const result = checkGnssConfiguration(settings, geometry, 'receiver.raw', [same, independent]);
    assert.equal(result.status, 'warning');
    assert.deepEqual(result.issues.map(issue => issue.code),
        ['RAW_COPY_DISAGREEMENT', 'ANTENNA_CENTER_DISAGREEMENT']);
    assert.deepEqual(checkGnssConfiguration(settings, geometry, 'receiver.raw',
        [{...independent, timeSkewMs:3000}]).issues, []);
});
