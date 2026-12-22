'use strict';

const KEY = Symbol.for('sailingrotevista.dash.api.v1');
const BASE = '/rotevista/api/v1';
const UNITS = {
    'navigation.position': 'WGS84', 'navigation.speedOverGround': 'm/s',
    'navigation.speedThroughWater': 'm/s', 'navigation.courseOverGroundTrue': 'rad',
    'navigation.headingTrue': 'rad', 'navigation.headingMagnetic': 'rad',
    'environment.wind.speedApparent': 'm/s', 'environment.wind.speedTrue': 'm/s',
    'environment.wind.angleApparent': 'rad', 'environment.wind.angleTrueWater': 'rad',
    'environment.wind.directionTrue': 'rad', 'environment.depth.belowTransducer': 'm',
};
const CHANNELS = ['stw', 'sog', 'depth', 'tws', 'vmg', 'aws', 'twd'];
const clone = value => structuredClone(value);

function measurement(path, m, now) {
    if (!m) return { value: null, unit: UNITS[path], timestamp: null, source: null,
        valid: false, expiresAt: null, status: 'UNAVAILABLE', kind: 'measured' };
    const expired = Number.isFinite(m.expiresAt) && now >= m.expiresAt;
    const valid = m.valid === true && !expired;
    return { ...m, value: valid ? m.value : null, unit: UNITS[path], valid,
        status: expired ? 'STALE' : m.status, kind: 'measured' };
}

function createRotevistaApi() {
    let active = false, frame = null, histories = {}, config = {};
    const listeners = new Set();
    function notify(event) {
        for (const listener of [...listeners]) {
            try { listener(Object.freeze(event)); } catch { /* Consumers cannot interrupt Dash. */ }
        }
    }
    function state(now = Date.now()) {
        if (!active || !frame) return null;
        const { sensors, targets, targetCount, alerts, motion, diagnostics, sampledAt, harborClusters, topThreat, windReadings, sensorError } = frame;
        if (now - sampledAt > 5000) return null;
        const measurements = Object.fromEntries(Object.keys(UNITS).map(path =>
            [path, measurement(path, sensors?.measurements?.[path], now)]));
        const group = prefix => Object.fromEntries(Object.entries(measurements)
            .filter(([path]) => path.startsWith(prefix)).map(([path, m]) => [path.slice(prefix.length), m]));
        const derived = sensors?.derived?.vmg;
        const vmg = derived ? { ...derived, unit: 'm/s', kind: 'derived',
            ...(Number.isFinite(derived.expiresAt) && now >= derived.expiresAt ? { value: null, valid: false, status: 'STALE' } : {}) } : null;
        const derivedWind = {};
        for (const [name, value, unit] of [
            ['speedTrue', windReadings?.tws, 'm/s'],
            ['angleTrueWater', windReadings?.twa, 'rad'],
            ['directionTrue', windReadings?.twd, 'rad'],
        ]) {
            if (Number.isFinite(value) && windReadings?.derived?.[name] === true) {
                const paths = windReadings?.dependencies?.[name] || [];
                const inputs = paths.map(path => ({ path, source: measurements[path]?.source ?? null,
                    timestamp: measurements[path]?.timestamp ?? null, expiresAt: measurements[path]?.expiresAt ?? null }));
                const timed = inputs.length > 0 && inputs.every(i => Number.isFinite(i.timestamp) && Number.isFinite(i.expiresAt));
                const deadlines = inputs.map(i => i.expiresAt).filter(Number.isFinite);
                const expiresAt = deadlines.length ? Math.min(...deadlines) : null;
                const valid = expiresAt === null || now < expiresAt;
                const normalized = name === 'directionTrue' ? ((value % (2*Math.PI))+2*Math.PI)%(2*Math.PI) : value;
                derivedWind[name] = { value: valid ? normalized : null, unit, kind: 'derived', source: 'DASH',
                    timestamp: timed ? Math.min(...inputs.map(i => i.timestamp)) : null,
                    expiresAt, inputs, valid, status: valid ? 'VALID' : 'STALE' };
            }
        }
        const aisStatus = diagnostics?.status === 'INITIALIZING' ? 'initializing'
            : diagnostics?.status === 'ERROR' ? 'error'
            : diagnostics?.status === 'WAITING_OWN_GPS' ? 'absent'
            : !diagnostics ? 'absent'
            : Number.isFinite(Date.parse(diagnostics.lastRun)) && now - Date.parse(diagnostics.lastRun) > 60000 ? 'stale' : 'available';
        const currentTargets = aisStatus === 'available' ? targets : [];
        return { version: 1, mode: 'live', sampledAt, navigation: { ...group('navigation.'), motion, vmg },
            environment: { wind: group('environment.wind.'), depth: group('environment.depth.'), derivedWind },
            ais: { targets: currentTargets, targetCount, truncated: targetCount > targets.length, diagnostics,
                harborClusters, topThreat: aisStatus === 'available' ? topThreat : null, sharedAlerts: alerts }, alerts, config,
            health: { navigation: sensorError ? 'error' : statusOf(measurements['navigation.position']),
                wind: sensorError ? 'error' : statusOf(measurements['environment.wind.speedApparent']),
                depth: sensorError ? 'error' : statusOf(measurements['environment.depth.belowTransducer']),
                ais: aisStatus } };
    }
    const api = Object.freeze({ version: 1,
        getState: () => clone(state()),
        getNavigation: () => clone(state()?.navigation ?? null),
        getEnvironment: () => clone(state()?.environment ?? null),
        getAis: () => clone(state()?.ais ?? null),
        getTracks: () => clone(tracks()),
        subscribe(listener) {
            if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
            if (!active) return () => {};
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    });
    function tracks() {
        return active && frame && Date.now() - frame.sampledAt <= 5000 ? frame.targets.filter(t => Array.isArray(t.trail) && t.trail.length)
            .map(t => ({ id: t.id, points: t.trail })) : [];
    }
    return {
        start() {
            if (globalThis[KEY] && globalThis[KEY] !== api) throw new Error('Rotevista API already registered');
            active = true;
            globalThis[KEY] = api;
        },
        update(input) {
            if (!active) return;
            const targets = input.frame.targets || [];
            frame = clone({ ...input.frame, targetCount: targets.length,
                targets: targets.slice(0, 500).map(t => ({ ...t,
                    mmsi: typeof t.id === 'string' ? t.id.match(/(?:^|:)mmsi:(\d{9})$/i)?.[1] ?? null : null,
                    trail: Array.isArray(t.trail) ? t.trail.slice(-100) : [] })) });
            histories = clone(input.histories || {});
            config = clone(input.config || {});
            notify({ type: 'update', sampledAt: frame.sampledAt, version: 1 });
        },
        stop() {
            active = false;
            frame = null; histories = {}; config = {};
            if (globalThis[KEY] === api) delete globalThis[KEY];
            notify({ type: 'stopped', version: 1 });
            listeners.clear();
        },
        read(endpoint, query = {}) {
            const s = state();
            if (!s) return { status: 503, body: { error: 'Dash is unavailable' } };
            if (endpoint === 'state') return { status: 200, body: clone(s) };
            if (endpoint === 'ais/tracks') {
                const parse = v => typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
                const from = query.from === undefined ? 0 : parse(query.from);
                const to = query.to === undefined ? Number.MAX_SAFE_INTEGER : parse(query.to);
                const limit = query.limit === undefined ? 100 : parse(query.limit);
                if (![from, to, limit].every(Number.isSafeInteger) || from > to || limit < 1 || limit > 100)
                    return { status: 400, body: { error: 'Invalid track range or limit' } };
                const selected = tracks().filter(t => query.id === undefined || t.id === query.id)
                    .map(t => ({ id: t.id, points: t.points.filter(p => p.t >= from && p.t <= to).slice(-limit) }))
                    .filter(t => t.points.length);
                return { status: 200, body: clone({ version: 1, tracks: selected }) };
            }
            if (['navigation', 'environment', 'ais', 'alerts', 'config', 'health'].includes(endpoint))
                return { status: 200, body: clone({ version: 1, sampledAt: s.sampledAt, [endpoint]: s[endpoint] }) };
            if (endpoint === 'history') {
                const { channel, from, to, limit } = query;
                if (!CHANNELS.includes(channel)) return { status: 400, body: { error: 'Invalid history channel' } };
                const parse = v => typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
                const start = from === undefined ? 0 : parse(from), end = to === undefined ? Number.MAX_SAFE_INTEGER : parse(to);
                const max = limit === undefined ? 200 : parse(limit);
                if (![start, end, max].every(Number.isSafeInteger) || start > end || max < 1 || max > 1000)
                    return { status: 400, body: { error: 'Invalid history range or limit' } };
                const points = (histories[channel] || []).filter(p => p.time >= start && p.time <= end).slice(-max);
                return { status: 200, body: clone({ version: 1, channel, unit: channel === 'depth' ? 'm' : channel === 'twd' ? 'rad' : 'kn', points }) };
            }
            return { status: 404, body: { error: 'Unknown endpoint' } };
        },
        interface: api,
    };
}

function statusOf(m) {
    return m?.valid ? 'available' : m?.status === 'STALE' ? 'stale' : 'absent';
}

function registerApiRoutes(app, service) {
    for (const endpoint of ['state', 'navigation', 'environment', 'ais', 'ais/tracks', 'history', 'alerts', 'config', 'health']) {
        app.get(`${BASE}/${endpoint}`, (req, res) => {
            res.header('Cache-Control', 'no-store');
            const result = service.read(endpoint, req.query || {});
            return res.status(result.status).json(result.body);
        });
    }
}

module.exports = { createRotevistaApi, registerApiRoutes, BASE };
