# CircLab Sim

Interactive browser electronics, SPICE analysis, analog filter studio, RF Smith Chart, and 74-series mixed-signal simulator lab with 118 catalog components and full Falstad `<cir>` XML/Text parity (As of v1.0.4):
1. **Live Bench Mode**: 60fps interactive circuit sandbox with voltage-colored wires, animated current dots, clickable switches/pots/CC-CV bench PSU, glowing/burnable LEDs, 7-segment displays, Web Audio speaker, 4-channel triggered Oscilloscope, DMM, and Logic Analyzer.
2. **Precision Analysis Mode**: Web Worker SPICE-class engine supporting `.op` (4-stage homotopy + on-schematic overlays), `.tran` (adaptive TR-BDF2), `.ac` (Bode/Nyquist/Nichols, 1-port RF $Z/\Gamma/\text{VSWR}$ & 2-port $S_{11}\text{–}S_{22}$ interactive Smith Chart), `.dc` sweeps, single-adjoint `.noise`, `.step`/Monte Carlo tolerances, windowed FFT (THD/SNR), waveform math, and Live Tune Sliders.
3. **Analog Filter Studio**: Exact Butterworth, Chebyshev I/II, Bessel, Elliptic (Cauer), and Custom Pole-Zero synthesis with draggable $s$-plane poles/zeros, analytical group delay, step/impulse, live Web Audio filtering, and 1-click active/passive circuit synthesis with E12/E24/E96 snapping.

## Local Development

```bash
pnpm install
pnpm dev       # development server
pnpm test      # run Vitest unit & benchmark suites
pnpm run build # typecheck + production bundle
pnpm preview   # serve production build on port 4173
```

## Releases & GHCR Publishing

Container builds are strictly gated on `vX.Y.Z` tags pointing to a version-bump-only commit (`chore(release): X.Y.Z`):

```bash
python3 tools/bump_version.py X.Y.Z
git commit -am "chore(release): X.Y.Z"
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin main vX.Y.Z
```

## Container & Dokploy Deployment (`sims.anatoarchives.win/circlab`)

The multi-stage `Dockerfile` builds the static Vite bundle with `node:22-alpine` (`base: './'`) and serves both `/` and `/circlab/` on `nginx:1.27-alpine` listening on `${PORT}` (default `3000`, matching Dokploy's injected `PORT` env var).

- Healthcheck endpoints: `GET /healthz` and `GET /circlab/healthz` → JSON `{"status":"ok","name":"CircLab Sim","slug":"circlab","version":"..."}`
- Purely client-side app: no runtime secrets or build-time `VITE_*` env vars required.
