export interface GraphicsCapabilities {
  webgl2: boolean;
  webgpu: boolean;
  offscreenCanvas: boolean;
  recommendedQuality: 'low' | 'medium' | 'high' | 'ultra';
  rendererLabel: string;
}

export async function detectGraphicsCapabilities(): Promise<GraphicsCapabilities> {
  let webgl2 = false;
  let webgpu = false;
  let offscreenCanvas = false;
  let rendererLabel = 'Unavailable';

  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      if (gl) {
        webgl2 = true;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) {
          rendererLabel = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
        } else {
          rendererLabel = 'WebGL 2.0';
        }
      }
    } catch {
      webgl2 = false;
    }
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    offscreenCanvas = true;
  }

  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
      if (gpu) {
        const adapter = await gpu.requestAdapter();
        webgpu = Boolean(adapter);
      }
    } catch {
      webgpu = false;
    }
  }

  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const recommendedQuality =
    !webgl2 ? 'low' : cores >= 8 ? 'high' : cores >= 4 ? 'medium' : 'low';

  return {
    webgl2,
    webgpu,
    offscreenCanvas,
    recommendedQuality,
    rendererLabel,
  };
}
