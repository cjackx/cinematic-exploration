import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';


// helps build stylized grass look and movement (procedurally for experimentation)
const PATCH_SIZE = 16;


// PROCEDURAL SHADER — custom wind and color logic using Three.js onBeforeCompile
function configureGrassShader(material, time, groundMap) {
  material.onBeforeCompile = shader => {
    shader.uniforms.grassTime = time;


    // Procedural wind: combine gusts and flutter, bending higher vertices more than the base
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float grassTime;')
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 windDirection = normalize(vec2(1.0, 0.45));
          vec2 plant = instanceMatrix[3].xz;
          float alongWind = dot(plant, windDirection);
          float gust = smoothstep(0.1, 0.85, sin(grassTime * 1.15 - alongWind * 0.42));
          float flutter = sin(grassTime * 3.2 - alongWind * 0.95 + plant.y * 0.6);
          float height = max(position.y, 0.0);
          float bend = min(height * height * 0.72, 0.38);
          vec2 localWind = vec2(
            dot(normalize(instanceMatrix[0].xz), windDirection),
            dot(normalize(instanceMatrix[2].xz), windDirection)
          );
          transformed.xz += localWind * bend * (0.12 + 0.78 * gust + 0.28 * flutter);
        #endif
      `);


    // use the blender-painted ground UV and grass card alpha mask
    shader.uniforms.grassGroundMap = { value: groundMap };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 grassGroundUv;
        varying vec2 vGrassGroundUv;
      `)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vGrassGroundUv = grassGroundUv;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D grassGroundMap;
        varying vec2 vGrassGroundUv;
      `)
      .replace('#include <map_fragment>', `
        diffuseColor.rgb *= texture2D(grassGroundMap, vGrassGroundUv).rgb;
        diffuseColor.a *= texture2D(map, vMapUv).a;
      `);
  };
}




// SURFACE SCATTER - adapt the Blender grass placement to Three.js
function sampleGrass(surface, matrix, density, random) {
  const geometry = surface.geometry.clone().applyMatrix4(matrix);
  const { index, attributes: { position, uv } } = geometry;
  const triangle = new THREE.Triangle();
  let area = 0;


  // scale the number of cards by the terrain's surface area
  for (let i = 0; i + 2 < (index?.count ?? position.count); i += 3) {
    triangle.setFromAttributeAndIndices(position,
      index ? index.getX(i) : i,
      index ? index.getX(i + 1) : i + 1,
      index ? index.getX(i + 2) : i + 2);
    area += triangle.getArea();
  }

  if (!area) {
    geometry.dispose();
    return [];
  }



  // THREE.JS LIBRARY — MeshSurfaceSampler provides random surface positions and UVs
  const sampler = new MeshSurfaceSampler(new THREE.Mesh(geometry, surface.material))
    .setRandomGenerator(random).build();
  const points = [];
  const count = Math.round(area * density);
  for (let i = 0; i < count; i++) {
    const point = new THREE.Vector3();
    const groundUv = uv && new THREE.Vector2();
    sampler.sample(point, undefined, undefined, groundUv);
    points.push({ position: point, uv: groundUv });
  }
  geometry.dispose();
  return points;
}



// BLENDER ASSET INTEGRATION — rebuild the grass effect using the authored terrain and textures
export function scatterEnvironmentGrass(root, { density, visibleDistance = Infinity, grassGroundMap }) {


  // retrieve the authored terrain patches and grass card meshes by name
  const surfaces = [];
  const cards = [];
  root.traverse(object => {
    if (!object.isMesh) return;
    if (/^Grass_Plane(?:\.?\d+)?$/i.test(object.name)) surfaces.push(object);
    if (/^Grass_Card_Textures\.?\d+$/i.test(object.name) && object.material.map) cards.push(object);
  });
  if (!surfaces.length || !cards.length) return;




  // connect the exported grass artwork and painted ground texture
  const time = { value: 0 };
  const materials = new Map();
  const groundMaterial = surfaces.map(surface => surface.material)
    .find(material => /^(?:Grass Ground|Grass_Material)$/.test(material.name) && material.map);
  const groundMap = grassGroundMap ?? groundMaterial?.map;
  if (!groundMap) return;

  if (grassGroundMap) {
    
    const paintedGround = groundMaterial ?? new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    paintedGround.map = grassGroundMap;
    paintedGround.transparent = false;
    paintedGround.alphaTest = 0;
    paintedGround.depthWrite = true;
    paintedGround.needsUpdate = true;

    for (const surface of surfaces) {
      if (surface.geometry.hasAttribute('uv')) surface.material = paintedGround;
    }

  }


  // THREE.JS MATERIALS — prepare shared card materials and alpha cutouts
  for (const card of cards) {
    card.visible = false;
    if (materials.has(card.material)) continue;
    const material = new THREE.MeshBasicMaterial({
      map: card.material.map,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
    });
    configureGrassShader(material, time, groundMap);
    materials.set(card.material, material);
  }


  // scatter over the Blender terrain and group placements into patches
  const inverseRoot = root.matrixWorld.clone().invert();
  const surfaceToRoot = new THREE.Matrix4();
  const transform = new THREE.Object3D();
  const patches = [];
  const tiles = new Map();
  const random = THREE.MathUtils.seededRandom;
  random(247);

  for (const surface of surfaces) {
    surfaceToRoot.multiplyMatrices(inverseRoot, surface.matrixWorld);
    const points = sampleGrass(surface, surfaceToRoot, density, random);

    for (const point of points) {
      const { x, z } = point.position;
      const key = `${Math.floor(x / PATCH_SIZE)},${Math.floor(z / PATCH_SIZE)}`;
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(point);
    }

  }


  // THREE.JS LIBRARY — InstancedMesh reuses card geometry across many placements
  for (const points of tiles.values()) {
    const bounds = new THREE.Box3();
    for (const { position } of points) bounds.expandByPoint(position);
    bounds.applyMatrix4(root.matrixWorld);
    const batches = [];
    patches.push({ bounds, batches });
    for (let variant = 0; variant < cards.length; variant++) {
      const card = cards[variant];
      const count = Math.ceil((points.length - variant) / cards.length);
      if (!count) continue;
      const geometry = card.geometry.clone();
      const groundUvs = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
      geometry.setAttribute('grassGroundUv', groundUvs);
      const instances = new THREE.InstancedMesh(geometry, materials.get(card.material), count);
      instances.name = 'NO_COLLISION_ScatteredGrass';



      // map terrain UVs to cards and vary their rotation and scale
      for (let i = 0; i < count; i++) {
        const point = points[i * cards.length + variant];

        transform.position.copy(point.position);

        groundUvs.setXY(i, point.uv?.x ?? 0, point.uv?.y ?? 0);
        transform.rotation.y = random() * Math.PI * 2;
        transform.scale.setScalar(0.65 + random() * 0.45);
        transform.updateMatrix();
        instances.setMatrixAt(i, transform.matrix);
      }

      instances.instanceMatrix.needsUpdate = true;
      instances.computeBoundingSphere();
      instances.boundingSphere.radius += 0.5;
      root.add(instances);
      batches.push(instances);
    }
  }


  root.updateMatrixWorld(true);


  // advance the wind shader and hide distant grass patches for rendering optimization
  return (seconds, cameraPosition) => {
    time.value = seconds;

    if (!cameraPosition) return;

    for (const { bounds, batches } of patches) {
      const visible = bounds.distanceToPoint(cameraPosition) < visibleDistance;
      for (const instances of batches) instances.visible = visible;
    }
  };
}
