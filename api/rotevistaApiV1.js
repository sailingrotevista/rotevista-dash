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
const parseInteger = v => typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;

function usableValue(path, value) {
    if (path === 'navigation.position') return Number.isFinite(value?.latitude) && Number.isFinite(value?.longitude) &&
        Math.abs(value.latitude) <= 90 && Math.abs(value.longitude) <= 180;
    return Number.isFinite(value);
}
function measurement(path, m, now) {
    if (!m) return { value: null, unit: UNITS[path], timestamp: null, source: null,
        valid: false, expiresAt: null, status: 'UNAVAILABLE', kind: 'measured' };
    const expired = Number.isFinite(m.expiresAt) && now >= m.expiresAt;
    const documented = Number.isFinite(m.timestamp) && Number.isFinite(m.expiresAt) &&
        m.expiresAt >= m.timestamp && typeof m.source === 'string' && m.source.length > 0;
    const valid = m.valid === true && documented && usableValue(path, m.value) && m.timestamp <= now && !expired;
    return { ...m, value: valid ? m.value : null, unit: UNITS[path], valid,
        status: expired ? 'STALE' : m.valid === true && !valid ? 'INCOMPLETE' : m.status, kind: m.kind || 'measured' };
}

function derivedWind(readings, sensors, now) {
    const result = {};
    for (const [name, value, unit] of [
        ['speedTrue', readings?.tws, 'm/s'], ['angleTrueWater', readings?.twa, 'rad'],
        ['directionTrue', readings?.twd, 'rad'],
    ]) {
        if (!Number.isFinite(value) || readings?.derived?.[name] !== true) continue;
        const paths = readings.dependencies?.[name] || [];
        const inputs = paths.map(path => {
            const m = sensors?.measurements?.[path];
            return { path, source: m?.source ?? null, timestamp: m?.timestamp ?? null,
                expiresAt: m?.expiresAt ?? null, sourceValid: m?.valid === true && usableValue(path, m.value),
                valid: m?.valid === true && usableValue(path, m.value) && Number.isFinite(m.timestamp) && m.timestamp <= now &&
                    Number.isFinite(m.expiresAt) && now < m.expiresAt };
        });
        const model = readings.models?.[name] || null;
        const has = path => paths.includes(path);
        const apparent = has('environment.wind.speedApparent') && has('environment.wind.angleApparent');
        const speed = has('navigation.speedThroughWater') || has('navigation.speedOverGround');
        const headingComplete = (!has('navigation.headingMagnetic') || (model && has('navigation.position'))) &&
            (!has('navigation.courseOverGroundTrue') || has('navigation.speedOverGround'));
        const required = name === 'directionTrue'
            ? (has('environment.wind.angleTrueWater') || (apparent && speed)) &&
                (has('navigation.headingTrue') || has('navigation.headingMagnetic') || has('navigation.courseOverGroundTrue')) && headingComplete
            : apparent && speed;
        const complete = required && !readings.incomplete?.[name] && inputs.length > 0 &&
            inputs.every(i => i.sourceValid && typeof i.source === 'string' && i.source.length &&
                Number.isFinite(i.timestamp) && Number.isFinite(i.expiresAt) && i.expiresAt >= i.timestamp) &&
            (!model || (typeof model.name === 'string' && Number.isFinite(model.expiresAt)));
        const expired = inputs.some(i => Number.isFinite(i.expiresAt) && now >= i.expiresAt) ||
            Boolean(model && now >= model.expiresAt);
        const future = inputs.some(i => Number.isFinite(i.timestamp) && i.timestamp > now);
        const valid = Boolean(complete && !expired && !future);
        const normalized = name === 'directionTrue' ? ((value % (2*Math.PI))+2*Math.PI)%(2*Math.PI) : value;
        result[name] = { value: valid ? normalized : null, unit, kind: 'derived', source: 'DASH',
            timestamp: complete ? Math.min(...inputs.map(i => i.timestamp)) : null,
            expiresAt: complete ? Math.min(...inputs.map(i => i.expiresAt), model?.expiresAt ?? Infinity) : null,
            inputs, ...(model ? { model } : {}), valid,
            status: expired ? 'STALE' : valid ? 'VALID' : 'INCOMPLETE',
            ...(!complete && !expired ? { estimate: normalized, reason: 'Incomplete input provenance or fallback without boat speed' } : {}) };
    }
    return result;
}

function createRotevistaApi({ cloneValue = structuredClone, clock = Date.now } = {}) {
    let active = false, frame = null, histories = {}, config = {};
    let targetSource, trackSource, targets = [], tracks = [];
    const memo = new Map();
    const listeners = new Set();
    function notify(event) {
        for (const listener of [...listeners]) {
            try { listener(Object.freeze(event)); } catch { /* Consumers cannot interrupt Dash. */ }
        }
    }
    function available(now = clock()) {
        return active && frame && now >= frame.sampledAt && now - frame.sampledAt <= 5000;
    }
    function aisAvailability(now) {
        const d = frame.diagnostics;
        if (d?.status === 'ERROR') return 'error';
        if (!d || d.status === 'INITIALIZING') return 'initializing';
        if (d.status === 'WAITING_OWN_GPS') return 'waiting-own-gps';
        if (!measurement('navigation.position', frame.sensors?.measurements?.['navigation.position'], now).valid)
            return 'waiting-own-gps';
        const lastRun = Date.parse(d.lastRun);
        if (!Number.isFinite(lastRun) || now < lastRun || now - lastRun > (frame.aisMaxAgeMs ?? 60000))
            return 'stale';
        return d.status === 'RUNNING' ? 'available' : 'stale';
    }
    function group(prefix, now) {
        return Object.fromEntries(Object.keys(UNITS).filter(path => path.startsWith(prefix)).map(path =>
            [path.slice(prefix.length), measurement(path, frame.sensors?.measurements?.[path], now)]));
    }
    function navigation(now) {
        const derived = frame.sensors?.derived?.vmg;
        const vmg = derived ? { ...derived, unit: 'm/s', kind: 'derived',
            ...(Number.isFinite(derived.expiresAt) && now >= derived.expiresAt ? { value: null, valid: false, status: 'STALE' } : {}) } : null;
        return { ...group('navigation.', now), motion: frame.motion, vmg,
            gpsSources: frame.gpsSources || [],
            vesselReference: frame.vesselReference?.valid === true &&
                Number.isFinite(frame.vesselReference.positionExpiresAt) && now >= frame.vesselReference.positionExpiresAt
                ? { ...frame.vesselReference, valid: false, reason: 'STALE_FIX', center: null, bow: null }
                : frame.vesselReference || null };
    }
    function environment(now) {
        return { wind: group('environment.wind.', now), depth: group('environment.depth.', now),
            derivedWind: derivedWind(frame.windReadings, frame.sensors, now) };
    }
    function ais(now) {
        const availability = aisAvailability(now), current = availability === 'available';
        return { targets: current ? targets : [], targetCount: current ? frame.targetCount : 0,
            truncated: current && frame.targetCount > targets.length, availability,
            diagnostics: frame.diagnostics, harborClusters: current ? frame.harborClusters : [],
            topThreat: current ? frame.topThreat : null, sharedAlerts: frame.alerts };
    }
    function historicalTracks(now) {
        const availability = aisAvailability(now);
        return tracks.map(t => ({ id: t.id, historical: true, availability,
            points: t.points.filter(p => p.t <= now && p.t >= now - t.retentionMs) }))
            .filter(t => t.points.length);
    }
    function health(now) {
        const status = path => frame.sensorError ? 'error' : statusOf(measurement(path, frame.sensors?.measurements?.[path], now));
        return { navigation: status('navigation.position'), wind: status('environment.wind.speedApparent'),
            depth: status('environment.depth.belowTransducer'), ais: aisAvailability(now) };
    }
    function state(now) {
        return { version: 1, mode: 'live', sampledAt: frame.sampledAt, navigation: navigation(now),
            environment: environment(now), ais: ais(now), alerts: frame.alerts, config, health: health(now) };
    }
    const copy = value => cloneValue(value);
    function copyChanged(key, value) {
        const previous = memo.get(key);
        if (previous && previous.source === value) return previous.copy;
        const result = copy(value);
        memo.set(key, { source: value, copy: result });
        return result;
    }
    function get(reader, fallback = null) {
        const now = clock();
        return available(now) ? copy(reader(now)) : fallback;
    }
    const api = Object.freeze({ version: 1,
        getState: () => get(state),
        getNavigation: () => get(navigation),
        getEnvironment: () => get(environment),
        getAis: () => get(ais),
        getTracks: () => get(historicalTracks, []),
        subscribe(listener) {
            if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
            if (!active) return () => {};
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    });
    function read(endpoint, query = {}) {
        const now = clock();
        if (!available(now)) return { status: 503, body: { error: 'Dash is unavailable' } };
        if (endpoint === 'state') return { status: 200, body: copy(state(now)) };
        if (endpoint === 'ais/tracks') {
            const from = query.from === undefined ? 0 : parseInteger(query.from);
            const to = query.to === undefined ? Number.MAX_SAFE_INTEGER : parseInteger(query.to);
            const limit = query.limit === undefined ? 100 : parseInteger(query.limit);
            if (![from, to, limit].every(Number.isSafeInteger) || from > to || limit < 1 || limit > 100)
                return { status: 400, body: { error: 'Invalid track range or limit' } };
            const selected = historicalTracks(now).filter(t => query.id === undefined || t.id === query.id)
                .map(t => ({ ...t, points: t.points.filter(p => p.t >= from && p.t <= to).slice(-limit) }))
                .filter(t => t.points.length);
            return { status: 200, body: copy({ version: 1, tracks: selected }) };
        }
        if (endpoint === 'history') {
            const { channel, from, to, limit } = query;
            if (!CHANNELS.includes(channel)) return { status: 400, body: { error: 'Invalid history channel' } };
            const start = from === undefined ? 0 : parseInteger(from), end = to === undefined ? Number.MAX_SAFE_INTEGER : parseInteger(to);
            const max = limit === undefined ? 200 : parseInteger(limit);
            if (![start, end, max].every(Number.isSafeInteger) || start > end || max < 1 || max > 1000)
                return { status: 400, body: { error: 'Invalid history range or limit' } };
            const points = (histories[channel] || []).filter(p => p.time >= start && p.time <= end).slice(-max);
            return { status: 200, body: copy({ version: 1, channel, unit: channel === 'depth' ? 'm' : channel === 'twd' ? 'rad' : 'kn', points }) };
        }
        const readers = { navigation, environment, ais, alerts: () => frame.alerts, config: () => config, health };
        if (Object.hasOwn(readers, endpoint))
            return { status: 200, body: copy({ version: 1, sampledAt: frame.sampledAt, [endpoint]: readers[endpoint](now) }) };
        return { status: 404, body: { error: 'Unknown endpoint' } };
    }
    return {
        start() {
            if (globalThis[KEY] && globalThis[KEY] !== api) throw new Error('Rotevista API already registered');
            active = true;
            globalThis[KEY] = api;
        },
        update(input) {
            if (!active) return;
            const f = input.frame;
            // AIS replaces its result arrays after a processing pass. Copy them
            // once per replacement, independently of the 1 Hz sensor clock.
            if (targetSource !== f.targets) {
                targetSource = f.targets;
                targets = copy((f.targets || []).slice(0, 500).map(t => ({ ...t,
                    mmsi: typeof t.id === 'string' ? t.id.match(/(?:^|:)mmsi:(\d{9})$/i)?.[1] ?? null : null,
                    positionKind: t.isProjected ? 'projected' : t.contactLost ? 'last-known' : 'reported',
                    positionObservedAt: t.reportedAis?.position?.timestamp ?? null,
                    positionSource: t.reportedAis?.position?.source ?? null,
                    anchorCenterKind: t.anchorCenter ? 'estimated' : null,
                    trailKind: 'historical',
                    trail: Array.isArray(t.trail) ? t.trail.slice(-100) : [] })));
            }
            if (trackSource !== input.tracks) {
                trackSource = input.tracks;
                tracks = copy((input.tracks || []).slice(0, 500));
            }
            const { banner, ...alertMetadata } = f.alerts || {};
            frame = { sampledAt: f.sampledAt, sensors: copy(f.sensors), sensorError: f.sensorError,
                vesselReference: f.vesselReference ? copy(f.vesselReference) : null,
                gpsSources: f.gpsSources ? copy(f.gpsSources) : [],
                windReadings: copy(f.windReadings), motion: copy(f.motion), diagnostics: copy(f.diagnostics),
                alerts: f.alerts ? { ...copy(alertMetadata), banner: copyChanged('banner', banner) } : f.alerts,
                harborClusters: copyChanged('clusters', f.harborClusters), topThreat: copyChanged('threat', f.topThreat),
                aisMaxAgeMs: f.aisMaxAgeMs, targetCount: (f.targets || []).length };
            // Histories are private engine buffers. Only a bounded selection is
            // copied when a reader requests it, within the same JS turn.
            histories = input.histories || {};
            config = copy(input.config || {});
            notify({ type: 'update', sampledAt: frame.sampledAt, version: 1 });
        },
        stop() {
            active = false;
            frame = null; histories = {}; config = {};
            targetSource = trackSource = undefined; targets = []; tracks = [];
            memo.clear();
            if (globalThis[KEY] === api) delete globalThis[KEY];
            notify({ type: 'stopped', version: 1 });
            listeners.clear();
        },
        read,
        interface: api,
    };
}

function statusOf(m) {
    return m?.valid ? 'available' : m?.status === 'STALE' ? 'stale' : 'absent';
}

function registerApiRoutes(app, service) {
    for (const endpoint of ['state', 'navigation', 'environment', 'ais', 'ais/tracks', 'history', 'alerts', 'config', 'health']) {
        app.get(BASE + '/' + endpoint, (req, res) => {
            res.header('Cache-Control', 'no-store');
            const result = service.read(endpoint, req.query || {});
            return res.status(result.status).json(result.body);
        });
    }
}
module.exports = { createRotevistaApi, registerApiRoutes, BASE };
