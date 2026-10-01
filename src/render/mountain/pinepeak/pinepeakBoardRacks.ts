import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { seatOnGround } from '../placement';
import { PROP_SCALE } from './pinepeakScale';
import { bakeTemplate, type BoardRackTemplate } from './pinepeakLibrary';

/**
 * Snowboard racks (tools/blender/board_rack.py): the Blender template is a
 * timber A-frame with five vertex-coloured boards parked in it. Hand-placed
 * beside the three lift base stations — where a rider queues, boards stand
 * ready to grab — rather than scattered: a rack is a landmark, not scatter.
 *
 * The spots are DATA on purpose: pinepeakWorld.placePinePeakScenery reads
 * the same list to bake the obstacle colliders, so what you see is what you
 * hit. The template's bindings face +Z (Blender −Y → glTF +Z) and its boards
 * lean back toward −Z, so `yaw: Math.PI` turns the boards toward the queue
 * coming from the village, which is downhill (−Z) in this project.
 */

export interface BoardRackSpot {
  x: number;
  z: number;
  yaw: number;
}

/** Metres from the origin to the ground, minus how far the feet sink in. */
const SINK_M = 0.06;

/** Collider box (the frame bbox from Blender, a touch generous). */
export const BOARD_RACK_BOX = {
  width: 2.0 * PROP_SCALE,
  depth: 1.3 * PROP_SCALE,
  height: 1.85 * PROP_SCALE,
} as const;

export const BOARD_RACKS: readonly BoardRackSpot[] = [
  // Village plaza: equipment storage stays separate from terrace seating.
  { x: 43, z: -944, yaw: Math.PI },
  // Summit Express base: east of the station, clear of the summit-line arrival.
  { x: 172, z: -780, yaw: Math.PI },
  // Pine Lift base: behind and left of the terminal, angled at the flat pad.
  { x: -936, z: -292, yaw: Math.PI + 0.34 },
  // Ridge Lift base: south-east of the terminal, angled at the flat pad.
  { x: 986, z: -252, yaw: Math.PI - 0.3 },
];

export interface BoardRackVisuals {
  group: THREE.Group;
  dispose(): void;
}

/**
 * Bakes every spot into one static mesh per material (same trick the lift
 * hardware uses: a handful of draw calls for all the racks in the world).
 */
export function buildBoardRacks(
  template: BoardRackTemplate,
  groundY: (x: number, z: number) => number,
): BoardRackVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-board-racks';

  const matrices = BOARD_RACKS.map((spot) => {
    const y = seatOnGround(groundY, spot.x, spot.z, 0, SINK_M);
    return new THREE.Matrix4().compose(
      new THREE.Vector3(spot.x, y, spot.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spot.yaw, 0)),
      new THREE.Vector3(PROP_SCALE, PROP_SCALE, PROP_SCALE),
    );
  });

  for (const mesh of bakeTemplate(template.frame, matrices)) group.add(mesh);

  // The boards keep their COLOR_0, so they bake into one vertex-coloured mesh.
  const pieces = matrices.map((m) => template.boards.clone().applyMatrix4(m));
  const boards = mergeGeometries(pieces)!;
  for (const p of pieces) p.dispose();
  const boardMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
  });
  const boardMesh = new THREE.Mesh(boards, boardMaterial);
  boardMesh.castShadow = true;
  boardMesh.receiveShadow = true;
  group.add(boardMesh);

  return {
    group,
    dispose() {
      for (const child of group.children) {
        if (child instanceof THREE.Mesh) child.geometry.dispose();
      }
      boardMaterial.dispose();
      group.removeFromParent();
    },
  };
}
