'use strict';

const MODES = new Set(['off', 'replace', 'both']);

// Diagnostic evidence only. A matching configuration cannot prove where an
// antenna is physically mounted, or that an in-place fix was actually corrected.
function checkGnssConfiguration(settings, geometry, selectedSource, sourceChecks = []) {
    const sensors = Array.isArray(settings?.gnssSensors) ? settings.gnssSensors : [];
    const mode = settings?.gnssCorrection ?? 'off';
    const issues = [];
    const add = (code, severity, source = null) => issues.push({code, severity, source});
    if (!MODES.has(mode)) add('UNKNOWN_CORRECTION_MODE', 'error');
    if (!sensors.length) add('NO_GNSS_ANTENNAS', 'error');
    const rawSources = new Set(), copySources = new Set();
    for (const sensor of sensors) {
        const raw = sensor?.$source;
        const id = sensor?.sensorId;
        if (typeof raw !== 'string' || !raw.length || typeof id !== 'string' || !id.length) {
            add('INCOMPLETE_ANTENNA_IDENTITY', 'error', raw ?? null);
            continue;
        }
        const copy = `${id}.ccrp`;
        if (rawSources.has(raw) || copySources.has(copy) || rawSources.has(copy) || copySources.has(raw))
            add('DUPLICATE_ANTENNA_IDENTITY', 'error', raw);
        rawSources.add(raw);
        copySources.add(copy);
        if (!Number.isFinite(sensor.fromBow) || !Number.isFinite(sensor.fromCenter))
            add('MISSING_ANTENNA_OFFSET', 'error', raw);
        else if (Number.isFinite(geometry?.length) && Number.isFinite(geometry?.beam) &&
            (sensor.fromBow < 0 || sensor.fromBow > geometry.length ||
                Math.abs(sensor.fromCenter) > geometry.beam / 2))
            add('ANTENNA_OFFSET_OUTSIDE_HULL', 'error', raw);
    }
    if (!Number.isFinite(geometry?.length) || geometry.length <= 0 ||
        !Number.isFinite(geometry?.beam) || geometry.beam <= 0)
        add('MISSING_VESSEL_DIMENSIONS', 'error');
    if (typeof selectedSource === 'string' && !rawSources.has(selectedSource) && !copySources.has(selectedSource))
        add('UNCONFIGURED_SELECTED_SOURCE', 'error', selectedSource);
    if (copySources.has(selectedSource) && mode !== 'both')
        add('UNEXPECTED_CORRECTED_COPY', 'error', selectedSource);
    for (const check of sourceChecks) {
        if (mode !== 'both' && copySources.has(check.source) && check.source !== selectedSource)
            add('UNEXPECTED_CORRECTED_COPY', 'error', check.source);
        if (check.source === selectedSource || !Number.isFinite(check.separationMeters) ||
            !Number.isFinite(check.timeSkewMs) || Math.abs(check.timeSkewMs) > 2000) continue;
        if (check.sameAntennaAsSelected && check.separationMeters > 5)
            add('RAW_COPY_DISAGREEMENT', 'warning', check.source);
        else if (!check.sameAntennaAsSelected && check.separationMeters > 10)
            add('ANTENNA_CENTER_DISAGREEMENT', 'warning', check.source);
    }
    if (mode === 'off' && sensors.length) add('SIGNALK_CCRP_NOT_PUBLISHED', 'warning');
    return {mode, status: issues.some(issue => issue.severity === 'error') ? 'error' :
        issues.length ? 'warning' : 'unverified', issues};
}

module.exports = {checkGnssConfiguration};
