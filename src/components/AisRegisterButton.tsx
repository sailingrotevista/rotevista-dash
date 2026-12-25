import React from 'react';

export function AisRegisterButton({open, onClick}: {open: boolean; onClick: () => void}) {
  return (
    <button
      type="button"
      className={`ais-tool-btn ${open ? 'btn-active' : ''}`}
      onClick={onClick}
      aria-expanded={open}
      title="AIS Target Register"
      aria-label="AIS Target Register"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '50%', height: '50%' }}>
        <line x1="8" y1="6" x2="21" y2="6" />
        <line x1="8" y1="12" x2="21" y2="12" />
        <line x1="8" y1="18" x2="21" y2="18" />
        <line x1="3" y1="6" x2="3.01" y2="6" />
        <line x1="3" y1="12" x2="3.01" y2="12" />
        <line x1="3" y1="18" x2="3.01" y2="18" />
      </svg>
    </button>
  );
}
