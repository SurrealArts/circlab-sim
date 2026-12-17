# CircLab Sim (`circlab-sim`) — Full System Design Specification

**Date:** 2026-12-18  
**Repo:** `/run/media/anato/BigStorage/PROJECTS-SHARED/circlab-sim` (`https://github.com/SurrealArts/circlab-sim`)  
**Public URL:** `https://sims.anatoarchives.win/circlab/` (registered in `sims-hub`)  
**Display Name / Monogram / Version:** `CircLab Sim` / `CLB` / `1.0.0`

## 1. Intent & Why

CircLab Sim unifies four fragmented workflows for Electronics & Computer Engineering students, makers, and RF/ham-radio hobbyists into one fast, zero-backend browser simulator lab:
1. **Basic Electrical Circuits**: Double-check hand calculations (KVL/KCL, dividers, bridges, `.op` node voltages, branch currents, component power).
2. **Analog Electronics (LTspice-grade)**: Diodes, BJTs, MOSFETs, JFETs, op-amps, `.tran`, `.ac`, `.dc`, `.noise`, `.step`/Monte Carlo tolerances, FFT/THD, waveform math, and differential/power canvas probing.
3. **Mixed-Signal & Live Tactile Labs (Falstad + CRUMB)**: Live interactive switches, pots, variable CC/CV bench PSU, glowing/burnable LEDs, Web Audio speaker/buzzer, animated current dots, voltage/power wire coloring, and pin-accurate **74-series digital ICs** (with Hybrid Functional + Physical DIP toggle) driving real analog loads like a 7-segment LED display.
4. **Analog Filter Studio (`afilter`) & RF Impedance Lab**: Exact Butterworth, Chebyshev I/II, Bessel, Elliptic/Cauer, and Custom Pole-Zero filter design with draggable $s$-plane poles/zeros, analytical group delay, step/impulse, live Web Audio filtering, 1-click active/passive schematic synthesis (with E12/E24/E96 snapping), plus 1-port complex impedance ($Z = R + jX$, $\Gamma$, VSWR, Return Loss) and full **2-port S-parameters ($S_{11}, S_{21}, S_{12}, S_{22}$)** on an interactive Smith Chart.

## 2. Goals, Non-Goals & Acceptance Benchmarks

- **Non-Goals**: **NO PCB design** (no footprints, layout editor, ratsnest, copper pours, or Gerbers); no backend; no 3D breadboard graphics; no multi-MB `ngspice.wasm` bundle in core.
- **Benchmarks**:
  1. **Benchmark 1 (Basic Circuits)**: Build/probe DC resistor/bridge networks, inspect `.op` overlays ($V, I, P$), toggle switches, verify CC/CV PSU and LED luminance/burnout.
  2. **Benchmark 2 (Live AC/Transient & RF)**: LTspice-rigorous `.tran`/`.ac`/Bode/Smith probing that updates interactively at 15–30 Hz while dragging Live Tune Sliders or pots.
  3. **Benchmark 3 (74-Series BCD-to-7-Segment Lab)**: Full `7490` decade counter + `7447` BCD-to-7-segment decoder + seven $330\,\Omega$ resistors + Common-Anode 7-Segment LED display simulating all digits `0–9` with accurate per-segment current in `< 2 ms/frame`.

## 3. Architecture (Approach 1 — Unified Pure-TS Optimized Engine)

- **Single Canonical Graph**: `CircuitDocument` compiles via Union-Find **wire closure** (0 MNA rows for wires; KCL post-solve wire currents), **connected-component island partitioning**, simulation-aware **ERC**, and **static linear pre-stamping** (`A_lin` + cached stamp offsets).
- **Dual Dense/Sparse `Float64Array` LU**: Zero-allocation inner loops; Dense LU for islands $\le 48$ unknowns, Sparse CSC LU for $> 48$.
- **Shared Mixed-Signal Digital Kernel**: Event-driven $O(1)$ logic (`t_pd` default 10 ns) coupled via Thevenin pin drivers (`74HC` CMOS 0–5V $R_{\text{out}}=50\,\Omega$, `74LS` TTL + `7447` open-collector active-low $R_{\text{on}}=25\,\Omega$) across **both** Live Bench and the Analysis Worker.
- **Live Bench (60fps, $\le 8\text{ ms}$ budget)**: Trapezoidal + automatic 2-step Backward Euler post-discontinuity damper, `pnjlim`/`fetlim`, dynamic $G_{\min}$ rescue, adaptive step-halving, fixed-topology switches ($R_{\text{on}}=10\,\text{m}\Omega, R_{\text{off}}=1\,\text{G}\Omega$).
- **Analysis Web Worker** (transferable `ArrayBuffer`s, cancellable): `.op` (4-stage homotopy ladder: NR → $G_{\min}$ stepping → Source stepping → PTC), `.tran` (adaptive TR-BDF2), `.ac` (Bode/Nyquist/Nichols + 1-Port RF $Z/Y/\Gamma/\text{VSWR}/\text{RL}$ + 2-Port $S_{11}\text{–}S_{22}$ on Interactive Smith Chart), `.dc` (1D/2D), `.noise` (single adjoint transpose solve + contributor table), `.step`/Monte Carlo, windowed FFT + Waveform Math, Live Tune Sliders.
- **2-Layer HiDPI Canvas 2D**: Layer 0 cached blueprint grid + Layer 1 60fps schematic (`Path2D` symbols, LUT wire coloring, log-compressed anti-aliased current dots, spatial AABB hit-testing) reading mutable `SimStore`; React 19 updates chrome & 12 Hz numeric readouts only.
- **Ecosystem Parity**: Exact `sigflow-sim` & `sims-hub` CSS `light-dark()` tokens, synced `localStorage['color-scheme']`, `VERSION` + `tools/bump_version.py` + `tools/check_version.py`, tag-gated GHCR CI, proxy-safe dual `/` & `/circlab/` nginx container, `/healthz` & `/circlab/healthz`, and `sims-hub/sims.json` registration.
