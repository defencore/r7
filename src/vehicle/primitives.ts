import * as THREE from 'three'

export const paint = (color: string, metalness = 0, roughness = 0.56) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness })

export function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  const part = new THREE.Mesh(geometry, material)
  part.position.set(x, y, z)
  parent.add(part)
  return part
}

export function cylinder(
  parent: THREE.Object3D,
  material: THREE.Material,
  top: number,
  bottom: number,
  height: number,
  y: number,
  segments = 32,
) {
  return addMesh(parent, new THREE.CylinderGeometry(top, bottom, height, segments), material, 0, y)
}

export function box(
  parent: THREE.Object3D,
  material: THREE.Material,
  width: number,
  height: number,
  depth: number,
  x = 0,
  y = 0,
  z = 0,
) {
  return addMesh(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z)
}

export function disposeObject(root: THREE.Object3D) {
  const meshes = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const maps = new Set<THREE.Texture>()
  root.traverse((part) => {
    if (part instanceof THREE.Mesh || part instanceof THREE.Line) {
      meshes.add(part.geometry)
      const items = Array.isArray(part.material) ? part.material : [part.material]
      for (const material of items) {
        materials.add(material)
        if (material.map) maps.add(material.map)
      }
    }
  })
  meshes.forEach((geometry) => geometry.dispose())
  materials.forEach((material) => material.dispose())
  maps.forEach((map) => map.dispose())
}
