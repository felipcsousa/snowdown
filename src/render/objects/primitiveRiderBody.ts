import * as THREE from 'three';

/**
 * Primitive fallback rider (kept until — and in case — a character GLB
 * loads): bent legs, hips, jacketed torso with backpack, balancing arms and
 * a helmeted head, all box/capsule primitives in the avatar's rig space.
 * Owns every material it uses — the whole group is disposed when a GLB rider
 * attaches, so nothing here may be shared with the kept board rig.
 */

const JACKET = 0xf26b25;
const JACKET_DARK = 0xd95a1c;
const PANTS = 0x2c3036;
const DARK = 0x1e2126;
const SKIN = 0xc99169;

export function buildPrimitiveRiderBody(): THREE.Group {
  const body = new THREE.Group();
  const jacketMat = new THREE.MeshStandardMaterial({ color: JACKET, roughness: 0.62 });
  const jacketDarkMat = new THREE.MeshStandardMaterial({ color: JACKET_DARK, roughness: 0.65 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: PANTS, roughness: 0.72 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55 });
  const packMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55 });
  const skinMat = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 });

  // legs: bent knees, feet planted across the board
  // hip anchors at ±0.1 x; ankles follow the boots
  buildLeg(body, pantsMat, -0.1, -0.3, 0.2);
  buildLeg(body, pantsMat, 0.1, 0.32, -0.14);

  // --- hips -----------------------------------------------------------------
  const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.16, 4, 10), pantsMat);
  hips.scale.set(1.3, 1, 0.95);
  hips.position.set(0, -0.04, 0.02);
  hips.rotation.x = 0.3;
  hips.castShadow = true;
  body.add(hips);

  // --- torso: jacket, angled down-slope, twisted into the carve ------------
  const torso = new THREE.Group();
  torso.position.set(0, 0.06, 0.02);
  torso.rotation.order = 'YXZ';
  torso.rotation.y = 0.5; // shoulders rotate toward the fall line
  torso.rotation.x = 0.38; // lean down the slope
  body.add(torso);

  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.3, 5, 12), jacketMat);
  chest.scale.set(1.35, 1, 0.9);
  chest.position.y = 0.24;
  chest.castShadow = true;
  torso.add(chest);

  // hood bunched at the collar
  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), jacketDarkMat);
  hood.scale.set(1.1, 0.7, 0.65);
  hood.position.set(0, 0.4, 0.13);
  hood.castShadow = true;
  torso.add(hood);

  // --- backpack (slim: the sunlit orange chest must read from behind) ------
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.15), packMat);
  pack.position.set(0, 0.22, 0.18);
  pack.castShadow = true;
  torso.add(pack);
  const packLid = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.1, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x32363c, roughness: 0.7 }),
  );
  packLid.position.set(0, 0.34, 0.2);
  torso.add(packLid);
  for (const x of [-0.09, 0.09]) {
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.34, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.8 }),
    );
    strap.position.set(x, 0.26, 0.03);
    strap.rotation.x = -0.25;
    torso.add(strap);
  }

  // --- arms: balancing, one out wide, one trailing ---------------------------
  buildArm(torso, jacketMat, jacketDarkMat, gloveMat, -0.235, 0.36, -1.15, -0.5);
  buildArm(torso, jacketMat, jacketDarkMat, gloveMat, 0.235, 0.36, 0.95, -0.2);

  // --- head: helmet, goggles, neck -----------------------------------------
  const head = new THREE.Group();
  head.position.set(0, 0.47, 0.05);
  head.rotation.x = 0.15;
  torso.add(head);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), skinMat);
  head.add(neck);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skinMat);
  face.position.y = 0.14;
  face.scale.set(0.92, 1, 0.95);
  face.castShadow = true;
  head.add(face);
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.128, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
    new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.4 }),
  );
  helmet.position.y = 0.15;
  helmet.rotation.x = -0.12;
  helmet.castShadow = true;
  head.add(helmet);
  // goggles: mirrored lens at the front + strap around
  const goggles = new THREE.Mesh(
    new THREE.BoxGeometry(0.19, 0.06, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x10151c, roughness: 0.2, metalness: 0.4 }),
  );
  goggles.position.set(0, 0.16, -0.09);
  head.add(goggles);
  const strap = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.045, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.8 }),
  );
  strap.position.set(0, 0.16, 0.005);
  head.add(strap);

  return body;
}

/** One bent leg: hip → knee → ankle, feet across the board. */
function buildLeg(
  parent: THREE.Group,
  material: THREE.MeshStandardMaterial,
  hipX: number,
  ankleZ: number,
  kneeZOffset: number,
): void {
  const hip = new THREE.Vector3(hipX, -0.08, 0.02);
  const knee = new THREE.Vector3(hipX * 1.5, -0.36, kneeZOffset);
  const ankle = new THREE.Vector3(hipX * 0.6, -0.56, ankleZ);
  const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.2, 4, 8), material);
  thigh.position.copy(hip).add(knee).multiplyScalar(0.5);
  thigh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    knee.clone().sub(hip).normalize().negate(),
  );
  thigh.castShadow = true;
  parent.add(thigh);
  const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.18, 4, 8), material);
  shin.position.copy(knee).add(ankle).multiplyScalar(0.5);
  shin.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    ankle.clone().sub(knee).normalize().negate(),
  );
  shin.castShadow = true;
  parent.add(shin);
}

/** One arm: shoulder pivot, upper + forearm with elbow bend, glove. */
function buildArm(
  parent: THREE.Group,
  jacket: THREE.MeshStandardMaterial,
  cuff: THREE.MeshStandardMaterial,
  glove: THREE.MeshStandardMaterial,
  x: number,
  y: number,
  shoulderZRot: number,
  elbowBend: number,
): void {
  const shoulder = new THREE.Group();
  shoulder.position.set(x, y, 0.02);
  shoulder.rotation.z = shoulderZRot;
  parent.add(shoulder);
  const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.18, 4, 8), jacket);
  upper.position.y = -0.15;
  upper.castShadow = true;
  shoulder.add(upper);
  const elbow = new THREE.Group();
  elbow.position.y = -0.3;
  elbow.rotation.x = elbowBend;
  shoulder.add(elbow);
  const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.16, 4, 8), cuff);
  forearm.position.y = -0.13;
  forearm.castShadow = true;
  elbow.add(forearm);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), glove);
  hand.position.y = -0.27;
  hand.castShadow = true;
  elbow.add(hand);
}
