/**
 * Single source of truth for plain-English + interventional cardiology vocabulary
 * across Vasa (Vasa Labs): device names, actions, case cards, phase stepper,
 * proctor rationales, and the 22-term cath-lab glossary.
 */
import type { CardiacCase, PciDeviceId } from '../types/coronary';

/* -------------------------------------------------------------------------- */
/* PCI Device Catalog                                                          */
/* -------------------------------------------------------------------------- */

export const PCI_DEVICE_ORDER: ReadonlyArray<PciDeviceId> = [
  'guide',
  'wire',
  'balloon',
  'stent',
  'nc_balloon',
];

export interface PciDeviceMeta {
  id: PciDeviceId;
  /** Number key shortcut (`1`–`5`). */
  key: '1' | '2' | '3' | '4' | '5';
  /** Plain-English + cath-lab friendly name shown in the primary dock. */
  name: string;
  /** Short pill label for tight HUD readouts. */
  short: string;
  /** Full clinical device designation shown in tooltips & case reports. */
  clinical: string;
  /** One-sentence explanation of what this tool does in the coronary artery. */
  purpose: string;
  /** Accent hex colour used solely for 2D/3D device legend dots (matches canvas rendering). */
  color: string;
}

export const PCI_DEVICE_META: Record<PciDeviceId, PciDeviceMeta> = {
  guide: {
    id: 'guide',
    key: '1',
    name: 'Guide catheter',
    short: 'Guide',
    clinical: '6F Guide Catheter (EBU / JL4 / JR4 / AL1)',
    purpose:
      'Seats gently at the coronary opening (ostium) to deliver contrast dye and provide steady backup support for every wire and stent.',
    color: '#38bdf8',
  },
  wire: {
    id: 'wire',
    key: '2',
    name: 'Coronary wire',
    short: 'Wire',
    clinical: '0.014″ Coronary Workhorse & Pressure Wire',
    purpose:
      'Steerable hair-thin J-tip wire that crosses the blockage first, measures iFR/FFR pressure drop, and acts as the rail for balloons and stents.',
    color: '#facc15',
  },
  balloon: {
    id: 'balloon',
    key: '3',
    name: 'Pre-dil balloon',
    short: 'Pre-dil',
    clinical: 'Semi-Compliant Pre-Dilatation Balloon',
    purpose:
      'Opens a tight narrowing at nominal pressure (10–12 ATM) so blood flow starts returning and the stent can cross smoothly.',
    color: '#fb923c',
  },
  stent: {
    id: 'stent',
    key: '4',
    name: 'DES stent',
    short: 'Stent',
    clinical: 'Drug-Eluting Stent (DES) Delivery System',
    purpose:
      'Permanent laser-cut metal scaffold coated with anti-restenosis medication; inflates at ~12 ATM to prop the artery open long-term.',
    color: '#7fc8e8',
  },
  nc_balloon: {
    id: 'nc_balloon',
    key: '5',
    name: 'NC balloon',
    short: 'NC',
    clinical: 'High-Pressure Non-Compliant (NC) Balloon',
    purpose:
      'Stiff high-pressure balloon (16–20 ATM) used inside a deployed stent to crack heavy calcium rings and seat every strut flush against the wall.',
    color: '#c084fc',
  },
};

/* -------------------------------------------------------------------------- */
/* Cath-Lab Action Copy & Shortcuts                                            */
/* -------------------------------------------------------------------------- */

export type CardiacActionId =
  | 'advance'
  | 'retract'
  | 'steerLeft'
  | 'steerRight'
  | 'cine'
  | 'roadmap'
  | 'contrast'
  | 'xray'
  | 'ifr'
  | 'adenosine'
  | 'nitro'
  | 'defer'
  | 'inflate'
  | 'deflate'
  | 'breathHold';

export interface CardiacActionMeta {
  id: CardiacActionId;
  label: string;
  shortLabel: string;
  shortcut?: string;
  clinical: string;
  hint: string;
}

export const CARDIAC_ACTION_META: Record<CardiacActionId, CardiacActionMeta> = {
  advance: {
    id: 'advance',
    label: 'Advance',
    shortLabel: 'Push',
    shortcut: 'W',
    clinical: 'Advance active device distally',
    hint: 'Hold [W] to advance the selected guide, wire, balloon, or stent smoothly along the artery.',
  },
  retract: {
    id: 'retract',
    label: 'Pull back',
    shortLabel: 'Pull',
    shortcut: 'S',
    clinical: 'Retract active device proximally',
    hint: 'Hold [S] to withdraw gently — pull the guide back immediately if arterial pressure damps.',
  },
  steerLeft: {
    id: 'steerLeft',
    label: 'Torque CCW',
    shortLabel: 'Left',
    shortcut: 'A',
    clinical: 'Counter-clockwise wire torque',
    hint: 'Tap [A] to rotate the 0.014″ J-tip counter-clockwise and steer into the target branch at a fork.',
  },
  steerRight: {
    id: 'steerRight',
    label: 'Torque CW',
    shortLabel: 'Right',
    shortcut: 'D',
    clinical: 'Clockwise wire torque',
    hint: 'Tap [D] to rotate the 0.014″ J-tip clockwise and select the alternate branch at a fork.',
  },
  cine: {
    id: 'cine',
    label: 'Shoot cine',
    shortLabel: 'Cine',
    shortcut: 'X',
    clinical: '15 fps Coronary Cine Angiogram',
    hint: 'Press [X] to inject a timed puff of contrast dye and capture a high-clarity diagnostic movie of the arteries.',
  },
  roadmap: {
    id: 'roadmap',
    label: 'Roadmap',
    shortLabel: 'Roadmap',
    shortcut: 'R',
    clinical: 'ECG-Gated Dynamic Coronary Roadmap',
    hint: 'Press [R] to overlay a heartbeat-synced outline of the coronary tree so you can steer using less dye.',
  },
  contrast: {
    id: 'contrast',
    label: 'Test puff',
    shortLabel: 'Dye',
    shortcut: 'C',
    clinical: 'Manual Intracoronary Contrast Puff',
    hint: 'Hold [C] to release a small puff of iodine dye to check guide seating or side-branch flow.',
  },
  xray: {
    id: 'xray',
    label: 'X-ray pedal',
    shortLabel: 'Fluoro',
    shortcut: 'Space',
    clinical: 'Live Pulsed Fluoroscopy Pedal',
    hint: 'Hold [Space] to press the fluoroscopy foot pedal when manual X-ray control is enabled.',
  },
  ifr: {
    id: 'ifr',
    label: 'Measure iFR',
    shortLabel: 'iFR',
    shortcut: 'E',
    clinical: 'Equalize Pressure Wire & Measure Resting iFR',
    hint: 'Press [E] to zero the wire pressure sensor and measure the resting wave-free pressure ratio (ischemic ≤ 0.89).',
  },
  adenosine: {
    id: 'adenosine',
    label: 'Adenosine',
    shortLabel: 'FFR / Adeno',
    shortcut: 'F',
    clinical: 'Intracoronary Adenosine (Stress FFR & No-Reflow Rescue)',
    hint: 'Press [F] to dilate tiny heart vessels for stress FFR (treat if ≤ 0.80) or to restore slow blood flow (no-reflow).',
  },
  nitro: {
    id: 'nitro',
    label: 'IC Nitro',
    shortLabel: 'Nitro',
    shortcut: 'N',
    clinical: 'Intracoronary Nitroglycerin (200 mcg)',
    hint: 'Press [N] to relax coronary artery spasm and reveal the true healthy vessel diameter.',
  },
  defer: {
    id: 'defer',
    label: 'Defer to meds',
    shortLabel: 'Defer (OMT)',
    clinical: 'Defer PCI to Optimal Medical Therapy',
    hint: 'When FFR > 0.80 and iFR > 0.89, medication outperforms stenting — finish safely without placing a stent.',
  },
  inflate: {
    id: 'inflate',
    label: 'Inflate',
    shortLabel: 'Inflate',
    clinical: 'Pressurize Balloon / Stent Indeflator',
    hint: 'Raise indeflator pressure (ATM) to pre-dilate plaque, deploy a stent (~12 ATM), or crack calcium (16–18 ATM).',
  },
  deflate: {
    id: 'deflate',
    label: 'Deflate',
    shortLabel: 'Deflate',
    shortcut: '0',
    clinical: 'Release Balloon Pressure to 0 ATM',
    hint: 'Press [0] to deflate immediately once the balloon has held for ~3 seconds — never block coronary blood flow too long.',
  },
  breathHold: {
    id: 'breathHold',
    label: 'Breath hold',
    shortLabel: 'Hold breath',
    shortcut: 'B',
    clinical: 'Suspend Diaphragmatic Respiratory Motion',
    hint: 'Press [B] to ask the patient to hold their breath briefly for rock-steady stent placement.',
  },
};

/* -------------------------------------------------------------------------- */
/* Case Plain-English Framing (All 13 Built-In Cases + Custom Fallback)        */
/* -------------------------------------------------------------------------- */

export type CardiacCaseDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';
export type CardiacCaseGroup = 'start' | 'core' | 'complex';

export interface CardiacCasePlainCopy {
  plainTitle: string;
  difficulty: CardiacCaseDifficulty;
  group: CardiacCaseGroup;
  plainSummary: string;
  plainPlanHeadline: string;
  plainPlanBody: string;
  startHere?: boolean;
}

export const CARDIAC_CASE_COPY: Record<string, CardiacCasePlainCopy> = {
  stemi_lad_prox: {
    plainTitle: 'Proximal LAD Heart Attack',
    difficulty: 'Beginner',
    group: 'start',
    startHere: true,
    plainSummary:
      'A fresh blood clot has completely blocked the main front heart artery (proximal LAD), causing an active heart attack.',
    plainPlanHeadline: 'Primary stenting (PCI)',
    plainPlanBody:
      'Shoot a quick angiogram, cross the soft clot with the coronary wire, gently open with a balloon, and place a drug-eluting stent to restore full TIMI 3 flow.',
  },
  'cta-cardio-real-lad': {
    plainTitle: 'Tight Mid-LAD Narrowing (Full 3D CT)',
    difficulty: 'Intermediate',
    group: 'start',
    plainSummary:
      'An 84% narrowing in the front heart artery paired with a genuine full-chest 3D cardiac CT scan you can slice before stepping into the cath lab.',
    plainPlanHeadline: 'Review 3D CT, pre-dilate & stent',
    plainPlanBody:
      'Inspect the 3-plane cardiac CT and coronary ostia, then wire the mid-LAD, prepare the plaque, and deploy a 3.25×24 mm drug-eluting stent.',
  },
  calcific_lad_mid: {
    plainTitle: 'Heavily Calcified Mid-LAD',
    difficulty: 'Intermediate',
    group: 'core',
    plainSummary:
      'Rock-hard calcium wraps 270° around the middle of the front heart artery — an ordinary balloon will pinch in the middle instead of opening evenly.',
    plainPlanHeadline: 'Pre-dilate, stent & crack calcium with NC balloon',
    plainPlanBody:
      'Inspect the thick calcium arc on IVUS or OCT, deploy the stent, then inflate the high-pressure NC balloon (16–18 ATM) to fracture the ring and check StentBoost.',
  },
  stemi_rca_mid: {
    plainTitle: 'Inferior Heart Attack (Right Artery)',
    difficulty: 'Intermediate',
    group: 'core',
    plainSummary:
      'A near-total blockage in the large right coronary artery is causing an inferior heart attack and a slow heart rate.',
    plainPlanHeadline: 'Gentle RCA stenting — watch guide pressure',
    plainPlanBody:
      'Keep the JR4 guide coaxially seated (don’t push too deep or Ao pressure will damp), use breath-hold to steady the fast-moving RCA, and restore TIMI 3 flow.',
  },
  bifurcation_lad_d1: {
    plainTitle: 'LAD / Diagonal Branch Fork',
    difficulty: 'Intermediate',
    group: 'core',
    plainSummary:
      'Plaque sits right at the Y-shaped fork where the first diagonal branch leaves the front heart artery (Medina 1,1,1).',
    plainPlanHeadline: 'Provisional main-vessel stenting & side-branch watch',
    plainPlanBody:
      'Use RAO Cranial / Spider views to separate the fork clearly, wire the main LAD cleanly, stent across the lesion, and confirm the diagonal branch stays wide open.',
  },
  borderline_lcx_ffr: {
    plainTitle: 'Borderline Left Circumflex (Check First!)',
    difficulty: 'Beginner',
    group: 'core',
    plainSummary:
      'A moderate 58% narrowing in a dominant left circumflex artery looks suspicious on X-ray, but X-ray shadows often overestimate true blockage.',
    plainPlanHeadline: 'Measure iFR & FFR first — likely defer to medicine',
    plainPlanBody:
      'Cross with the pressure wire, measure resting iFR and Adenosine stress FFR. If FFR > 0.80, defer stenting to medical therapy — clinical trials show patients do better without an unneeded stent.',
  },
  'left-dom-lm-trifurcation': {
    plainTitle: 'Left Main Three-Way Fork',
    difficulty: 'Advanced',
    group: 'complex',
    plainSummary:
      'A critical 88% narrowing sits at the end of the left main trunk where it splits into three major arteries feeding almost the entire left ventricle.',
    plainPlanHeadline: 'High-stakes left main stenting with IVUS/NC optimization',
    plainPlanBody:
      'Unfold the three-way fork in the Spider view, keep balloon inflations brief to avoid ischemia, deploy the stent accurately, and optimize proximal expansion with an NC balloon.',
  },
  'codom-multivessel-lad': {
    plainTitle: 'Multi-Vessel Tight LAD',
    difficulty: 'Advanced',
    group: 'complex',
    plainSummary:
      'A long 22 mm calcified narrowing in a diabetic patient with reduced kidney function (strict 138 mL contrast dye limit).',
    plainPlanHeadline: 'Low-contrast PCI using Roadmap & NC post-dilatation',
    plainPlanBody:
      'Capture a Dynamic Coronary Roadmap early so you can navigate with minimal contrast dye, crack the 210° calcium ring with the NC balloon, and protect the kidneys.',
  },
  'calcific-rca-cto': {
    plainTitle: 'Chronic 100% Right Artery Blockage',
    difficulty: 'Advanced',
    group: 'complex',
    plainSummary:
      'A long-standing, rock-hard 100% occlusion in the middle right coronary artery with a blunt cap (J-CTO score 3/5).',
    plainPlanHeadline: 'Patient wire crossing, NC fracture & ALARA camera angles',
    plainPlanBody:
      'Rely on strong AL1 guide backup to cross carefully without high wall force, crack the 240° calcium ring at high pressure, and rotate camera angles to protect skin dose.',
  },
  'shepherds-crook-rca': {
    plainTitle: 'High-Takeoff Right Artery (Shepherd’s Crook)',
    difficulty: 'Advanced',
    group: 'complex',
    plainSummary:
      'The right coronary artery sweeps sharply upward right off the aorta like a shepherd’s staff, making catheters prone to kicking out.',
    plainPlanHeadline: 'Steady AL1 support around the tight proximal bend',
    plainPlanBody:
      'Keep coaxial alignment without deep-seating into the ostium, steer gently around the +4.9 mm upward loop, and use breath-hold while tracking the stent into position.',
  },
  'post-cabg-svg-pci': {
    plainTitle: 'Post-Bypass Vein Graft Narrowing (Full 3D CT)',
    difficulty: 'Advanced',
    group: 'complex',
    plainSummary:
      'An 11-year-old saphenous vein bypass graft has developed a soft, fragile 84% narrowing alongside a healthy LIMA graft (includes real 3D cardiac CT).',
    plainPlanHeadline: 'Gentle stenting — guard against no-reflow',
    plainPlanBody:
      'Avoid aggressive high-pressure inflation inside the fragile vein graft; deploy cleanly at nominal pressure and keep Adenosine ready if tiny plaque debris slows blood flow.',
  },
  'kawasaki-giant-aneurysm': {
    plainTitle: 'Giant Coronary Aneurysm (Kawasaki)',
    difficulty: 'Advanced',
    group: 'complex',
    plainSummary:
      'Adult Kawasaki sequelae left a massive 20.2 mm ballooned aneurysm in the proximal LAD followed by a calcified exit narrowing.',
    plainPlanHeadline: 'IVUS landing-zone mapping beyond the aneurysm sac',
    plainPlanBody:
      'Use IVUS to identify true normal-sized artery beyond the giant aneurysm so the stent lands solidly in healthy tissue instead of floating inside the wide sac.',
  },
  'vmr-normal-physiology': {
    plainTitle: 'Normal Heart & Aorta Check (Full 3D CT)',
    difficulty: 'Beginner',
    group: 'core',
    plainSummary:
      'A healthy 24-branch real human cardiac CT with only mild 54% plaque — ideal for practicing diagnostic views, wire handling, and safe physiology deferral.',
    plainPlanHeadline: 'Diagnostic angiogram, iFR/FFR check & defer safely',
    plainPlanBody:
      'Explore the full 3-plane cardiac CT and coronary tree, cross gently with the pressure wire to confirm normal iFR/FFR (>0.80), and defer stenting to medical therapy.',
  },
};

/**
 * Returns plain-English framing for any built-in OR user-created / imported upcoming case.
 */
export function getCardiacCasePlainCopy(cardiacCase: CardiacCase): CardiacCasePlainCopy {
  const known = CARDIAC_CASE_COPY[cardiacCase.id];
  if (known) return known;

  const stenosis = Math.round(cardiacCase.initialLesion.percentDiameterStenosis);
  const calcium = Math.round(cardiacCase.initialLesion.calcificationArcDeg);

  if (cardiacCase.shouldDeferPci) {
    return {
      plainTitle: cardiacCase.shortTitle || cardiacCase.title,
      difficulty: 'Beginner',
      group: 'core',
      plainSummary: `Moderate ${stenosis}% narrowing in ${cardiacCase.targetVesselLabel}. Check resting iFR and Adenosine stress FFR before deciding whether a stent is truly needed.`,
      plainPlanHeadline: 'Measure iFR & FFR first — defer if non-ischemic',
      plainPlanBody:
        'Cross with the pressure wire, equalize for iFR, give Adenosine for FFR, and defer to optimal medical therapy if FFR stays above 0.80.',
    };
  }

  if (cardiacCase.clinicalSyndrome === 'STEMI') {
    return {
      plainTitle: cardiacCase.shortTitle || cardiacCase.title,
      difficulty: 'Intermediate',
      group: 'core',
      plainSummary: `Acute heart attack caused by a ${stenosis}% blockage in ${cardiacCase.targetVesselLabel}. Re-open the artery promptly and protect microvascular flow.`,
      plainPlanHeadline: 'Emergent primary stenting (PCI)',
      plainPlanBody:
        'Shoot a baseline cine angiogram, wire across the culprit lesion, pre-dilate gently, deploy a drug-eluting stent, and confirm brisk TIMI 3 flow.',
    };
  }

  const needsCalciumCrack = calcium >= 180;
  return {
    plainTitle: cardiacCase.shortTitle || cardiacCase.title,
    difficulty: needsCalciumCrack || cardiacCase.urgencyTag === 'COMPLEX' ? 'Advanced' : 'Intermediate',
    group: cardiacCase.isUpcomingCase ? 'start' : needsCalciumCrack ? 'complex' : 'core',
    plainSummary: `${stenosis}% narrowing in ${cardiacCase.targetVesselLabel}${
      needsCalciumCrack ? ` with heavy ${calcium}° calcium` : ''
    }${cardiacCase.hasRealCtMpr ? ' — includes live 3-plane 3D cardiac CT.' : '.'}`,
    plainPlanHeadline: needsCalciumCrack
      ? 'Pre-dilate, stent & crack calcium with NC balloon'
      : 'Wire, prepare lesion & deploy drug-eluting stent',
    plainPlanBody: needsCalciumCrack
      ? 'Use IVUS/OCT to inspect the calcium arc, pre-dilate, deploy the stent, and post-dilate at 16–18 ATM with the NC balloon until fully expanded.'
      : 'Confirm coaxial guide seating, shoot baseline cine, cross with the 0.014″ wire, deploy the stent smoothly, and confirm TIMI 3 flow on final cine.',
  };
}

/* -------------------------------------------------------------------------- */
/* Top Phase Stepper Labels & Proctor Rationales                               */
/* -------------------------------------------------------------------------- */

/** Standard 5-phase PCI progress stepper shown in the minimalist Cath Lab header. */
export const CARDIAC_PHASE_LABELS: ReadonlyArray<string> = [
  'Angiogram',
  'Wire & Check',
  'Prepare',
  'Stent',
  'Final check',
];

/** 4-phase physiology-deferral stepper when `cardiacCase.shouldDeferPci` is true. */
export const CARDIAC_DEFER_PHASE_LABELS: ReadonlyArray<string> = [
  'Angiogram',
  'Wire & iFR',
  'Stress FFR',
  'Defer to Meds',
];

/** Plain-English clinical rationale keyed by `CardiacProctorStep.id`. */
export const CARDIAC_PROCTOR_WHY: Record<string, string> = {
  engage_cine:
    'A coaxially seated 6F guide gives safe arterial pressure and clear dye filling; the baseline 15 fps cine maps the exact narrowing and healthy reference diameter.',
  wire_cross:
    'Crossing gently with a 0.014″ wire creates a safe, continuous rail into the distal artery so every balloon and stent tracks smoothly without injuring the wall.',
  wire_phys:
    'Angiograms alone often misjudge moderate blockages. Measuring resting iFR and Adenosine stress FFR directly measures whether the heart muscle is actually starved of blood.',
  predil_stent:
    'Pre-dilatation opens a channel through tight plaque and tests vessel compliance; deploying the drug-eluting stent at ~12 ATM scaffolds the artery open long-term.',
  optimize:
    'Under-expanded stents are the leading cause of stent clotting and re-narrowing. High-pressure NC post-dilatation cracks stiff calcium rings and seats every strut flush.',
  defer_omt:
    'Landmark cardiology trials (DEFER, FAME, DEFINE-FLAIR) prove that non-ischemic narrowings (FFR > 0.80) have fewer complications on optimal medical therapy than with an unnecessary stent.',
  verify_safe:
    'Before withdrawing, verify stable aortic pressure, normal ECG rhythm, and smooth wire retraction with zero vessel spasm or injury.',
  final_cine:
    'A final confirmation angiogram documents brisk TIMI 3 blood flow down the entire artery, patent side branches, and clean stent edges with no dissection or leak.',
};

/* -------------------------------------------------------------------------- */
/* Interventional Cardiology Glossary (22 Essential Terms)                     */
/* -------------------------------------------------------------------------- */

export interface CardiacGlossaryEntry {
  id: string;
  term: string;
  plainName: string;
  category: 'Procedure' | 'Imaging' | 'Physiology' | 'Safety' | 'Planning';
  summary: string;
}

export const CARDIAC_GLOSSARY: ReadonlyArray<CardiacGlossaryEntry> = [
  {
    id: 'stemi',
    term: 'STEMI',
    plainName: 'Major heart attack from a completely blocked artery',
    category: 'Procedure',
    summary:
      'ST-Elevation Myocardial Infarction occurs when a fresh clot seals off a coronary artery, starving downstream heart muscle. Every minute counts to re-open the artery via primary PCI.',
  },
  {
    id: 'pci',
    term: 'PCI',
    plainName: 'Coronary angioplasty & stenting',
    category: 'Procedure',
    summary:
      'Percutaneous Coronary Intervention threads hair-thin wires, balloons, and a drug-eluting stent from the wrist (radial) or groin (femoral) artery to re-open a narrowed heart artery without open-chest surgery.',
  },
  {
    id: 'timi',
    term: 'TIMI Flow (0–3)',
    plainName: 'Coronary blood-flow score',
    category: 'Physiology',
    summary:
      'Grades how briskly contrast dye travels down the heart artery: TIMI 0 = completely stopped; TIMI 1 = trickle past blockage; TIMI 2 = sluggish full filling; TIMI 3 = normal, brisk, complete flow (the goal of PCI).',
  },
  {
    id: 'guide-catheter',
    term: '6F Guide Catheter',
    plainName: 'Hollow support tube seated at the artery opening',
    category: 'Procedure',
    summary:
      'A 2 mm-wide shaped tube (EBU 3.5 or JL4 for the left coronary; JR4 or AL1 for the right) that parks gently at the coronary ostium to inject dye, monitor aortic pressure, and brace your wire and stent.',
  },
  {
    id: 'coronary-wire',
    term: '0.014″ Coronary Wire',
    plainName: 'Hair-thin steerable guidewire',
    category: 'Procedure',
    summary:
      'A 0.36 mm flexible wire with a curved J-tip that you steer across the blockage first. Once parked distally, every balloon and stent slides smoothly along it like a train on a track.',
  },
  {
    id: 'cine',
    term: 'Cine Angiogram',
    plainName: 'High-clarity X-ray movie with contrast dye',
    category: 'Imaging',
    summary:
      'Records at 15 frames per second while iodine dye fills the beating coronary tree, revealing the exact narrowing severity, clot, side branches, and TIMI blood flow.',
  },
  {
    id: 'roadmap',
    term: 'Dynamic Coronary Roadmap',
    plainName: 'Heartbeat-synced vessel trace overlay',
    category: 'Imaging',
    summary:
      'Locks the arterial tree from your last cine run onto the live ECG cycle and displays it as a faint guide overlay, letting you steer wires and place stents accurately with far less kidney contrast dye.',
  },
  {
    id: 'ifr',
    term: 'iFR',
    plainName: 'Resting coronary pressure check (no drug needed)',
    category: 'Physiology',
    summary:
      'Instantaneous Wave-Free Ratio compares distal artery pressure (Pd) to aortic pressure (Pa) during the calm mid-diastolic window. Values ≤ 0.89 indicate flow-limiting ischemia; > 0.89 suggests safe deferral.',
  },
  {
    id: 'ffr',
    term: 'FFR & Adenosine',
    plainName: 'Stress blood-flow test across a narrowing',
    category: 'Physiology',
    summary:
      'Intracoronary Adenosine briefly opens tiny heart blood vessels to maximum flow. Fractional Flow Reserve (Pd/Pa during hyperemia) ≤ 0.80 proves the blockage restricts oxygen; > 0.80 means medication beats stenting.',
  },
  {
    id: 'ivus',
    term: 'IVUS (40 MHz)',
    plainName: 'Miniature ultrasound camera inside the artery',
    category: 'Imaging',
    summary:
      'Intravascular Ultrasound looks through blood without dye to measure true healthy vessel size, detect dark acoustic shadows behind thick calcium, and verify full stent expansion.',
  },
  {
    id: 'oct',
    term: 'OCT (1310 nm)',
    plainName: 'Microscopic near-infrared light scan inside the artery',
    category: 'Imaging',
    summary:
      'Optical Coherence Tomography uses a brief clear flush of contrast to produce 10-micron cross-sections — revealing exact calcium thickness, tiny stent-strut gaps (malapposition), and edge tears.',
  },
  {
    id: 'stentboost',
    term: 'StentBoost Live',
    plainName: 'Motion-frozen X-ray zoom on stent struts',
    category: 'Imaging',
    summary:
      'Aligns dozens of beating X-ray frames using the balloon’s two radiopaque marker dots to reveal a crisp, stationary silhouette of the metal stent — making under-expanded waists immediately obvious.',
  },
  {
    id: 'indeflator',
    term: 'Indeflator (ATM)',
    plainName: 'Handheld pressure syringe for balloons & stents',
    category: 'Procedure',
    summary:
      'Pressurizes balloons in atmospheres (ATM): ~10–12 ATM is nominal for pre-dilatation and stent deployment; 16–20 ATM with an NC balloon cracks heavy calcium. Always deflate back to 0 ATM promptly!',
  },
  {
    id: 'dog-boning',
    term: 'Calcific Dog-Boning & NC Fracture',
    plainName: 'Hourglass balloon pinching from hard calcium',
    category: 'Procedure',
    summary:
      'Thick circumferential calcium resists ordinary balloons, causing them to bulge at the ends and pinch in the middle ("dog-bone"). Switching to a stiff non-compliant (NC) balloon at 16–18 ATM fractures the ring safely.',
  },
  {
    id: 'ostial-damping',
    term: 'Ostial Damping & Ventricularization',
    plainName: 'Guide catheter wedged too deep, choking blood flow',
    category: 'Safety',
    summary:
      'If the 6F guide wedges into the coronary opening, the live red aortic waveform flattens ("damped") or drops deeply in diastole ("ventricularized"). Never inject dye while damped — pull the guide back gently first!',
  },
  {
    id: 'no-reflow',
    term: 'No-Reflow',
    plainName: 'Micro-vessels plugged by tiny clot or plaque debris',
    category: 'Safety',
    summary:
      'Even after the main artery looks wide open, tiny downstream capillaries can spasm or plug after stenting a fresh heart-attack clot or old vein graft. Prompt intracoronary Adenosine rescues microvascular flow.',
  },
  {
    id: 'vasospasm',
    term: 'Coronary Vasospasm',
    plainName: 'Sudden artery muscle squeeze',
    category: 'Safety',
    summary:
      'Rough wire movement or cold dye can make the artery wall clamp down temporarily, mimicking a tight blockage. Giving intracoronary Nitroglycerin relaxes the wall within seconds.',
  },
  {
    id: 'ellis-perforation',
    term: 'Ellis Perforation',
    plainName: 'Leak or tear through the coronary wall',
    category: 'Safety',
    summary:
      'Over-sizing or inflating past burst pressure can tear the vessel wall, leaking contrast into the heart sac (Ellis Grade III). Immediately center a balloon across the leak and inflate gently at ~5 ATM to seal it.',
  },
  {
    id: 'scct-segments',
    term: 'SCCT 1–18 Segments',
    plainName: 'Standard coronary artery map numbers',
    category: 'Planning',
    summary:
      'The Society of Cardiovascular Computed Tomography standardizes every artery region: Seg 1–4 (RCA & PDA), Seg 5 (Left Main), Seg 6–10 (LAD & Diagonals), Seg 11–18 (LCx, Obtuse Marginals & Ramus).',
  },
  {
    id: 'clinical-scores',
    term: 'SYNTAX I / Fujino / J-CTO',
    plainName: 'Pre-case difficulty & calcium risk scores',
    category: 'Planning',
    summary:
      'SYNTAX I grades overall multi-vessel complexity; Fujino (0–4) predicts whether calcium needs high-pressure NC cracking (score 4 = >180° arc, >0.5 mm thick, >5 mm long); J-CTO (0–5) grades chronic total occlusion difficulty.',
  },
  {
    id: 'contrast-limit',
    term: 'Kidney Contrast Limit (3× eGFR)',
    plainName: 'Safe maximum dye budget for the kidneys',
    category: 'Safety',
    summary:
      'Iodine contrast dye is cleared by the kidneys. Staying under 3 × eGFR (in mL) dramatically reduces contrast-induced kidney injury — use Dynamic Roadmap and short test puffs to stay well under budget.',
  },
  {
    id: 'working-views',
    term: 'Working Views (Spider / RAO Cranial) & ALARA',
    plainName: 'Best X-ray camera angles & radiation safety',
    category: 'Imaging',
    summary:
      'C-arm angles unfold overlapping branches (Spider opens Left Main; RAO Cranial elongates mid-LAD; LAO 45° opens the RCA C-loop). Steep angles like Spider multiply skin dose >3× — rotate views periodically (ALARA) to stay below 2,000 mGy.',
  },
];
