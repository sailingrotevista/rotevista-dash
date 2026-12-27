'use strict';

const R = 6371000;

function move(position, forward, right, heading) {
    const h = heading;
    const north = forward * Math.cos(h) - right * Math.sin(h);
    const east = forward * Math.sin(h) + right * Math.cos(h);
    const latitude = position.latitude + north / R * 180 / Math.PI;
    const longitude = position.longitude + east / (R * Math.cos(position.latitude * Math.PI / 180)) * 180 / Math.PI;
    return { latitude, longitude };
}

function separationMeters(a, b) {
    const lat = (a.latitude + b.latitude) / 2 * Math.PI / 180;
    const north = (a.latitude - b.latitude) * Math.PI / 180 * R;
    const east = (a.longitude - b.longitude) * Math.PI / 180 * R * Math.cos(lat);
    return Math.hypot(north, east);
}

// Signed displacement of another resolved center from the selected center.
// Positive values are toward the bow and starboard at the supplied true heading.
function displacementOnVesselAxes(selected, other, heading) {
    if (!Number.isFinite(heading) || !Number.isFinite(selected?.latitude) ||
        !Number.isFinite(selected?.longitude) || !Number.isFinite(other?.latitude) ||
        !Number.isFinite(other?.longitude)) return null;
    const lat = (selected.latitude + other.latitude) / 2 * Math.PI / 180;
    const north = (other.latitude - selected.latitude) * Math.PI / 180 * R;
    const east = (other.longitude - selected.longitude) * Math.PI / 180 * R * Math.cos(lat);
    return { forwardMeters: north * Math.cos(heading) + east * Math.sin(heading),
        starboardMeters: east * Math.cos(heading) - north * Math.sin(heading) };
}

function sensorForSource(source, sensors) {
    if (typeof source !== 'string' || !Array.isArray(sensors)) return null;
    const matches = sensors.filter(sensor => sensor?.$source === source ||
        (typeof sensor?.sensorId === 'string' && source === `${sensor.sensorId}.ccrp`));
    return matches.length === 1 ? matches[0] : null;
}

function resolveReference(source, settings) {
    const sensor = sensorForSource(source, settings?.gnssSensors);
    if (!sensor) return { kind: 'unknown', sensor: null };
    if (source === `${sensor.sensorId}.ccrp`)
        return { kind: settings.gnssCorrection === 'both' ? 'ccrp' : 'unknown', sensor };
    if (settings.gnssCorrection === 'replace') return { kind: 'ccrp', sensor };
    if (settings.gnssCorrection === undefined || settings.gnssCorrection === 'off' || settings.gnssCorrection === 'both')
        return { kind: 'antenna', sensor };
    return { kind: 'unknown', sensor };
}

// Positions are derived from the selected real fix; they must never be fed
// back to the source selector as additional GPS observations.
function vesselReference(position, source, heading, geometry, settings) {
    const length = geometry?.length, beam = geometry?.beam;
    const reference = resolveReference(source, settings);
    const dimensionsValid = Number.isFinite(length) && length > 0 && Number.isFinite(beam) && beam > 0;
    const fixValid = Number.isFinite(position?.latitude) && Math.abs(position.latitude) <= 90 &&
        Number.isFinite(position?.longitude) && Math.abs(position.longitude) <= 180;
    const headingValid = Number.isFinite(heading);
    if (!fixValid || (reference.kind !== 'ccrp' && !dimensionsValid) ||
        (!headingValid && reference.kind !== 'ccrp') || reference.kind === 'unknown')
        return { valid: false, reason: !fixValid ? 'INVALID_FIX' : reference.kind === 'unknown' ? 'UNKNOWN_REFERENCE' :
            !dimensionsValid ? 'MISSING_DIMENSIONS' : 'MISSING_HEADING', reference: reference.kind, source };
    if (!Number.isFinite(reference.sensor?.fromBow) || reference.sensor.fromBow < 0 ||
        !Number.isFinite(reference.sensor?.fromCenter) ||
        (dimensionsValid && (reference.sensor.fromBow > length ||
            Math.abs(reference.sensor.fromCenter) > beam / 2)))
        return {valid:false, reason:'MISSING_ANTENNA_OFFSET', reference:reference.kind, source};
    const bearing = headingValid ? ((heading % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) : null;
    let center;
    if (reference.kind === 'ccrp') center = { latitude: position.latitude, longitude: position.longitude };
    else {
        const fromBow = reference.sensor.fromBow, fromCenter = reference.sensor.fromCenter;
        // This Signal K server defines fromCenter as positive to starboard.
        // From antenna to CCRP, right = -fromCenter.
        center = move(position, fromBow - length / 2, -fromCenter, bearing);
    }
    return { valid: true, source, reference: reference.kind, center,
        bow: bearing === null || !dimensionsValid ? null : move(center, length / 2, 0, bearing),
        bowStatus: !dimensionsValid ? 'MISSING_DIMENSIONS' : bearing === null ? 'MISSING_HEADING' : 'VALID',
        hull: dimensionsValid ? { length, beam, bow: length / 2, stern: length / 2, port: beam / 2, starboard: beam / 2 } : null };
}

module.exports = { move, separationMeters, displacementOnVesselAxes, resolveReference, vesselReference };
