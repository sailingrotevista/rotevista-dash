'use strict';

const { positionPriorityPolicy } = require('./02_select/SignalKPositionPriority');
const { vesselReference, separationMeters, displacementOnVesselAxes, move } = require('./03_resolve_position/VesselPositionResolver');
const { GpsCenterStabilizer } = require('./03_resolve_position/GpsCenterStabilizer');
const { GpsTrajectoryGuard } = require('./03_resolve_position/GpsTrajectoryGuard');
const { checkGnssConfiguration } = require('./03_resolve_position/GnssConfigurationCheck');
const angularSensorPaths = require('../shared/angularSensorPaths.json');

function createSensorPipeline({ app, sensorNormalizer, sensorDerivedData, aisEngine, windEngine }) {
    let latestVesselReference = null;
    const gpsCenterStabilizer = new GpsCenterStabilizer();
    const gpsTrajectoryGuard = new GpsTrajectoryGuard();

    function resolveVesselPosition(measurements, now) {
        const position = measurements?.['navigation.position'];
        const heading = measurements?.['navigation.headingTrue'];
        const headingReady = heading?.valid === true && Number.isFinite(heading.timestamp) &&
            heading.timestamp <= now && now < heading.expiresAt &&
            Math.abs(heading.timestamp - position?.timestamp) <= 5000;
        const geometry = aisEngine.getOwnGeometry?.() || {};
        const settings = app.config?.settings;
        const result = vesselReference(position?.valid === true && now < position.expiresAt ? position.value : null,
            position?.source, headingReady ? heading.value : null, geometry, settings);
        if (!result.valid && ['UNRESOLVED_REFERENCE','TRAJECTORY_PENDING'].includes(position?.status))
            result.reason = position.reason || position.status;
        const configuredSource = settings?.gnssSensors?.find(sensor =>
            `${sensor?.sensorId}.ccrp` === position?.source)?.$source || position?.source;
        const speedMps = sensorNormalizer.getGpsSourceSog?.(configuredSource, position?.timestamp) ?? null;
        const stabilized = result.valid
            ? gpsCenterStabilizer.observe(result.center, position.source, position.timestamp, speedMps)
            : (gpsCenterStabilizer.clear(), null);
        if (stabilized) {
            result.rawCenter = { ...result.center };
            result.center = stabilized.center;
            result.stabilization = { alpha: stabilized.alpha, reset: stabilized.reset,
                offsetMeters: stabilized.offsetMeters };
            if (result.bow && headingReady)
                result.bow = move(result.center, result.hull.bow, 0, heading.value);
        }
        const selectedSensor = settings?.gnssSensors?.find(sensor => sensor?.$source === position?.source ||
            `${sensor?.sensorId}.ccrp` === position?.source);
        const sourceChecks = (sensorNormalizer.getUsableGpsFixes?.(now) || []).map(fix => {
            const comparable = headingReady && Math.abs(fix.timestamp - position.timestamp) <= 5000;
            const candidate = vesselReference(fix.value, fix.source, comparable ? heading.value : null, geometry, settings);
            const trajectory = candidate.valid
                ? gpsTrajectoryGuard.observe(fix.source, candidate.center, fix.timestamp) : null;
            const timeSkewMs = Number.isFinite(fix.timestamp) && Number.isFinite(position?.timestamp)
                ? fix.timestamp - position.timestamp : null;
            const axesComparable = result.valid && candidate.valid && headingReady && Number.isFinite(timeSkewMs) &&
                Math.abs(timeSkewMs) <= 2000 && Math.abs(heading.timestamp - fix.timestamp) <= 2000 &&
                Math.abs(heading.timestamp - position.timestamp) <= 2000;
            const axes = axesComparable
                ? displacementOnVesselAxes(result.rawCenter || result.center, candidate.center, heading.value) : null;
            const candidateSensor = settings?.gnssSensors?.find(sensor => sensor?.$source === fix.source ||
                `${sensor?.sensorId}.ccrp` === fix.source);
            return { source: fix.source, timestamp: fix.timestamp, selected: fix.selected,
                reference: candidate.reference, valid: candidate.valid, reason: candidate.reason ?? null,
                trajectoryAccepted: trajectory?.accepted ?? null,
                trajectoryReason: trajectory?.reason ?? null,
                timeSkewMs, sameAntennaAsSelected: Boolean(selectedSensor && candidateSensor && selectedSensor === candidateSensor),
                forwardMeters: axes?.forwardMeters ?? null, starboardMeters: axes?.starboardMeters ?? null,
                separationMeters: result.valid && candidate.valid && comparable
                    ? separationMeters(candidate.center, result.rawCenter || result.center) : null };
        });
        return { ...result, configurationCheck: checkGnssConfiguration(settings, geometry, position?.source, sourceChecks),
            timestamp: position?.timestamp ?? null,
            headingTimestamp: headingReady ? heading.timestamp : null,
            positionExpiresAt: position?.expiresAt ?? null, sourceChecks };
    }

    function process(now) {
        const observedSources = sensorNormalizer.getSourceDiagnostics(now).map(item => item.source);
        const priority = positionPriorityPolicy(app.config?.settings, observedSources);
        sensorNormalizer.setGpsSourcePriority?.(priority.sources, priority.fallbackMs, priority.timeouts);
        const geometry = aisEngine.getOwnGeometry?.() || {};
        const settings = app.config?.settings;
        const snapshot = sensorNormalizer.tick(now, (fix, heading) => {
            const headingReady = heading?.valid === true && Number.isFinite(heading.timestamp) &&
                heading.timestamp <= now && now < heading.expiresAt &&
                Math.abs(heading.timestamp - fix.timestamp) <= 5000;
            const reference = vesselReference(fix.value, fix.source, headingReady ? heading.value : null,
                geometry, settings);
            if (!reference.valid) return false;
            const trajectory = gpsTrajectoryGuard.observe(fix.source, reference.center, fix.timestamp);
            return trajectory.accepted ? true : 'pending';
        });
        if (!snapshot) return;
        latestVesselReference = resolveVesselPosition(snapshot.measurements, now);
        const receivedPosition = snapshot.measurements['navigation.position'];
        if (latestVesselReference.valid && receivedPosition?.valid) {
            snapshot.measurements['navigation.position'] = {
                ...receivedPosition, rawValue: { ...receivedPosition.value },
                value: { ...latestVesselReference.center }, reference: 'ccrp', kind: 'corrected',
            };
        } else if (receivedPosition?.valid) {
            // Keep navigation available, but never claim this antenna fix is a verified CCRP.
            snapshot.measurements['navigation.position'] = {
                ...receivedPosition, rawValue: { ...receivedPosition.value },
                status: 'PROVISIONAL_REFERENCE', kind: 'measured',
                reference: latestVesselReference.reference || 'unknown',
                reason: latestVesselReference.reason || 'UNKNOWN_REFERENCE',
            };
        }
        aisEngine.setResolvedVesselReference?.(latestVesselReference);
        const derived = sensorDerivedData.process(snapshot);
        windEngine.applyNormalizedPosition(derived.measurements['navigation.position'], now);
        windEngine.applyNormalizedSog(derived.measurements['navigation.speedOverGround'], now);
        windEngine.applyNormalizedAws(derived.measurements['environment.wind.speedApparent'], now);
        windEngine.applyNormalizedStw(derived.measurements['navigation.speedThroughWater'], now);
        windEngine.applyNormalizedTws(derived.measurements['environment.wind.speedTrue'], now);
        windEngine.applyNormalizedDepth(derived.measurements['environment.depth.belowTransducer'], now);
        for (const path of Object.keys(angularSensorPaths)) windEngine.applyNormalizedAngle(path, derived.measurements[path], now);
        windEngine.applyDerivedVmg(derived.derived.vmg);
    }

    function clear() {
        latestVesselReference = null;
        gpsCenterStabilizer.clear();
        gpsTrajectoryGuard.clear();
        aisEngine.setResolvedVesselReference?.(null);
    }

    return { process, clear, getVesselReference: () => latestVesselReference };
}

module.exports = { createSensorPipeline };
