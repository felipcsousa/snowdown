import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { meshTemplate, type MeshTemplate } from './meshTemplates';
import type { SnowgunKind, SnowgunTemplates } from './pinepeakSnowguns';

export type SnowgunLoader = (kind: SnowgunKind) => Promise<MeshTemplate>;

async function loadTemplate(kind: SnowgunKind): Promise<MeshTemplate> {
  const { scene } = await new GLTFLoader().loadAsync(`assets/pinepeak/${kind}_gun.glb`);
  try {
    return meshTemplate(scene, `${kind.toUpperCase()}_GUN`);
  } finally {
    // Extraction clones the resources: the downloaded scene is no longer owned.
    scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry.dispose();
      for (const material of Array.isArray(node.material) ? node.material : [node.material])
        material.dispose();
    });
  }
}

function disposeTemplate(template: MeshTemplate): void {
  template.geometry.dispose();
  for (const material of template.materials) material.dispose();
}

/** Library-owned demand cache, including assets that finish loading after retirement. */
export class SnowgunAssets {
  readonly templates: SnowgunTemplates = {};
  private readonly requests = new Map<SnowgunKind, Promise<MeshTemplate | null>>();
  private disposed = false;

  constructor(private readonly loader: SnowgunLoader = loadTemplate) {}

  load(kind: SnowgunKind): Promise<MeshTemplate | null> {
    if (this.disposed) return Promise.resolve(null);
    const cached = this.requests.get(kind);
    if (cached) return cached;
    const request = this.loader(kind).then(
      (template) => {
        if (this.disposed) {
          disposeTemplate(template);
          return null;
        }
        this.templates[kind] = template;
        return template;
      },
      (error: unknown) => {
        console.warn(`Snowgun ${kind} unavailable`, error);
        return null;
      },
    );
    this.requests.set(kind, request);
    return request;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const template of Object.values(this.templates)) disposeTemplate(template);
    this.requests.clear();
  }
}
