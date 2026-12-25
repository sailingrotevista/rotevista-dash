import { createPortal } from 'react-dom';
import { AisRegisterButton } from './components/AisRegisterButton';
import React, { useRef, useState, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type * as Leaflet from 'leaflet';
import type { AisTarget, HarborCluster } from './types';
import { AisTargetCard, targetLabel } from './components/AisTargetCard';
import { syncHarborBadges } from './utils/harborBadges.mjs';
import styles from './style.css?inline';

export const version = 1;

type Layout = (target: AisTarget | null, rect: DOMRect | null) => void;
type View = 'closed' | 'detail' | 'list';
interface Props {
  layout?: Layout;
  targets: AisTarget[];
  selectedTarget: AisTarget | null;
  select: (id: string | null, view: View) => void;
}

function Inspection({targets, selectedTarget, select, layout}: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !layout) return;
    const measure = () => layout(selectedTarget, card.getBoundingClientRect());
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    card.addEventListener('transitionend', measure);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      card.removeEventListener('transitionend', measure);
      window.removeEventListener('resize', measure);
    };
  }, [selectedTarget, layout]);
  useLayoutEffect(() => () => layout?.(null, null), [layout]);
  const listBodyRef = useRef<HTMLDivElement>(null);
  const listScrollTopRef = useRef(0);
  const [tab, setTab] = useState<'info' | 'telemetry'>('info');
  return <AisTargetCard {...{cardRef, targets, selectedTarget, listBodyRef, listScrollTopRef}}
    targetDetailTab={tab} setTargetDetailTab={setTab}
    onClose={() => select(null, 'closed')}
    onInspect={item => { setTab('info'); select(item.id, 'detail'); }}
    handleReturnToList={() => select(null, 'list')} />;
}

// All inspection state is local. This component never acknowledges shared alerts.
export function mountAisUi(host: HTMLElement, map: Leaflet.Map, L: typeof Leaflet, layout?: Layout, registerHost?: HTMLElement) {
  const shadow = host.attachShadow({mode:'open'});
  const css = document.createElement('style');
  css.textContent = styles + `
    :host { position:absolute; inset:0; pointer-events:none; z-index:2200; container-type:size }
    .ais-dropdown-card {
      pointer-events:auto; box-sizing:border-box;
      top:var(--ais-panel-top,16px); right:var(--ais-panel-right,84px);
      max-width:calc(100% - var(--ais-panel-right,84px) - 8px);
      max-height:calc(100% - var(--ais-panel-top,16px) - env(safe-area-inset-bottom,0px) - 32px);
    }
    @container (max-width: 430px) {
      .ais-detail-header { padding:8px; }
      .ais-detail-sub { gap:4px; padding:8px 4px; flex-wrap:wrap; }
      .ais-detail-grid { gap:6px; }
      .ais-detail-cell { padding:7px; min-width:0; }
      .ais-cell-val { overflow-wrap:anywhere; }
    }`;
  const panel = document.createElement('div');
  shadow.append(css, panel);
  const root = createRoot(panel);
  const badges = L.layerGroup().addTo(map);
  const registry = new Map();
  let selected: string | null = null;
  let view: View = 'closed';
  let targets: AisTarget[] = [];
  let label: Leaflet.Tooltip | undefined;
  let lastHtml = '';

  function select(id: string | null, next: View) {
    selected = id;
    view = next;
    render();
  }
  function inspect(id: string) {
    select(id, selected === id ? (view === 'detail' ? 'closed' : 'detail') :
      view === 'detail' ? 'detail' : 'closed');
  }
  function toggleRegister() {
    select(null, view === 'list' ? 'closed' : 'list');
  }
  function clear() { select(null, 'closed'); }
  function render() {
    const target = targets.find(t => t.id === selected) ?? null;
    if (selected !== null && !target) { selected = null; view = 'closed'; }
    if (target) {
      const html = targetLabel(target).html;
      if (!label) {
        label = L.tooltip({permanent:true, interactive:true, direction:'auto',
          className:'dash-ais-tag', offset:[10, 0]});
      }
      if (lastHtml !== html) { label.setContent(html); lastHtml = html; }
      label.setLatLng([target.lat, target.lon]);
      if (!map.hasLayer(label)) {
        label.addTo(map);
        // A standalone Leaflet tooltip has no source marker to receive click events.
        const element = label.getElement()!;
        L.DomEvent.disableClickPropagation(element);
        element.addEventListener('click', event => {
          event.stopPropagation();
          if (selected !== null) inspect(selected);
        });
      }
    } else {
      label?.remove();
      label = undefined;
      lastHtml = '';
    }
    root.render(<>
      {registerHost && createPortal(
        <AisRegisterButton open={view !== 'closed'} onClick={toggleRegister} />, registerHost)}
      {view !== 'closed' &&
        <Inspection layout={layout} targets={targets} selectedTarget={target} select={select} />}
    </>);
  }
  map.on('click', clear);
  return {
    inspect,
    update(next: AisTarget[], clusters: HarborCluster[], night: boolean) {
      targets = next;
      panel.className = night ? 'night-mode night-theme' : 'day-mode';
      syncHarborBadges(registry, badges, clusters,
        (pos, options) => L.marker(pos, options), options => L.divIcon(options));
      render();
    },
    destroy() {
      map.off('click', clear);
      label?.remove();
      badges.remove();
      root.unmount();
      shadow.replaceChildren();
    }
  };
}
