'use strict';

// Read the order configured in Signal K without duplicating it in Dash.
// The normalizer still rejects unusable fixes and compares source quality.
function positionPriority(settings, observedSources) {
    const observed = new Set(observedSources);
    const overrides = settings?.priorityOverrides?.['navigation.position'] ||
        settings?.sourcePriorities?.['navigation.position'];
    const rows = Array.isArray(overrides) && overrides.length ? overrides :
        (settings?.priorityGroups || []).filter(group => group?.inactive !== true &&
            Array.isArray(group?.sources) && group.sources.some(source => observed.has(source)))
            .flatMap(group => group.sources);
    const ordered = [];
    for (const row of rows) {
        const source = typeof row === 'string' ? row : row?.sourceRef;
        if (typeof source === 'string' && observed.has(source) && !ordered.includes(source)) ordered.push(source);
    }
    return ordered;
}

function positionPriorityPolicy(settings, observedSources) {
    const sources = positionPriority(settings, observedSources);
    const configured = settings?.priorityDefaults?.fallbackMs;
    const fallbackMs = Number.isFinite(configured) && configured > 0 ? configured : 15000;
    const overrides = settings?.priorityOverrides?.['navigation.position'] ||
        settings?.sourcePriorities?.['navigation.position'];
    const timeouts = {};
    if (Array.isArray(overrides)) for (const row of overrides) {
        if (sources.includes(row?.sourceRef) && Number.isFinite(row.timeout) && row.timeout > 0)
            timeouts[row.sourceRef] = row.timeout;
    }
    return { sources, fallbackMs, timeouts };
}

module.exports = { positionPriority, positionPriorityPolicy };
