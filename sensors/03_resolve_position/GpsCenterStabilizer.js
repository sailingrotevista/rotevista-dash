'use strict';

const { separationMeters } = require('./VesselPositionResolver');

// Operates only on verified CCRP fixes, never on antenna coordinates. The
// original source/timestamp remain authoritative; repeated reads do not move
// the filter or manufacture observations.
class GpsCenterStabilizer {
    constructor() { this.last = null; }
    clear() { this.last = null; }

    observe(center, source, timestamp, speedMps) {
        if (!center || !Number.isFinite(center.latitude) || !Number.isFinite(center.longitude) ||
            typeof source !== 'string' || !Number.isFinite(timestamp)) {
            this.clear();
            return null;
        }
        const rawCenter = { latitude: center.latitude, longitude: center.longitude };
        const previous = this.last;
        if (previous && source === previous.source && timestamp === previous.timestamp)
            return { center: { ...previous.center }, rawCenter, alpha: 0, reset: false,
                offsetMeters: separationMeters(rawCenter, previous.center) };
        const gap = previous ? timestamp - previous.timestamp : null;
        const reset = !previous || source !== previous.source || !Number.isFinite(gap) || gap <= 0 || gap > 10000 ||
            separationMeters(previous.center, rawCenter) > 50;
        let alpha = 1;
        let filtered = rawCenter;
        if (!reset) {
            const knots = Number.isFinite(speedMps) && speedMps >= 0 ? speedMps * 1.9438444924406 : 3;
            const base = knots <= 1 ? .15 : knots >= 3 ? .65 : .15 + (knots - 1) * .25;
            alpha = 1 - (1 - base) ** (gap / 1000);
            filtered = { latitude: previous.center.latitude + (rawCenter.latitude - previous.center.latitude) * alpha,
                longitude: previous.center.longitude + (rawCenter.longitude - previous.center.longitude) * alpha };
        }
        this.last = { center: filtered, source, timestamp };
        return { center: { ...filtered }, rawCenter, alpha, reset,
            offsetMeters: separationMeters(rawCenter, filtered) };
    }
}

module.exports = { GpsCenterStabilizer };
