# CircLab Sim (`circlab-sim`) Implementation Plan

> **For agentic workers:** Implement this plan task-by-task using TDD (write failing test → verify fail → implement minimal clean code → verify pass → commit). Work inside `/run/media/anato/BigStorage/PROJECTS-SHARED/circlab-sim` (sibling of `sigflow-sim` and `sims-hub`), and register it in `/run/media/anato/BigStorage/PROJECTS-SHARED/sims-hub/sims.json`.

**Spec:** `/run/media/anato/BigStorage/PROJECTS-SHARED/circlab-sim/docs/superpowers/specs/2026-12-18-circlab-sim-design.md`

See milestone tasks 1–12 covering:
- Task 1: Repo scaffold, spec/plan, release tooling & ecosystem parity
- Task 2: SI/RKM value parser, `{param}` evaluator & `CircuitDocument` schema
- Task 3: Zero-alloc Dense/Sparse real & complex LU and `MnaMatrix`
- Task 4: Topology compiler (wire closure, KCL wire plan, island partition, ERC)
- Task 5: Core devices, `.op` homotopy solver & 60fps `LiveSimEngine` (Benchmark 1)
- Task 6: 2-layer Canvas 2D Manhattan schematic editor, Scope & DMM
- Task 7: Semiconductors (BJT, MOSFET, JFET, Diode/Zener) & Analog ICs (Op-Amp, 555, Regs)
- Task 8: Precision Analysis Worker (`.tran`, `.ac`, 1-Port/2-Port RF Smith Chart, `.dc`, adjoint `.noise`, `.step`/Monte Carlo, FFT, Math) (Benchmark 2)
- Task 9: Unified Analog Filter Studio (`afilter`), synthesis, draggable $s$-plane & `AudioWorklet`
- Task 10: Event-driven 74-series ICs (Functional + Physical DIP toggle), Logic Analyzer & BCD-to-7-Segment Benchmark (Benchmark 3)
- Task 11: SPICE `.cir` & Falstad interop, BOM/SVG/PNG exporters, dialogs & 10 curated presets
- Task 12: `sims-hub` registration, subpath/healthz verification & final acceptance suite
