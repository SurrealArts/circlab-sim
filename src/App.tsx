export function App() {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">CLB</div>
          <div className="brand-text">
            <div className="brand-title-row">
              <span className="brand-title">CircLab Sim</span>
              <span className="brand-version">v{__APP_VERSION__}</span>
            </div>
            <span className="brand-sub">Circuit, SPICE, Filter &amp; Mixed-Signal Lab</span>
          </div>
        </div>
      </header>
      <main className="workbench" />
    </div>
  );
}
