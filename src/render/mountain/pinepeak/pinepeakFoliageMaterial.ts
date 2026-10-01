import * as THREE from 'three';
import type { FoliageTouch } from './pinepeakFoliageContact';

/** Shared instanced branch flex; bases stay anchored to the snow. */
export function foliageMaterialContact(material: THREE.MeshStandardMaterial) {
  const clock = { value: 0 };
  const contacts = { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0)) };
  let contactSlot = 0;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFoliageTime = clock;
    shader.uniforms.uFoliageContact = contacts;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFoliageTime;
        uniform vec4 uFoliageContact[8];`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        float branch = smoothstep(0.5, 3.0, position.y);
        vec2 origin = instanceMatrix[3].xz;
        for (int i = 0; i < 8; i++) {
          vec4 contact = uFoliageContact[i];
          float age = uFoliageTime - contact.z;
          float sameTree = 1.0 - step(0.1, distance(origin, contact.xy));
          float response = sin(age * 17.0) * exp(-age * 3.7) * step(0.0, age) * sameTree * contact.w;
          transformed.x += response * branch * 0.55;
          transformed.z += response * branch * 0.32;
        }
        #endif`,
      );
  };
  material.customProgramCacheKey = () => 'pinepeak-foliage-contact-v1';

  return {
    touch(events: readonly FoliageTouch[]) {
      for (const event of events) {
        contacts.value[contactSlot]!.set(event.x, event.z, event.time, event.strength);
        contactSlot = (contactSlot + 1) % contacts.value.length;
      }
    },
    update(time: number) {
      clock.value = time;
    },
  };
}
