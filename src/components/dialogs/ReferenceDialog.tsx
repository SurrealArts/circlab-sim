import { useEffect, useRef } from 'react';

interface ReferenceDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ReferenceDialog({ open, onClose }: ReferenceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      // eslint-disable-next-line react/no-unknown-property
      closedby="any"
      onCancel={onClose}
      onPointerDown={handleBackdropPointerDown}
      className="ref-dialog"
      style={{ maxWidth: 680, width: 'calc(100vw - 24px)' }}
    >
      <div className="dialog-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '82dvh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <strong style={{ fontSize: 15 }}>CircLab Sim — Keyboard Shortcuts &amp; Lab Reference</strong>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="ref-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, fontSize: 12.5 }}>
          <section className="card">
            <h4 className="card-title" style={{ marginBottom: 6 }}>Placement &amp; Canvas Hotkeys</h4>
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.65 }}>
              <li><strong>Drag &amp; Drop</strong> — Drag parts from the library onto canvas (auto-splices 2-pin parts into wires)</li>
              <li><code>V</code> / <code>W</code> / <code>X</code> — Select / Wire (double-click bend) / Delete</li>
              <li><code>R</code> / <code>C</code> / <code>L</code> — Resistor / Capacitor / Inductor</li>
              <li><code>D</code> / <code>Q</code> / <code>A</code> — Diode / NPN BJT / Op-Amp</li>
              <li><code>B</code> / <code>G</code> — DC Voltage Source / Ground (0V)</li>
              <li><code>P</code> / <code>N</code> — Probe / Net Label</li>
              <li><code>R</code> / <code>Ctrl+R</code> — Rotate 90° CW (placing, dragging, or selected)</li>
              <li><code>E</code> / <code>Ctrl+E</code> — Mirror horizontally</li>
              <li><code>Right-Click</code> / <code>Esc</code> — Cancel placement or wire drawing</li>
              <li><code>Ctrl+D</code> — Duplicate selected component(s)</li>
              <li><code>M</code> / <code>Alt+Drag</code> — Detach &amp; Move without rubber-banding</li>
              <li><code>Space</code> — Pan Canvas (or flip wire elbow)</li>
              <li><code>Ctrl+Z</code> / <code>Ctrl+Y</code> — Undo / Redo</li>
              <li><code>Delete</code> / <code>Backspace</code> — Delete Selected</li>
            </ul>
          </section>

          <section className="card">
            <h4 className="card-title" style={{ marginBottom: 6 }}>RF &amp; SPICE Directives</h4>
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.65 }}>
              <li><code>.param RLOAD=50</code> — Global parameter <code>{'{RLOAD}'}</code></li>
              <li><code>.step param R1 list 100 500 1k</code> — Param sweep</li>
              <li><code>.ac dec 40 1Meg 100Meg</code> — AC / Smith sweep</li>
              <li><strong>1-Port RF:</strong> Place 1 <code>rfPort</code> (Z0, Γ, VSWR, RL)</li>
              <li><strong>2-Port RF:</strong> Place Port 1 &amp; Port 2 (S11, S21, S12, S22)</li>
              <li><strong>Adjoint Noise:</strong> Uses <code>Y<sup>T</sup></code> sensitivity across all resistors &amp; BJTs</li>
            </ul>
          </section>
        </div>

        <section className="card" style={{ fontSize: 12.5 }}>
          <h4 className="card-title" style={{ marginBottom: 6 }}>74-Series Digital Lab: Functional vs Physical DIP Mode</h4>
          <p style={{ margin: 0, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
            All 74-series ICs (<code>7400, 7402, 7404, 7408, 7432, 7447, 7448, 7474, 7486, 7490, 7493, 74138, 74151, 74595</code>)
            default to clean Functional blocks with implicit +5V/GND rails and internal active-low pull-ups on control inputs
            (<code>~LT, ~RBI, ~BI, ~PRE, ~CLR</code>). Enable <strong>Physical DIP Pinout</strong> in the Inspector to switch any IC
            to its authentic 14- or 16-pin DIP layout — unpowered DIP chips automatically hold Hi-Z outputs until <code>VCC</code> &amp; <code>GND</code> are wired.
          </p>
        </section>
      </div>
    </dialog>
  );
}
