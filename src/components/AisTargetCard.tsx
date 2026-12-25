import React, { useMemo, useState } from 'react';
import type { AisTarget } from '../types';
import { escapeAisLabelText } from '../utils/aisLabelPlacement.mjs';
import { compareAisTargets } from '../utils/aisPriority.mjs';
import { getAisAgeVisual } from '../utils/aisAgeVisual.mjs';
import { copyText } from '../utils/clipboard.mjs';
import { formatAge, displayCpa, formatAisSpeed } from '../utils/aisDetailData.mjs';
import { AisStatusInfo } from './AisStatusInfo';
import { AisTrajectoryStability } from './AisTrajectoryStability';

// PARAMETRI VISIVI ETÀ AIS — tempi in secondi, opacità da 0 a 1.
// L'età è quella dell'ultimo fix ricevuto: le proiezioni non la azzerano.
const AIS_AGE_VISUAL_CONFIG = {
  enabled: true,
  movingSpeedKnots: 2,
  moving: { fadeStartSeconds: 90, fadeEndSeconds: 180 },
  slowOrMoored: { fadeStartSeconds: 240, fadeEndSeconds: 360 },
  minimumOpacity: 0.4,
  preserveAlerts: true,
};

export function getTargetAgeVisual(t: AisTarget, isSelected = false, preserveEmphasis = true) {
  return getAisAgeVisual(t, AIS_AGE_VISUAL_CONFIG, isSelected, preserveEmphasis);
}

const getVesselTypeIcon = (type: number | string, name?: string): string => {
  const tNum = typeof type === 'number' ? type : parseInt(String(type), 10) || 0;
  const n = (name || '').toUpperCase();
  if (tNum === 36 || n.startsWith('S/Y') || n.includes('SAIL') || n.includes('VELA')) return '⛵';
  if (tNum === 30 || n.includes('PESCA') || n.includes('FISH')) return '🎣';
  if (tNum >= 70 && tNum <= 89) return '🚢';
  if (tNum >= 60 && tNum <= 69) return '⛴️';
  if (tNum === 31 || tNum === 32 || n.includes('TUG')) return '⚓';
  if (tNum === 52 || tNum === 50 || n.includes('PILOT') || n.includes('GUARDIA')) return '🚤';
  if (tNum === 37 || n.startsWith('M/Y') || n.includes('YACHT')) return '🛥️';
  return '🛥️';
};

const getVesselTypeLabel = (type: number | string, name?: string): string => {
  const tNum = typeof type === 'number' ? type : parseInt(String(type), 10) || 0;
  const n = (name || '').toUpperCase();
  if (tNum === 36 || n.startsWith('S/Y') || n.includes('SAIL') || n.includes('VELA')) return 'Sailing';
  if (tNum === 30 || n.includes('PESCA') || n.includes('FISH')) return 'Fishing';
  if (tNum >= 70 && tNum <= 79) return 'Cargo';
  if (tNum >= 80 && tNum <= 89) return 'Tanker';
  if (tNum >= 60 && tNum <= 69) return 'Passenger';
  if (tNum === 37 || n.startsWith('M/Y') || n.includes('YACHT')) return 'Yacht / Power';
  return 'Powerboat';
};

const getVesselStatusLabel = (t: AisTarget): string => {
  if (t.anchorState === 'ANCHOR_DRAGGING') return 'DRAGGING ANCHOR';
  if (t.areaKind === 'PROVISIONAL' && !t.isMoving) return 'REST AREA';
  if (t.isMoored || t.anchorState === 'MOORED') return 'IN PORT';
  if (t.isAnchored || t.anchorState === 'ANCHORED') return 'AT ANCHOR';
  if (t.motionState === 'STATIONARY') return 'STOPPED';
  if (!Number.isFinite(t.sog)) return 'SPEED UNAVAILABLE';
  if (t.sog < 0.5) return 'STOPPED';
  return `${formatAisSpeed(t.sog)} kn`;
};

const formatDist = (meters: number | null | undefined): string => {
  if (meters === null || meters === undefined) return '--';
  if (meters < 1852) return `${Math.round(meters)}m`;
  return `${(meters / 1852).toFixed(1)} NM`;
};


export function targetLabel(t: AisTarget, isExtendedLabel = true) {
  const isRed = t.risk === 'RED';
  const isOrange = t.risk === 'ORANGE';
  const isMoored = Boolean(t.isMoored || t.anchorState === 'MOORED');
  const ageVisual = getTargetAgeVisual(t);
  const titleColor = isRed ? '#dc2626' : isOrange ? '#ea580c' : '#0f172a';
  const metricColor = isRed ? '#dc2626' : isOrange ? '#ea580c' : '#0284c7';
  const borderColor = isRed ? 'rgba(220,38,38,0.55)' : isOrange ? 'rgba(234,88,12,0.55)' : 'rgba(2,132,199,0.55)';
  const isTargetMoving = t.isMoving !== undefined ? t.isMoving : (!t.isAnchored && !isMoored && t.sog >= 0.3);
  const placeLeft = isTargetMoving && t.cog >= 20 && t.cog <= 160;
  const offsetTransform = 'translate(0px, 0px)';
  const statusLine = (isTargetMoving ? `${formatAisSpeed(t.sog)} kn • ${Number.isFinite(t.cog) ? Math.round(t.cog) : '--'}°` : getVesselStatusLabel(t)) +
    (t.contactLost ? ` • AIS CONTACT LOST · ${formatAge(t.age)}` : ageVisual.stale ? ` • AIS ${formatAge(t.age)}` : '');
  const cpa = displayCpa(t);
  const hasTcpa = Number.isFinite(t.tcpa) && t.tcpa !== null && t.tcpa >= 0;
  const cpaText = cpa !== null ? `CPA: ${formatDist(cpa)}` : '';
  const tcpaText = hasTcpa ? `${Math.round(t.tcpa!)} min` : '';
  const encounterText = cpaText ? `${cpaText}${tcpaText ? ` in ${tcpaText}` : ''}` : tcpaText ? `TCPA: ${tcpaText}` : '';
  const cpaOrDistLine = t.alertKind === 'PROXIMITY' ? `⚠️ SAFE BUBBLE · CLEARANCE ${formatDist(t.currentHullClearanceMeters ?? null)}` : isRed
    ? `🚨 ${t.riskMsg || 'COLLISION!'}${encounterText ? ` • ${encounterText}` : ''}`
    : encounterText ? `${isOrange ? '⚠️ ' : ''}${encounterText}` : '';
  const compactEncounter = [cpa !== null ? `CPA ${formatDist(cpa)}` : '', hasTcpa ? `${Math.round(t.tcpa!)}m` : ''].filter(Boolean).join(' • ');
  const compactMetrics = t.alertKind === 'PROXIMITY' ? `PROXIMITY ${formatDist(t.currentHullClearanceMeters ?? null)}` : compactEncounter || t.riskMsg || (isRed ? 'COLLISION!' : 'WARNING');
  const labelHtml = isExtendedLabel
    ? `<div style="transform:${offsetTransform};display:inline-flex;flex-direction:row;align-items:center;gap:6px;background:rgba(255,255,255,0.96);border:1.5px solid ${borderColor};border-radius:10px;padding:4px 8px;box-shadow:0 4px 14px rgba(0,0,0,0.22);white-space:nowrap;font-family:monospace;pointer-events:auto;cursor:pointer;" title="Tap to inspect target"><span style="font-size:18px;line-height:1;">${getVesselTypeIcon(t.type, t.name)}</span><div style="display:flex;flex-direction:column;align-items:flex-start;line-height:1.2;"><span style="font-size:13.5px;font-weight:900;color:${titleColor};text-transform:uppercase;letter-spacing:-0.2px;">${escapeAisLabelText(t.name || 'Unknown')}</span><span style="font-size:10px;font-weight:700;color:#475569;margin-top:1px;">${escapeAisLabelText(statusLine)}</span>${cpaOrDistLine ? `<span style="font-size:11px;font-weight:900;color:${metricColor};margin-top:1px;">${escapeAisLabelText(cpaOrDistLine)}</span>` : ''}</div></div>`
    : `<div style="transform:${offsetTransform};display:inline-flex;flex-direction:row;align-items:center;gap:4px;background:rgba(255,255,255,0.78);border:1.5px solid ${borderColor};border-radius:8px;padding:2px 6px;box-shadow:0 2px 6px rgba(0,0,0,0.14);white-space:nowrap;font-family:monospace;pointer-events:auto;cursor:pointer;" title="Tap to select target"><span style="font-size:12px;line-height:1;">${isRed ? '🚨' : '⚠️'}</span><span style="font-size:11px;font-weight:900;color:${metricColor};letter-spacing:-0.3px;">${escapeAisLabelText(compactMetrics)}</span></div>`;

  return { html: labelHtml, placeLeft, offsetTransform };
}

interface CardProps {
  targets: AisTarget[];
  selectedTarget: AisTarget | null;
  targetDetailTab: 'info' | 'telemetry';
  setTargetDetailTab: React.Dispatch<React.SetStateAction<'info' | 'telemetry'>>;
  cardRef?: React.RefObject<HTMLDivElement | null>;
  listBodyRef: React.RefObject<HTMLDivElement | null>;
  listScrollTopRef: React.RefObject<number>;
  ownShip?: React.ReactNode;
  onClose: () => void;
  onInspect: (item: AisTarget) => void;
  handleReturnToList: () => void;
  alertActionPending?: boolean;
  onSnoozeThreat?: (id: string) => Promise<void>;
}

export function AisTargetCard({targets, selectedTarget, targetDetailTab, setTargetDetailTab,
  cardRef, listBodyRef, listScrollTopRef, ownShip, onClose, onInspect, handleReturnToList,
  alertActionPending, onSnoozeThreat}: CardProps) {
  const [copiedMmsi, setCopiedMmsi] = useState<boolean>(false);
  const sortedTargets = useMemo(() => [...targets].sort(compareAisTargets), [targets]);
  return (
    <div
      ref={cardRef}
      className={`ais-dropdown-card ${
        selectedTarget?.risk === 'RED'
          ? 'risk-red'
          : selectedTarget?.risk === 'ORANGE'
            ? 'risk-orange'
            : ''
      }`}
      onWheelCapture={e => e.stopPropagation()}
      onTouchMoveCapture={e => e.stopPropagation()}
    >
      {selectedTarget && (
        /* TARGET DETAIL VIEW */
        <div
          style={{ '--detail-data-opacity': getTargetAgeVisual(selectedTarget, false, false).opacity } as React.CSSProperties}
          className={`ais-card-detail ${
            selectedTarget.risk === 'RED'
              ? 'risk-red'
              : selectedTarget.risk === 'ORANGE'
                ? 'risk-orange'
                : ''
          }`}
        >
          <div className="ais-detail-header">
            <button
              type="button"
              className="btn-back-lista"
              onClick={handleReturnToList}
            >
              ← LIST
            </button>
            <div
              className="detail-header-center"
              onClick={() =>
                setTargetDetailTab(prev =>
                  prev === 'telemetry' ? 'info' : 'telemetry'
                )
              }
              style={{ cursor: 'pointer' }}
              title="Tap to switch tab (Telemetry / Info)"
            >
              <span className="detail-vessel-icon">
                {getVesselTypeIcon(selectedTarget.type, selectedTarget.name)}
              </span>
              <span className="detail-vessel-name">
                {selectedTarget.name || selectedTarget.id}
              </span>
              <button
                type="button"
                className="btn-detail-tab-toggle"
                onClick={e => {
                  e.stopPropagation();
                  setTargetDetailTab(prev =>
                    prev === 'telemetry' ? 'info' : 'telemetry'
                  );
                }}
                title={
                  targetDetailTab === 'telemetry'
                    ? 'Show Info & Dimensions'
                    : 'Show Kinematic Telemetry'
                }
              >
                {targetDetailTab === 'telemetry' ? 'ℹ' : '🧭'}
              </button>
            </div>
            <button
              type="button"
              className="ais-card-close-btn"
              onClick={onClose}
              title="Close"
            >
              ✕
            </button>
          </div>

          {onSnoozeThreat && (selectedTarget.risk === 'RED' || selectedTarget.risk === 'ORANGE') && (
            <button
              type="button"
              className="banner-btn ais-detail-snooze"
              disabled={alertActionPending}
              aria-busy={alertActionPending}
              aria-label={selectedTarget.areaProximityOnly ? `Acknowledge proximity to ${selectedTarget.name || selectedTarget.id}` : `Snooze ${selectedTarget.name || selectedTarget.id} for 10 minutes`}
              onClick={() => onSnoozeThreat(selectedTarget.id)}
            >
              {selectedTarget.areaProximityOnly ? 'ACKNOWLEDGE PROXIMITY' : 'SNOOZE 10M'}
            </button>
          )}

          {selectedTarget.motionDataSync?.status === 'OUT_OF_SYNC' && (
            <div className="ais-detail-alert-box orange">
              <span className="alert-title">Motion data out of sync</span>
              <span className="alert-desc">
                Position, course and speed timestamps differ by more than 20% of the prediction window.
              </span>
            </div>
          )}
          {selectedTarget.areaProximityOnly && (
            <div className={`ais-detail-alert-box ${selectedTarget.alertKind === 'PROXIMITY' && !selectedTarget.proximityAcknowledged ? 'orange' : 'neutral'}`}>
              <span className="alert-title">{selectedTarget.proximityAcknowledged ? 'PROXIMITY ACKNOWLEDGED' : selectedTarget.alertKind === 'PROXIMITY' ? 'MOORING AREA · SAFE BUBBLE' : 'MOORING AREA · CLEARANCE'}</span>
              <span className="alert-desc">
                Current hull clearance: {formatDist(selectedTarget.currentHullClearanceMeters ?? null)} · Safe bubble: {selectedTarget.safeBubbleMeters} m
              </span>
            </div>
          )}
          <div className="ais-detail-sub">
            <span>
              {getVesselTypeLabel(
                selectedTarget.type,
                selectedTarget.name
              ).toUpperCase()}
            </span>
            <span>•</span>
            <button
              type="button"
              className="mmsi-pill"
              onClick={async () => {
                const mmsi = selectedTarget.id.split(':').pop() || '';
                if (await copyText(mmsi)) {
                  setCopiedMmsi(true);
                  setTimeout(() => setCopiedMmsi(false), 2000);
                }
              }}
              title="Click to copy MMSI"
            >
              📋 MMSI {selectedTarget.id.split(':').pop()}{' '}
              {copiedMmsi ? '✓' : ''}
            </button>
            <span>•</span>
            <span
              onClick={() =>
                setTargetDetailTab(prev =>
                  prev === 'telemetry' ? 'info' : 'telemetry'
                )
              }
              style={{ cursor: 'pointer' }}
              title="Tap to switch tab"
            >
              ⏱️ {selectedTarget.contactLost ? 'AIS CONTACT LOST · ' : ''}{formatAge(selectedTarget.age)}
            </span>
          </div>

          {targetDetailTab === 'telemetry' ? (
            /* KINEMATIC TELEMETRY */
            <div className="ais-card-body-detail">
              <div className="ais-detail-grid">
                {selectedTarget.effectiveThresholds && selectedTarget.alertPolicy?.mode !== 'BUBBLE_ONLY' && (
                  <div className="ais-detail-cell cell-wide">
                    <span className="ais-cell-label">APPLIED AIS LIMITS</span>
                    <span className="ais-cell-val" style={{ fontSize: '0.85rem' }}>
                      ALARM {formatDist(selectedTarget.effectiveThresholds.redCpa)} • WARNING {formatDist(selectedTarget.effectiveThresholds.orangeCpa)}
                      {' • '}{selectedTarget.effectiveThresholds.horizonTcpa.toFixed(1)} min
                      {selectedTarget.effectiveThresholds.reduced && (selectedTarget.effectiveThresholds.reductionReason === 'TARGET_IN_AREA' ? ' • TARGET IN MOORING AREA' : ' • OWN SHIP IN MOORING AREA')}
                    </span>
                  </div>
                )}
                {selectedTarget.warningBasis === 'INSTABILITY' && (
                  <div className="ais-detail-cell cell-wide">
                    <span className="ais-cell-label">ADDITIONAL WARNING</span>
                    <span className="ais-cell-val" style={{ fontSize: '0.85rem' }}>Possible close approach: variable trajectory</span>
                  </div>
                )}
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">SOG / COG</span>
                  <span className="ais-cell-val">
                    {formatAisSpeed(selectedTarget.sog)} kn @ {selectedTarget.cog ?? '--'}°
                  </span>
                </div>
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">DISTANCE</span>
                  <span className="ais-cell-val">
                    {formatDist(selectedTarget.dist)}
                  </span>
                </div>
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">MINIMUM CPA</span>
                  <span className="ais-cell-val cyan">
                    {formatDist(displayCpa(selectedTarget))}
                  </span>
                </div>
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">TIME TO CPA</span>
                  <span className="ais-cell-val cyan">
                    {selectedTarget.tcpa !== null && selectedTarget.tcpa >= 0
                      ? `${selectedTarget.tcpa.toFixed(1)} min`
                      : '--'}
                  </span>
                </div>
              </div>

              {/* SIGHT / BEARING */}
              <div className="ais-sight-box">
                <span>👀</span>
                <span>SIGHT: {selectedTarget.sightingTxt || '--'}</span>
              </div>

              {selectedTarget.anchorState === 'ANCHOR_DRAGGING' && (
                <div className="ais-detail-alert-box red">
                  <span className="alert-title">ANCHOR DRAG ALARM</span>
                  <span className="alert-desc">
                    Target dragging ({formatAisSpeed(selectedTarget.sog)} kn cog {selectedTarget.cog ?? '--'}°)
                  </span>
                </div>
              )}

            </div>
          ) : (
            /* STATIC INFO & DIMENSIONS */
            <div className="ais-card-body-detail">
              <div className="ais-detail-grid">
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">DIMENSIONS (L × W)</span>
                  <span className="ais-cell-val">
                    {selectedTarget.length ? `${selectedTarget.length.toFixed(0)}m` : '--'} ×{' '}
                    {selectedTarget.beam ? `${selectedTarget.beam.toFixed(0)}m` : '--'}
                  </span>
                </div>
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">DRAFT</span>
                  <span className="ais-cell-val">
                    {selectedTarget.draft ? `${selectedTarget.draft.toFixed(1)}m` : '--'}
                  </span>
                </div>
                <AisStatusInfo target={selectedTarget} />
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">RADIO & FLAG</span>
                  <span className="ais-cell-val">
                    📻 {selectedTarget.callsign || '--'}<br />{selectedTarget.flag || '--'}
                  </span>
                </div>
                <div className="ais-detail-cell">
                  <span className="ais-cell-label">OBSERVED STATUS</span>
                  <span className="ais-cell-val">{getVesselStatusLabel(selectedTarget)}</span>
                </div>
                <AisTrajectoryStability key={selectedTarget.id} target={selectedTarget} />
              </div>

              {!selectedTarget.isSimulated && <a
                href={`https://www.vesselfinder.com/vessels?name=${selectedTarget.id.split(':').pop()}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-vesselfinder"
              >
                🌐 View Photo on VesselFinder
              </a>}
            </div>
          )}
        </div>
      )}

      {/* TARGETS LIST VIEW */}
      <div className="ais-card-list" style={{ display: selectedTarget ? 'none' : 'flex' }}>
        <div className="ais-card-header">
          <div className="ais-card-title-group">
            <svg className="ais-card-icon-arrow" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2L19 21L12 17L5 21L12 2Z" />
            </svg>
            <span className="ais-card-title">TARGETS ({targets.length})</span>
          </div>
          <button
            type="button"
            className="ais-card-close-btn"
            onClick={onClose}
            title="Close"
          >
            ✕
          </button>
        </div>

        <div
          ref={listBodyRef}
          className="ais-card-body"
          onScroll={e => {
            listScrollTopRef.current = e.currentTarget.scrollTop;
          }}
        >
            {ownShip}
            {/* 2. OTHER SORTED TARGETS */}
            {sortedTargets.length > 0 ? (
              sortedTargets.map(item => (
                <div
                  key={item.id}
                  id={`target-item-${item.id}`}
                  className={`ais-target-item ${item.risk === 'RED' ? 'risk-red' : item.risk === 'ORANGE' ? 'risk-orange' : ''}`}
                  style={{ opacity: getTargetAgeVisual(item).opacity }}
                  onClick={() => {
                    if (listBodyRef.current) {
                      listScrollTopRef.current = listBodyRef.current.scrollTop;
                    }
                    onInspect(item);
                  }}
                >
                  <div className="target-left-group">
                    <span className="target-speaking-icon">
                      {getVesselTypeIcon(item.type, item.name)}
                    </span>
                    <div className="target-text-col">
                      <span className="target-item-name">{item.name || item.id}</span>
                      <span className="target-item-sub">
                        {getVesselTypeLabel(item.type, item.name)} • {getVesselStatusLabel(item)}
                        {item.contactLost ? ` • AIS CONTACT LOST · ${formatAge(item.age)}` : getTargetAgeVisual(item).stale && ` • AIS ${formatAge(item.age)}`}
                      </span>
                    </div>
                  </div>
                  <div className="target-right-group">
                    <span className="target-dist-val">{formatDist(item.dist)}</span>
                  </div>
                </div>
              ))
            ) : (
              <div className="ais-empty-targets">
                <span className="ais-empty-icon">📡</span>
                <span className="ais-empty-title">No AIS targets detected</span>
                <span className="ais-empty-sub">Listening within 20 NM...</span>
              </div>
            )}
          </div>
        </div>
    </div>
  );
}
