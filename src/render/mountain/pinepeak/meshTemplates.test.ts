import * as THREE from 'three';
import { expect, it } from 'vitest';
import { collectTemplateParts } from './meshTemplates';

it('extracts nested parts in template-local coordinates without altering the source geometry', () => {
  const scene = new THREE.Group();
  const template = new THREE.Group();
  template.name = 'TEST';
  template.position.set(20, 30, 40);
  const nested = new THREE.Group();
  nested.position.x = 2;
  const source = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial();
  const mesh = new THREE.Mesh(source, material);
  mesh.position.y = 3;
  nested.add(mesh);
  template.add(nested);
  scene.add(template);
  const [part] = collectTemplateParts(scene, 'TEST');
  part!.geometry.computeBoundingBox();
  expect(part!.geometry.boundingBox!.getCenter(new THREE.Vector3()).toArray()).toEqual([2, 3, 0]);
  expect(part!.geometry).not.toBe(source);
  expect(part!.material).toBe(material);
  source.computeBoundingBox();
  expect(source.boundingBox!.getCenter(new THREE.Vector3()).toArray()).toEqual([0, 0, 0]);
  part!.geometry.dispose();
  source.dispose();
  material.dispose();
});

it('rejects unsupported material arrays at the GLB extraction boundary', () => {
  const source = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial();
  const root = new THREE.Mesh(source, [material]);
  root.name = 'TEST';
  expect(() => collectTemplateParts(root, 'TEST')).toThrow('single-material parts');
  source.dispose();
  material.dispose();
});
