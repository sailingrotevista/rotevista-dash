'use strict';

const { separationMeters } = require('./VesselPositionResolver');

const median = values => {
    const ordered = values.slice().sort((a, b) => a - b);
    return ordered.length ? ordered[Math.floor(ordered.length / 2)] : 0;
};

// Per-source trajectory admission on unfiltered CCRP fixes. Raw GNSS validity
// and the normalizer's first jump gate remain upstream of this guard.
class GpsTrajectoryGuard {
    constructor() { this.sources = new Map(); }
    clear() { this.sources.clear(); }

    observe(source, center, timestamp) {
        if (typeof source !== 'string' || !Number.isFinite(timestamp) ||
            !Number.isFinite(center?.latitude) || !Number.isFinite(center?.longitude))
            return { accepted: false, reason: 'INVALID_CENTER' };
        for (const [id, old] of this.sources)
            if (timestamp - old.lastTimestamp > 1800000) this.sources.delete(id);
        let state = this.sources.get(source);
        if (!state) {
            if (this.sources.size >= 16) {
                const oldest = [...this.sources].sort((a,b)=>a[1].lastTimestamp-b[1].lastTimestamp)[0];
                this.sources.delete(oldest[0]);
            }
            state = { accepted: [], pending: [], lastTimestamp: null, lastDecision: null };
            this.sources.set(source, state);
        }
        if (timestamp === state.lastTimestamp) return state.lastDecision;
        if (state.lastTimestamp !== null && timestamp < state.lastTimestamp)
            return { accepted: false, reason: 'OLD_FIX' };
        const point = { ...center, timestamp };
        const last = state.accepted.at(-1);
        const gap = last ? (timestamp - last.timestamp) / 1000 : null;
        const steps = state.accepted.slice(-8).flatMap((p, index, list) => {
            if (!index) return [];
            const seconds = (p.timestamp - list[index - 1].timestamp) / 1000;
            const distance = separationMeters(p, list[index - 1]);
            return seconds > 0 && seconds <= 5 ? [{ speed: distance / seconds, distance }] : [];
        });
        const recentSpeed = Math.min(15 * 1852 / 3600, median(steps.map(step=>step.speed)));
        const typicalStep = median(steps.map(step=>step.distance));
        const tolerance = gap === null ? Infinity : Math.max(4, typicalStep * 2) +
            (recentSpeed + 2) * gap + .75 * gap * gap;
        let decision;
        if (!last || gap > 10 || separationMeters(last, point) <= tolerance) {
            state.pending = [];
            state.accepted.push(point);
            decision = { accepted: true, reason: !last || gap > 10 ? 'RESET' : 'TRAJECTORY' };
        } else {
            const previous = state.pending.at(-1);
            const pendingGap = previous ? (timestamp - previous.timestamp) / 1000 : null;
            const coherent = previous && pendingGap > 0 && pendingGap <= 5 &&
                timestamp - state.pending[0].timestamp <= 12000 &&
                separationMeters(previous, point) <= 10 + 15 * 1852 / 3600 * pendingGap;
            state.pending = coherent ? [...state.pending, point] : [point];
            if (state.pending.length >= 3) {
                state.accepted = state.pending;
                state.pending = [];
                decision = { accepted: true, reason: 'NEW_TRAJECTORY' };
            } else decision = { accepted: false, reason: 'TRAJECTORY_PENDING', pendingFixes: state.pending.length };
        }
        state.accepted = state.accepted.filter(p => timestamp - p.timestamp <= 20000).slice(-30);
        state.lastTimestamp = timestamp;
        state.lastDecision = decision;
        return decision;
    }
}

module.exports = { GpsTrajectoryGuard };
