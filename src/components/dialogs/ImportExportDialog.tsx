import { useEffect, useRef, useState } from 'react';
import type { CircuitDocument } from '../../engine/model/types';
import type { AcResult } from '../../engine/solver/acRfSolver';
import type { TranWorkerOutput } from '../../workers/analysisClient';
import {
  exportBomCsv,
  exportSchematicSvg,
  exportTouchstoneS2P,
  exportWaveformCsv,
  triggerDownload
} from '../../engine/io/exporters';
import { exportFalstadText, exportFalstadXml, importFalstad } from '../../engine/io/falstadImport';
import { exportSpiceNetlist, importSpiceNetlist } from '../../engine/io/spiceNetlist';

interface ImportExportDialogProps {
  openTab: 'import' | 'export' | null;
  onClose: () => void;
  doc: CircuitDocument;
  acResult: AcResult | null;
  tranResult: TranWorkerOutput | null;
  onImportDoc: (doc: CircuitDocument) => void;
}

export function ImportExportDialog({
  openTab,
  onClose,
  doc,
  acResult,
  tranResult,
  onImportDoc
}: ImportExportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'import' | 'export'>(openTab ?? 'import');
  const [importKind, setImportKind] = useState<'auto' | 'json' | 'spice' | 'falstad'>('auto');
  const [rawText, setRawText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (openTab) {
      setTab(openTab);
      setStatusMsg(null);
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [openTab]);

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) onClose();
  };

  const handleRunImport = () => {
    const txt = rawText.trim();
    if (!txt) {
      setStatusMsg('Paste a JSON circuit, SPICE .cir netlist, or Falstad $ dump first.');
      return;
    }
    try {
      let next: CircuitDocument;
      if (importKind === 'json' || (importKind === 'auto' && txt.startsWith('{'))) {
        const parsed = JSON.parse(txt);
        if (!parsed || !Array.isArray(parsed.components)) throw new Error('Invalid CircLab JSON format.');
        next = parsed;
      } else if (importKind === 'falstad' || (importKind === 'auto' && (/^\$\s+\d/.test(txt) || /^<cir\b/i.test(txt)))) {
        next = importFalstad(txt);
      } else {
        next = importSpiceNetlist(txt);
      }
      onImportDoc(next);
      setRawText('');
      onClose();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to parse input.');
    }
  };

  const slug = (doc.title || 'circlab-circuit').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  return (
    <dialog
      ref={dialogRef}
      // eslint-disable-next-line react/no-unknown-property
      closedby="any"
      onCancel={onClose}
      onPointerDown={handleBackdropPointerDown}
      className="ref-dialog"
      style={{ maxWidth: 620, width: 'calc(100vw - 24px)' }}
    >
      <div className="dialog-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn" aria-pressed={tab === 'import'} onClick={() => setTab('import')}>
              Import Netlist / Falstad / JSON
            </button>
            <button type="button" className="btn" aria-pressed={tab === 'export'} onClick={() => setTab('export')}>
              Export Lab Artifacts
            </button>
          </div>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {tab === 'import' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
              <select className="text-input" style={{ flex: 1, minWidth: 190 }} value={importKind} onChange={(e) => setImportKind(e.target.value as typeof importKind)}>
                <option value="auto">Auto-detect (JSON / SPICE .cir / Falstad XML or $)</option>
                <option value="json">CircLab JSON</option>
                <option value="spice">SPICE Netlist (.cir / .sp)</option>
                <option value="falstad">Falstad XML (&lt;cir&gt;) or Text ($ 1 ...)</option>
              </select>
              <label className="btn" style={{ whiteSpace: 'nowrap' }}>
                Choose File…
                <input
                  type="file"
                  accept=".json,.cir,.sp,.spice,.txt,.xml,.circuitjs"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then((t) => setRawText(t));
                  }}
                />
              </label>
            </div>
            <textarea
              className="text-input mono"
              rows={10}
              placeholder="Paste CircLab JSON, SPICE .cir netlist, or Falstad <cir> XML / '$ 1 ...' dump..."
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              style={{ width: '100%', resize: 'vertical', fontSize: 12 }}
            />
            {statusMsg && <div style={{ color: 'var(--danger)', fontSize: 12 }}>{statusMsg}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
              <button type="button" className="btn-primary" onClick={handleRunImport}>Import to Canvas</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={() => triggerDownload(`${slug}.circlab.json`, JSON.stringify(doc, null, 2), 'application/json')}
            >
              Download CircLab JSON (.json)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => triggerDownload(`${slug}.cir`, exportSpiceNetlist(doc))}
            >
              Download SPICE Netlist (.cir)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => triggerDownload(`${slug}.circuitjs.xml`, exportFalstadXml(doc), 'application/xml')}
            >
              Download Falstad XML (.xml)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => triggerDownload(`${slug}.falstad.txt`, exportFalstadText(doc))}
            >
              Download Falstad Text (.txt)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => triggerDownload(`${slug}-bom.csv`, exportBomCsv(doc), 'text/csv')}
            >
              Download Bill of Materials (.csv)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => triggerDownload(`${slug}.svg`, exportSchematicSvg(doc), 'image/svg+xml')}
            >
              Download Vector Schematic (.svg)
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const svgText = exportSchematicSvg(doc);
                const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const img = new Image();
                img.onload = () => {
                  const scale = 2;
                  const c = document.createElement('canvas');
                  c.width = Math.max(200, Math.round((img.naturalWidth || 800) * scale));
                  c.height = Math.max(150, Math.round((img.naturalHeight || 600) * scale));
                  const ctx = c.getContext('2d');
                  if (ctx) {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, c.width, c.height);
                    ctx.drawImage(img, 0, 0, c.width, c.height);
                    c.toBlob((pngBlob) => {
                      if (!pngBlob) return;
                      const pngUrl = URL.createObjectURL(pngBlob);
                      const a = document.createElement('a');
                      a.href = pngUrl;
                      a.download = `${slug}.png`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
                    }, 'image/png');
                  }
                  URL.revokeObjectURL(url);
                };
                img.onerror = () => URL.revokeObjectURL(url);
                img.src = url;
              }}
            >
              Download Schematic PNG (.png)
            </button>
            <button
              type="button"
              className="btn"
              disabled={!acResult || (!acResult.rf1Port && !acResult.rf2Port)}
              onClick={() => {
                if (acResult) triggerDownload(`${slug}.${acResult.rf2Port ? 's2p' : 's1p'}`, exportTouchstoneS2P(acResult));
              }}
            >
              Download Touchstone RF (.s1p/.s2p)
            </button>
            <button
              type="button"
              className="btn"
              disabled={!tranResult}
              onClick={() => {
                if (tranResult) triggerDownload(`${slug}-tran.csv`, exportWaveformCsv(tranResult.times, 'Time(s)', tranResult.series), 'text/csv');
              }}
            >
              Download Transient CSV (.csv)
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
