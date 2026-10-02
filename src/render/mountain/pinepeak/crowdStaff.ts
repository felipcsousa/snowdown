import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { Figure, poseEnvelopes, type CrowdRig } from './crowdFigure';
import type { StaffLook } from './pinepeakNodes';
import { isMobileTier } from '../../quality';

/**
 * The resort's staff — the instructors and the heliski guide — as characters
 * of their own: assets/characters/staff.glb holds one skinned mesh per person
 * (tools/blender/build_staff.py), all on the rider's skeleton, so they play
 * the rider's clips. The people the player comes to talk to carry more
 * detail than anyone else on the mountain, and show a face.
 */

/** Mesh of each member of staff in the GLB. */
export const STAFF_MESH: Record<StaffLook, string> = {
  lia: 'staff_lia',
  teo: 'staff_teo',
  bento: 'staff_bento',
  guide: 'staff_guide',
};

/** The staff keep their full mesh about twice as far as the crowd does: the
 *  player walks up to them, and a face is the first thing a simplifier eats. */
const STAFF_DETAIL = isMobileTier() ? { far: 32, near: 27 } : { far: 55, near: 48 };

export class StaffRig {
  private readonly envelopes: THREE.Sphere[];
  private readonly figures: Figure[] = [];
  private readonly names = new Set<string>();

  /**
   * `crowd` lends what the two share: the clips (the staff GLB carries none)
   * and the size and placement of a body in its figure.
   */
  constructor(
    private readonly template: THREE.Object3D,
    private readonly crowd: CrowdRig,
    clips: readonly string[],
  ) {
    const probe = cloneSkinned(template);
    probe.position.set(0, 0, 0);
    probe.rotation.set(0, 0, 0);
    probe.scale.set(1, 1, 1);
    probe.updateWorldMatrix(true, true);
    probe.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) this.names.add(o.name);
    });
    this.envelopes = poseEnvelopes(probe, crowd.clips([...clips]));
  }

  /** Is this member of staff in the GLB? */
  has(look: StaffLook): boolean {
    return this.names.has(STAFF_MESH[look]);
  }

  figure(loops: readonly string[], look: StaffLook, slot: number): Figure {
    const mesh = STAFF_MESH[look];
    const figure = new Figure(
      this.template,
      (body) => this.crowd.bodyLocal.decompose(body.position, body.quaternion, body.scale),
      null,
      this.envelopes,
      this.crowd.clips(loops),
      this.crowd.gestures,
      hash01(slot, 3, 97),
      slot % 2 === 1,
      (name) => name === mesh,
      STAFF_DETAIL,
    );
    this.figures.push(figure);
    return figure;
  }

  dispose(): void {
    for (const figure of this.figures) figure.dispose();
  }
}
