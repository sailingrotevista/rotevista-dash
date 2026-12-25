'use strict';
const {AngleNormalizer,ANGLE_NORMALIZER_CONFIG}=require('./sensorNormalizer/AngleNormalizer');
const {StwNormalizer}=require('./sensorNormalizer/StwNormalizer');
const {TwsNormalizer}=require('./sensorNormalizer/TwsNormalizer');
const {DepthNormalizer}=require('./sensorNormalizer/DepthNormalizer');
const {AwsNormalizer}=require('./sensorNormalizer/AwsNormalizer');
const {SogNormalizer,SOG_NORMALIZER_CONFIG}=require('./sensorNormalizer/SogNormalizer');

const { GpsNormalizer, GPS_NORMALIZER_CONFIG, GPS_SCORE_WEIGHTS } = require('./sensorNormalizer/GpsNormalizer');

// Coordinates category-specific normalizers and exposes their shared snapshot.
// GPS, SOG, AWS, STW, received TWS, depth and instrument angles are migrated. DerivedData feeds the operational engines.
class SensorNormalizer {
    constructor(config = {}, scoreWeights = {}) {
        this.gps = new GpsNormalizer(config, scoreWeights);
        this.sog = new SogNormalizer();
        this.aws = new AwsNormalizer();
        this.stw = new StwNormalizer();
        this.tws = new TwsNormalizer();
        this.depth = new DepthNormalizer();
        this.angles = Object.fromEntries(Object.keys(ANGLE_NORMALIZER_CONFIG).map(path=>[path,new AngleNormalizer(path)]));
        this.scalarChannels = {
            ...this.angles,
            'navigation.speedOverGround':this.sog,
            'environment.wind.speedApparent':this.aws,
            'navigation.speedThroughWater':this.stw,
            'environment.wind.speedTrue':this.tws,
            'environment.depth.belowTransducer':this.depth,
        };
    }

    ingest(measurement) {
        const gpsAccepted=this.gps.ingest(measurement);
        const scalarAccepted=this.scalarChannels[measurement?.path]?.ingest(measurement) ?? false;
        return gpsAccepted || scalarAccepted;
    }
    tick(now = Date.now(), gpsCandidateCheck = null) {
        // Resolve heading once, before GPS selection, so antenna candidates can
        // be checked against the same heading delivered in the snapshot.
        const heading = gpsCandidateCheck ? this.angles['navigation.headingTrue'].tick(now) : null;
        const decisions = gpsCandidateCheck ? this.gps.getUsableFixes(now)
            .map(fix => ({ fix, source: fix.source, decision: gpsCandidateCheck(fix, heading) })) : [];
        const eligibleSources = new Set(decisions.filter(row => row.decision === true).map(row => row.source));
        const pending = decisions.some(row => row.decision === 'pending');
        // A missing antenna offset permits a provisional fix; a suspected jump does not.
        const provisional = gpsCandidateCheck && !eligibleSources.size && !pending && decisions.length > 0;
        const filtered = gpsCandidateCheck && !provisional ? eligibleSources : null;
        const snapshot=this.gps.tick(now, filtered);
        if(snapshot && gpsCandidateCheck && !eligibleSources.size && decisions.length) {
            const position=snapshot.measurements['navigation.position'];
            position.status=pending?'TRAJECTORY_PENDING':'PROVISIONAL_REFERENCE';
            position.reason=pending?'TRAJECTORY_PENDING':'NO_VERIFIED_CENTER';
            const diagnostic=decisions[0].fix;
            if (pending) {
                position.rawValue={...diagnostic.value};
                position.source=diagnostic.source;
                position.timestamp=diagnostic.timestamp;
            }
        }
        if(snapshot)for(const [path,normalizer] of Object.entries(this.scalarChannels))
            snapshot.measurements[path]=path==='navigation.headingTrue' && heading ? heading : normalizer.tick(now);
        return snapshot;
    }
    getAngleSourceDiagnostics(path, now = Date.now()) { return this.angles[path]?.getSourceDiagnostics(now) || []; }
    getStwSourceDiagnostics(now = Date.now()) { return this.stw.getSourceDiagnostics(now); }
    getTwsSourceDiagnostics(now = Date.now()) { return this.tws.getSourceDiagnostics(now); }
    getDepthSourceDiagnostics(now = Date.now()) { return this.depth.getSourceDiagnostics(now); }
    getAwsSourceDiagnostics(now = Date.now()) { return this.aws.getSourceDiagnostics(now); }
    getSogSourceDiagnostics(now = Date.now()) { return this.sog.getSourceDiagnostics(now); }
    getSourceDiagnostics(now = Date.now()) { return this.gps.getSourceDiagnostics(now); }
    getUsableGpsFixes(now = Date.now()) { return this.gps.getUsableFixes(now); }
    getGpsSourceSog(source, time) { return this.gps.getSourceSog(source,time); }
    setGpsSourcePriority(sources, fallbackMs, timeouts) { this.gps.setPreferredSources(sources, fallbackMs, timeouts); }
}

module.exports = { SOG_NORMALIZER_CONFIG, SensorNormalizer, GPS_NORMALIZER_CONFIG, GPS_SCORE_WEIGHTS };
