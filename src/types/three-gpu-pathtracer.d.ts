declare module "three-gpu-pathtracer" {
  import * as THREE from "three";

  export class PhysicalCamera extends THREE.PerspectiveCamera {
    fStop: number;
    apertureBlades: number;
    apertureRotation: number;
    focusDistance: number;
    anamorphicRatio: number;
    bokehSize: number;
  }

  export class WebGLPathTracer {
    constructor(renderer: THREE.WebGLRenderer);
    multipleImportanceSampling: boolean;
    transmissiveBounces: number;
    bounces: number;
    filterGlossyFactor: number;
    readonly samples: number;
    readonly target: THREE.WebGLRenderTarget;
    readonly tiles: THREE.Vector2;
    stableNoise: boolean;
    readonly isCompiling: boolean;
    renderDelay: number;
    minSamples: number;
    fadeDuration: number;
    enablePathTracing: boolean;
    pausePathTracing: boolean;
    dynamicLowRes: boolean;
    lowResScale: number;
    renderScale: number;
    synchronizeRenderSize: boolean;
    rasterizeScene: boolean;
    renderToCanvas: boolean;
    textureSize: THREE.Vector2;
    setScene(scene: THREE.Scene, camera: THREE.Camera, options?: { onProgress?: (v: number) => void }): void;
    setSceneAsync(scene: THREE.Scene, camera: THREE.Camera, options?: { onProgress?: (v: number) => void }): Promise<void>;
    setCamera(camera: THREE.Camera): void;
    updateCamera(): void;
    updateMaterials(): void;
    updateLights(): void;
    updateEnvironment(): void;
    renderSample(): void;
    reset(): void;
    dispose(): void;
  }
}
