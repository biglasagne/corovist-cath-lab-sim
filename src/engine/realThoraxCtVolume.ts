// ============================================================================
// CoroVIST v3.0 — Real Human Full-Thorax CT Volume Async Loader
// Loads `public/ct-volumes/thorax_drr_real.json` + `thorax_drr_real.rg8.gz`
// (3D Slicer CT-chest, BSD, 144×128×128 interleaved RG8 centered on exact
// Aortic Annulus (0, 0, 0) in DICOM LPS mm) for WebGL2 `sampler3D` DRR.
// ============================================================================

export interface RealThoraxCtMeta {
  dims: [number, number, number];
  minMm: [number, number, number];
  maxMm: [number, number, number];
  spacingMm?: [number, number, number];
  format: 'rg8';
  source: string;
  annulusOriginalLpsMm?: [number, number, number];
}

export interface RealThoraxCtVolume {
  meta: RealThoraxCtMeta;
  /** Interleaved RG8 (width=144, height=128, depth=128, C-order z,y,x,2) ready for gl.texImage3D */
  rg8: Uint8Array;
}

const META_URL = './ct-volumes/thorax_drr_real.json';
const DATA_URL = './ct-volumes/thorax_drr_real.rg8.gz';

let loadedVolume: RealThoraxCtVolume | null = null;
let loadState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
const listeners = new Set<() => void>();

async function gunzipIfNeeded(raw: Uint8Array): Promise<Uint8Array> {
  // Check standard RFC 1952 gzip magic header (0x1f, 0x8b)
  const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
  if (!isGzip) return raw;

  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable for thorax_drr_real.rg8.gz');
  }

  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const stream = new Blob([copy.buffer])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  const decompressedBuf = await new Response(stream).arrayBuffer();
  return new Uint8Array(decompressedBuf);
}

/**
 * Trigger singleton background fetch + gzip decompression of the real human thorax CT volume.
 * Optionally registers `onReady` callback (invoked immediately if already loaded, or once when ready).
 * Returns an unsubscribe function.
 */
export function ensureRealThoraxCtLoaded(onReady?: () => void): () => void {
  if (loadedVolume) {
    if (onReady) onReady();
    return () => {};
  }

  if (onReady) {
    listeners.add(onReady);
  }

  if (loadState === 'idle' && typeof window !== 'undefined' && typeof fetch === 'function') {
    loadState = 'loading';
    void (async () => {
      try {
        const [metaRes, binRes] = await Promise.all([fetch(META_URL), fetch(DATA_URL)]);
        if (!metaRes.ok || !binRes.ok) {
          throw new Error(`CT volume HTTP ${metaRes.status}/${binRes.status}`);
        }
        const meta = (await metaRes.json()) as RealThoraxCtMeta;
        const binBuf = await binRes.arrayBuffer();
        const rg8 = await gunzipIfNeeded(new Uint8Array(binBuf));
        const expectedLen = meta.dims[0] * meta.dims[1] * meta.dims[2] * 2;
        if (rg8.byteLength < expectedLen) {
          throw new Error(`Unexpected RG8 byte length ${rg8.byteLength} < ${expectedLen}`);
        }

        loadedVolume = {
          meta,
          rg8: rg8.byteLength === expectedLen ? rg8 : rg8.subarray(0, expectedLen),
        };
        loadState = 'ready';

        for (const cb of Array.from(listeners)) {
          try {
            cb();
          } catch {
            // Isolate subscriber errors
          }
        }
        listeners.clear();
      } catch {
        loadState = 'error';
        listeners.clear();
      }
    })();
  }

  return () => {
    if (onReady) listeners.delete(onReady);
  };
}

export function getRealThoraxCtVolume(): RealThoraxCtVolume | null {
  return loadedVolume;
}

export function isRealThoraxCtReady(): boolean {
  return loadedVolume !== null;
}
