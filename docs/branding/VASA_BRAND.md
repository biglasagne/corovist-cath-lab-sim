# Vasa Brand Guide

**Product:** Vasa  
**Studio:** Vasa Labs  
**Tagline:** *Quiet hands. Clear vessels.*  
**Voice line:** *Calm is a skill. Practise it.*  
**Modules:** `Vasa Cases` · `Vasa Exam` · `Vasa Bench` · `Vasa Kiosk` · `Vasa Debrief`  
**Links:**
- Repository: `https://github.com/biglasagne/vasa`
- Live simulator: `https://biglasagne.github.io/vasa/`
- User manual: `https://biglasagne.github.io/vasa/docs/`

---

## 1. Symbol — The Vasa Bifurcation Mark

The Vasa mark distills coronary navigation into a single Nordic monogram: a clean geometric **V** whose right trunk gives rise to a delicate diagonal side branch capped by a Glacier perfusion node (`viewBox="0 0 64 64"`).

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <path
    d="M14 12 L32 52 L50 12 M41.5 31 L54 26"
    stroke="currentColor"
    stroke-width="3.2"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <circle cx="54" cy="26" r="3.4" fill="#7fc8e8" />
</svg>
```

**Asset files (`public/brand/`):**
- `vasa-mark.svg` — standalone Midnight mark + Glacier node
- `vasa-lockup-light.svg` — horizontal lockup for Ice / white surfaces
- `vasa-lockup-dark.svg` — horizontal lockup for Midnight / Graphite dark surfaces
- `vasa-favicon.svg` — rounded Ice `#eef3f6` tile with Midnight V-mark & Glacier node

**Usage rules:**
- Keep clear space equal to at least one-quarter of the mark height on all four sides.
- Never distort aspect ratio, add drop shadows, or recolour the Glacier dot to red/amber.
- In horizontal lockups, pair the mark with `Vasa` set in **Outfit Light (300)** with `0.02em` letter-spacing.

---

## 2. Nordic Calm Palette

Vasa frames dark clinical imaging monitors (X-ray Cine, 3D Beating Heart, 3-Plane CT MPR, IVUS/OCT, StentBoost, and Mac-Lab) inside serene Nordic daylight or low-glare Midnight chrome.

| Role | Name | Hex | RGB Triplet | Usage |
| :--- | :--- | :--- | :--- | :--- |
| Ground | **Ice** | `#eef3f6` | `238 243 246` | Default light console canvas (`vasa-ice`) |
| Card | **Snow White** | `#ffffff` | `255 255 255` | Elevated light briefing cards & dialogs |
| Recessed | **Soft Ice** | `#e4ecf1` | `228 236 241` | Light inset controls, segmented tracks |
| Primary Ink / Dark Chassis | **Midnight** | `#0b1d33` | `11 29 51` | Primary text on Ice; primary dark surface (`vasa-midnight`) |
| Secondary Ink | **Slate** | `#5b6b7c` | `91 107 124` | Supporting labels, clinical metadata, quiet descriptions |
| Hairline | **Platinum** | `#d7dde3` | `215 221 227` | 1 px dividers, card strokes, framing around dark wells |
| Signature Accent | **Glacier** | `#7fc8e8` | `127 200 232` | Bifurcation dot, dark-mode primary CTA & active rings |
| Light-Mode CTA | **Deep Glacier** | `#187ea8` | `24 126 168` | WCAG-AA primary buttons, links, and active accents on Ice |
| Imaging Well | **Deep Midnight Well** | `#060d18` | `6 13 24` | X-ray, 3D Heart, CT MPR, IVUS/OCT, StentBoost & Mac-Lab |

### Switchable Console Themes (`data-theme` on `<html>`)
1. **`vasa-ice` *(Default)*** — **Vasa Ice**: Ice `#eef3f6` canvas, pure white cards, Midnight `#0b1d33` ink, Deep Glacier `#187ea8` primary actions, airy `10px`/`14px` Nordic radii, and preserved dark `#060d18` `.cv-well` diagnostic monitors.
2. **`vasa-midnight`** — **Vasa Midnight**: Deep Nordic navy cath-lab room (`#071321` canvas, `#0b1d33` surface-1, `#112844` surface-2, `#19375a` surface-3), Ice `#eef3f6` ink, and Glacier `#7fc8e8` primary accents.
3. **`vasa-graphite`** — **Vasa Graphite**: Neutral deep graphite (`#0e0f12` canvas, `#15171b` surface-1) paired with Glacier `#7fc8e8` accents for monochrome-focused review.

---

## 3. Typography

- **Wordmark (`Vasa`):** `Outfit Variable`, weight **300 (Light)**, tracking `+0.02em`.
- **UI & Headings:** `Outfit Variable` — `400` body copy, `500` interactive controls & labels, `600` emphasis and section headings.
- **Clinical Numerals & HUD Telemetry:** `Geist Mono Variable` with `font-variant-numeric: tabular-nums` so heart rate, Ao/Pd pressures, iFR/FFR ratios, ATM gauges, and contrast mL stay rock-steady without horizontal jitter.

---

## 4. Voice & Touchpoints

- **Calm, clinical, and human.** Speak in plain English first, pairing everyday clarity with exact interventional cardiology terminology on hover or in clinical score tabs.
- **One primary action per view.** Keep `Start case` and the single CoachBar action button unmistakable in Deep Glacier (`vasa-ice`) or Glacier (`vasa-midnight`).
- **Portable files & exports:** Portable case packages use the `.vasa.json` extension (while retaining backwards-compatible import of legacy `.corovist.json` files). Exported PDF debriefs and DICOM-SR JSON files carry the footer: `Vasa — Cardiac Cath Lab Simulator (Simulated procedure · For training only)`.
