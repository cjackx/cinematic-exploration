import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';


// Character radius, ground contact tolerance, and maximum walkable slope.
export const PLAYER_RADIUS = 0.45;
const SKIN = 0.002;
const MAX_GROUND_ANGLE = Math.cos(THREE.MathUtils.degToRad(50));
const GROUND_NAME = /^(?:Grass_Plane|Plane|floor)(?:[._]?\d+)?$/i;



// Initialize terrain grounding and camera obstruction detection.
export function createEnvironmentCollision(root, excludedObjects = []) {
  const groundMeshes = [];
  const cameraMeshes = [];
  const trees = new WeakMap();



  // Collect the Blender meshes used for collision queries.
  // Only ground meshes affect character movement. Scene meshes also obstruct the camera.
  function collect(object) {
    if (excludedObjects.includes(object) || /^(?:NO_COLLISION(?:_|$)|Sky(?:[ ._]|$))/i.test(object.name)) return;
    const isGround = GROUND_NAME.test(object.name);
    if (/^Grass(?:[ ._0-9]|$)/i.test(object.name) && !isGround) return;
    const { geometry, matrixWorld } = object;

    if (object.isMesh && !object.isSkinnedMesh && !object.isInstancedMesh &&
        geometry.hasAttribute('position') && matrixWorld.determinant()) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const mesh = {
        geometry, matrixWorld,
        bounds: geometry.boundingBox.clone().applyMatrix4(matrixWorld),
        inverse: matrixWorld.clone().invert(),
      };
      cameraMeshes.push(mesh);
      if (isGround) {
        mesh.normalMatrix = new THREE.Matrix3().getNormalMatrix(matrixWorld);
        groundMeshes.push(mesh);
      }
    }
    for (const child of object.children) collect(child);
  }

  collect(root);
  if (!groundMeshes.length) return null;



  // BVH ACCELERATION — build and reuse a spatial hierarchy of mesh triangles.
  function getTree(geometry) {
    if (!trees.has(geometry)) trees.set(geometry, new MeshBVH(geometry, { indirect: true }));
    return trees.get(geometry);
  }

  const localRay = new THREE.Ray();
  const rayPoint = new THREE.Vector3();
  const localEnd = new THREE.Vector3();



  // Check the mesh bounds and transform the ray into its local coordinates.
  function prepareRay(ray, { bounds, inverse }, distance) {
    if (!bounds.containsPoint(ray.origin) &&
        (!ray.intersectBox(bounds, rayPoint) || rayPoint.distanceTo(ray.origin) > distance)) return null;
    localRay.copy(ray).applyMatrix4(inverse);
    ray.at(distance, localEnd).applyMatrix4(inverse);
    return localEnd.distanceTo(localRay.origin);
  }



  // Find the walkable ground below a point using a downward ray.
  const groundRay = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const normal = new THREE.Vector3();
  const next = new THREE.Vector3();
  const feet = new THREE.Vector3();

  function groundAt(position, above, below) {
    groundRay.origin.copy(position);
    groundRay.origin.y += above;
    let nearest = above + below;
    let height = null;

    // Find the nearest walkable surface and use its slope to calculate the standing height.
    for (const mesh of groundMeshes) {
      const { geometry, matrixWorld, normalMatrix } = mesh;
      const localDistance = prepareRay(groundRay, mesh, nearest);
      if (localDistance === null) continue;
      for (const hit of getTree(geometry).raycast(localRay, THREE.DoubleSide, 0, localDistance)) {
        normal.copy(hit.face.normal).applyNormalMatrix(normalMatrix);
        if (normal.y < MAX_GROUND_ANGLE) continue;
        const y = hit.point.applyMatrix4(matrixWorld).y;
        const distance = groundRay.origin.y - y;
        if (distance > nearest) continue;
        nearest = distance;
        height = y + (PLAYER_RADIUS + SKIN) / normal.y;
      }
    }
    return height;
  }



  // Camera obstruction remains a separate raycast against the scene.
  const cameraRay = new THREE.Ray();



  // Expose ground placement, character movement, and camera raycasting to EnvironmentWorld.
  return {
    // Prepare BVH indexes during initialization for faster runtime queries.
    prepare() {
      for (const { geometry } of cameraMeshes) getTree(geometry);
    },


    // Cast a ray toward the desired camera position and stop just before the nearest obstacle.
    constrainCamera(target, position) {
      cameraRay.direction.subVectors(position, target);
      const distance = cameraRay.direction.length();
      if (!distance) return;
      cameraRay.direction.divideScalar(distance);
      cameraRay.origin.copy(target);
      let nearest = distance;

      for (const mesh of cameraMeshes) {
        const { geometry, matrixWorld } = mesh;
        const localDistance = prepareRay(cameraRay, mesh, nearest);
        if (localDistance === null) continue;
        const hit = getTree(geometry).raycastFirst(localRay, THREE.DoubleSide, 0.005, localDistance);
        if (hit) nearest = Math.min(nearest, hit.point.applyMatrix4(matrixWorld).distanceTo(target));
      }
      if (nearest < distance) cameraRay.at(Math.max(0.02, nearest - 0.2), position);
    },



    // Place the character on the ground, including an optional nearby spawn search.
    place(position, searchNearby = false) {
      next.copy(position);
      let ground = groundAt(next, searchNearby ? 3 : 0.5, 10);
      for (let distance = 1; ground === null && searchNearby && distance <= 12; distance++) {
        for (let angle = 0; angle < Math.PI * 2 && ground === null; angle += Math.PI / 4) {
          next.set(position.x + distance * Math.cos(angle), position.y, position.z + distance * Math.sin(angle));
          ground = groundAt(next, 3, 10);
        }
      }
      if (ground === null) return false;
      next.y = ground;
      position.copy(next);
      return true;
    },



    // Follow the ground beneath the character during walking.
    move(position, displacement) {
      position.add(displacement);
      feet.copy(position);
      feet.y -= PLAYER_RADIUS + SKIN;
      const ground = groundAt(feet, 0.24, 0.35);
      if (ground !== null) position.y = ground;
      return ground !== null;
    },



    // Check for a landing when the character is falling.
    moveAirborne(position, displacement) {
      const previousY = position.y;
      position.add(displacement);
      if (displacement.y <= 0) {
        feet.copy(position);
        feet.y = previousY - PLAYER_RADIUS - SKIN;
        const ground = groundAt(feet, 0.16, -displacement.y + 0.16);
        if (ground !== null && position.y <= ground + SKIN) {
          position.y = ground;
          return true;
        }
      }
      return false;
    },
  };
}
