import { copyText } from '../utils/clipboard.mjs';
import { useEffect, useState } from 'react';
import { applyNormalizedSessionPosition } from '../utils/measurementReset.mjs';
import { resolveOwnShipNavigation } from '../utils/ownShipNavigation.mjs';
import policy from '../../shared/windDataPolicy.json';

// Read-only diagnostic; bounded local log, no server mode or source changes.
export function OwnGpsDebug() {
  const [rows, setRows] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const [referenceAdvice, setReferenceAdvice] = useState('Waiting for vessel reference data.');
  useEffect(() => {
    if (paused) return;
    let disposed = false, busy = false, controller: AbortController | null = null;
    let frame: any = null, key = '', received = 0, rtt = 0, error = '';
    const store = { raw: {}, timestamps: {}, positionExpiresAt:undefined as number | null | undefined };
    const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v.toFixed(0) : '--';
    const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
    const date = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? new Date(v).toISOString() : '--';
    const tick = () => {
      const now = Date.now();
      const p = frame?.raw?.['navigation.position'];
      const measurement = frame?.positionMeasurement;
      const reference = frame?.vesselReference;
      const timestamp = frame?.rawTimes?.['navigation.position'];
      const navigation = resolveOwnShipNavigation(store.raw, store.timestamps, now, policy, store.positionExpiresAt);
      const line = [new Date(now).toISOString(),
        `GPS ${navigation.position ? 'VALID' : 'STALE / UNAVAILABLE'}`,
        `mode=${frame?.mode ?? '--'} rev=${frame?.revision ?? '--'}`,
        `lat=${p?.latitude ?? '--'} lon=${p?.longitude ?? '--'}`,
        `received=${measurement?.rawValue?.latitude ?? '--'},${measurement?.rawValue?.longitude ?? '--'}`,
        `source=${measurement?.source ?? (frame?.mode === 'simulation' ? 'SIMULATION' : '--')}`,
        `sourceStatus=${measurement?.status ?? '--'} sourceValid=${measurement?.valid ?? '--'}`,
        `fix=${date(timestamp)}`,
        `expires=${date(measurement?.expiresAt)} window=${number(measurement?.validityMs)}ms`,
        `ageAtServer=${number(frame ? frame.serverNow - timestamp : null)}ms`,
        `ageHere=${number(now - store.timestamps['navigation.position'])}ms`,
        `responseAge=${received ? number(now - received) : '--'}ms RTT=${number(rtt)}ms`,
        `score=${number(measurement?.sourceScore)} reason=${measurement?.selectionReason ?? '--'}`,
        `CCRP=${reference?.valid ? 'VALID' : reference?.reason ?? '--'} ref=${reference?.reference ?? '--'}`,
        `GNSSconfig=${reference?.configurationCheck?.status ?? '--'} issues=${reference?.configurationCheck?.issues?.map((issue: any) => `${issue.code}${issue.source ? `:${issue.source}` : ''}`).join(',') || '--'}`,
        `center=${reference?.center?.latitude ?? '--'},${reference?.center?.longitude ?? '--'}`,
        `bow=${reference?.bow?.latitude ?? '--'},${reference?.bow?.longitude ?? '--'}`,
        `centerDiff=${(reference?.sourceChecks ?? []).filter((s: any) => Number.isFinite(s.separationMeters)).map((s: any) => `${s.source}:${s.separationMeters.toFixed(1)}m`).join(',') || '--'}`,
        `centerAxes=${(reference?.sourceChecks ?? []).filter((s: any) => s.source !== reference?.source)
          .map((s: any) => `${s.source}${s.sameAntennaAsSelected ? '(same antenna)' : ''}:` +
            (Number.isFinite(s.forwardMeters) && Number.isFinite(s.starboardMeters)
              ? `F${signed(s.forwardMeters)}m S${signed(s.starboardMeters)}m` : '--') +
            ` skew=${Number.isFinite(s.timeSkewMs) ? `${s.timeSkewMs}ms` : '--'}`)
          .join(',') || '--'}`,
        `sources=${(frame?.gpsSources ?? []).map((s: any) => `${s.source}:${s.eligible ? number(s.score) : 'unavailable'}${s.signalKPriorityRank ? `#${s.signalKPriorityRank}` : ''}${s.selected ? '*' : ''}`).join(',') || '--'}`,
        error ? `ERROR=${error}` : '',
      ].filter(Boolean).join(' | ');
      setRows(previous => [line, ...previous].slice(0, 300));
      if (busy) return;
      busy = true; controller = new AbortController();
      const abortController = controller;
      const started = performance.now();
      const timeout = setTimeout(() => abortController.abort(), 4000);
      void fetch('/rotevista-dashboard', {cache:'no-store',signal:abortController.signal})
        .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
        .then(next => {
          if (disposed) return;
          if (!Number.isFinite(next.serverNow) || !next.rawTimes) throw new Error('Invalid dashboard frame');
          received = Date.now(); rtt = performance.now() - started; error = ''; frame = next;
          const reason = next.vesselReference?.reason;
          const disagreement = next.vesselReference?.sourceChecks?.some((s: any) =>
            !s.sameAntennaAsSelected && Number.isFinite(s.forwardMeters) &&
            Number.isFinite(s.starboardMeters) && s.separationMeters > 10);
          const configurationIssue = next.vesselReference?.configurationCheck?.issues?.[0];
          setReferenceAdvice(configurationIssue?.code === 'SIGNALK_CCRP_NOT_PUBLISHED' ?
            'Signal K publishes the raw antenna position. Dash resolves its own vessel center; other apps need Signal K CCRP correction enabled to receive a center position.' : configurationIssue ?
            `GNSS configuration check: ${configurationIssue.code}${configurationIssue.source ? ` (${configurationIssue.source})` : ''}. Check Signal K antenna positions and CCRP mode.` :
            disagreement ? 'GPS sources disagree by more than 10 m at the vessel center. Check antenna offsets and CCRP correction in Signal K.' :
            next.vesselReference?.valid && !next.vesselReference.bow ? 'Vessel center is resolved. A fresh true heading is needed to locate the bow.' :
            next.vesselReference?.valid ?
            `Vessel center and bow resolved from ${next.vesselReference.source} (${next.vesselReference.reference}). Physical antenna placement is not independently verified.` :
            reason === 'MISSING_DIMENSIONS' ? 'Raw GPS is available. Set overall length and beam in Signal K to resolve the vessel center and bow.' :
            reason === 'MISSING_ANTENNA_OFFSET' ? 'Raw GPS is available. Set this GNSS antenna’s From Bow and From Center offsets in Signal K.' :
            reason === 'UNKNOWN_REFERENCE' ? 'Raw GPS is available with an unverified reference. Check GNSS Antenna Positions and CCRP correction in Signal K.' :
            reason === 'MISSING_HEADING' ? 'Raw GPS is available. A fresh true heading is needed to place an offset antenna and the bow.' :
            'Waiting for a valid GPS fix and vessel reference data.');
          const nextKey = `${next.generation}:${next.revision}:${next.serverNow}`;
          if (nextKey !== key) {
            // Same clock mapping and validity resolver as the dashboard.
            applyNormalizedSessionPosition(store, next.raw?.['navigation.position'], next.rawTimes['navigation.position'], next.serverNow, received, next.positionMeasurement?.expiresAt);
            key = nextKey;
          }
        }).catch(cause => { if (!disposed) error = String(cause.message || cause); })
        .finally(() => {clearTimeout(timeout); busy = false;});
    };
    tick(); const timer = setInterval(tick, 1000);
    return () => {disposed = true;clearInterval(timer);controller?.abort();};
  }, [paused]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([[...rows].reverse().join('\n')], {type:'text/plain'}));
    const link = document.createElement('a'); link.href = url; link.download = 'own-gps-debug.txt'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <main style={{height:'100dvh',overflow:'auto',background:'#101820',color:'#e2e8f0',padding:16,boxSizing:'border-box'}}>
    <header style={{position:'sticky',top:-16,background:'#101820',paddingBottom:12}}>
      <h1 style={{fontSize:22}}>Own GPS debug</h1>
      <p>Read-only · One row per second · Latest 300 rows · GPS deadline: supplied by Normalizer (legacy fallback {policy.positionMaxAgeMs / 1000}s)</p>
      <p>Uses the same GPS validity rule as the dashboard in this separate page. This does not measure another open tab. Source timestamps are preserved.</p>
      <p>centerAxes compares each source's resolved CCRP with the selected source's unfiltered CCRP. F is positive toward the bow; S is positive toward starboard. Values require fixes and true heading within 2 seconds. A corrected copy marked “same antenna” is not an independent receiver.</p>
      <p role="status">{referenceAdvice}</p>
      <nav style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        <a href="?menu=1" style={{color:'#38bdf8'}}>Dashboard menu</a>
        <button onClick={() => setPaused(value => !value)}>{paused ? 'Resume' : 'Pause'}</button>
        <button onClick={() => setRows([])}>Clear log</button>
        <button onClick={async () => setCopyStatus(await copyText([...rows].reverse().join('\n')) ? 'Log copied' : 'Could not copy. Use Download log.')}>Copy log</button>
        <button onClick={download}>Download log</button>
        <span role="status">{copyStatus}</span>
      </nav>
    </header>
    <pre style={{fontSize:12,lineHeight:1.7,whiteSpace:'pre-wrap',overflowWrap:'anywhere',userSelect:'text'}}>{rows.join('\n\n')}</pre>
  </main>;
}
