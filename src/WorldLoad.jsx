import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createEnvironmentCollision } from './EnvironmentCollision';
import { scatterEnvironmentGrass } from './EnvironmentGrass';
import { createEnvironmentIntro } from './EnvironmentIntro';
import EnvironmentWorld from './EnvironmentWorld';


// environment, movement, and rendering performance settings
const WALKING_SETTINGS = { speed: 4 };
const ENVIRONMENT_SETTINGS = {
  modelPath: 'models/ThesisEnviornmentFINAL-web-v3.glb',
  cameraName: 'HomeCamera',
  spawnName: 'PlayerSpawn',
  startOffset: [0, 0, 0],
  modelScale: 1,
  fieldOfView: 70,
  lookUpDegrees: 20,
  textureSize: 512,
  maxPixelRatio: 1.5,
  revealRadius: 180,
  matteUnassignedMeshes: true,
  paintedLighting: true,
  grassScatter: {
    density: 65,
    groundTexturePath: 'models/Grass_Texture.png',
    visibleDistance: 60,
  },
};



// start the environment with the configured assets and controls
export default function WorldLoad() {
  return (
    <main>
      <EnvironmentWorld settings={ENVIRONMENT_SETTINGS} walkingSettings={WALKING_SETTINGS} loadEnvironment={loadEnvironment} />
    </main>
  );
}



// read an object's materials, including meshes with multiple materials
function materialsOf(object) {
  if (!object.material) return [];
  return Array.isArray(object.material) ? object.material.filter(Boolean) : [object.material];
}



// adjust the lighting shader for a painterly, banded appearance
function applyPaintedLighting(root) {
  const materials = new Set();
  root.traverse(object => {
    if (!object.isMesh) return;
    for (const material of materialsOf(object)) {
      if (material.isMeshStandardMaterial) materials.add(material);
    }
  });

  const lighting = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
    'vec3 irradiance = dotNL * directLight.color;',
    `float lightBand = 0.40 * smoothstep(0.12, 0.19, dotNL)
        + 0.60 * smoothstep(0.49, 0.57, dotNL);
      vec3 irradiance = lightBand * directLight.color;`,
  );
  for (const material of materials) {
    const previousCompile = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    material.onBeforeCompile = function (shader, renderer) {
      // keep existing material hooks, including the vertex animation on grass
      previousCompile.call(this, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', lighting);
    };
    material.customProgramCacheKey = () => `${previousKey}|painted-lighting`;
    material.needsUpdate = true;
  }
}



// give meshes without an assigned Blender material a simple matte surface
function showUnassignedSurfaces({ scene, parser }) {
  scene.traverse(object => {
    if (!object.isMesh) return;
    const reference = parser.associations.get(object);
    const primitive = parser.json.meshes[reference?.meshes]?.primitives[reference?.primitives];
    if (!primitive || primitive.material !== undefined) return;
    // blender's solid viewport shows these surfaces from either side
    object.material.side = THREE.DoubleSide;
    object.material.metalness = 0;
    object.material.needsUpdate = true;
  });
}



// prepare world bounds and hide distant meshes to reduce rendering workload
function prepareEnvironmentMeshes(root, radius, rig, outlines) {
  const fragments = [];
  const nearest = new THREE.Vector3();
  const radiusSquared = radius * radius;
  let previousPosition;

  root.traverse(object => {
    if (!object.isMesh || (rig && object.isSkinnedMesh)) return;
    const geometryOwner = object.isSkinnedMesh || object.isInstancedMesh ? object : object.geometry;
    if (!geometryOwner.boundingBox) geometryOwner.computeBoundingBox();
    const bounds = geometryOwner.boundingBox.clone().applyMatrix4(object.matrixWorld);
    fragments.push({ object, bounds, layers: object.layers.mask, outline: outlines.get(object) });
  });

  function updateReveal(position) {
    if (previousPosition?.equals(position)) return;
    previousPosition ??= new THREE.Vector3();
    previousPosition.copy(position);
    for (const { object, bounds, layers, outline } of fragments) {
      // layers hide a mesh without suppressing any independently visible children
      bounds.clampPoint(position, nearest);
      object.layers.mask = nearest.distanceToSquared(position) < radiusSquared ? layers : 0;
      if (outline) outline.layers.mask = object.layers.mask;
    }
  }

  return updateReveal;
}



// shrink ordinary image textures to save GPU memory; shared images are resized once
// compressed textures and raw data textures are skipped
function lowerTextureResolution(root, maxSize) {
  const limit = Math.floor(maxSize);
  if (!Number.isFinite(limit) || limit < 1) return;
  const sources = new Set();

  root.traverse(object => {
    for (const material of materialsOf(object)) {
      for (const texture of Object.values(material)) {
        if (!texture?.isTexture || texture.isCompressedTexture || texture.isDataTexture) continue;
        const source = texture.source;
        const image = source?.data;
        if (!image || image.data) continue;
        if (!sources.has(source)) {
          sources.add(source);
          const { width, height } = image;
          const longestSide = Math.max(width, height);
          if (!(width > 0 && height > 0) || longestSide <= limit) continue;

          const scale = limit / longestSide;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const context = canvas.getContext('2d');
          if (!context) continue;
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          source.data = canvas;
          source.needsUpdate = true;
          image.close?.();
        }
        texture.needsUpdate = true;
      }
    }
  });
}



// free geometry, materials and textures when a world closes. Removing objects alone
// does not release the graphics memory used by Three.js
function disposeModel(root, grassGroundMap) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const images = new Set();
  if (grassGroundMap) textures.add(grassGroundMap);

  root.traverse(object => {
    if (object.isInstancedMesh) object.dispose();
    if (object.geometry) geometries.add(object.geometry);
    for (const material of materialsOf(object)) materials.add(material);
  });

  geometries.forEach(geometry => geometry.dispose());
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value?.isTexture) textures.add(value);
    }
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    const image = texture.source?.data;
    if (image?.close) images.add(image);
  }
  images.forEach(image => image.close());
}



// load a scene and choose its starting camera. dispose() also handles late downloads
function loadEnvironment({ scene, camera, renderer, settings, onReady, onProgress, onError }) {
  const { modelPath, cameraName, textureSize, startOffset, revealRadius, fieldOfView,
    modelScale, spawnName, matteUnassignedMeshes, grassScatter, paintedLighting } = settings;
  let disposed = false;
  let root = null;
  let grassGroundMap;
  let intro;


  // load the Blender export from public/; BASE_URL supports hosting in a subfolder
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(import.meta.env.BASE_URL + modelPath, async gltf => {
    if (disposed) { disposeModel(gltf.scene); return; }

    // load the painted ground texture used by the grass system
    if (grassScatter?.groundTexturePath) {
      try {
        grassGroundMap = await new THREE.TextureLoader().loadAsync(import.meta.env.BASE_URL + grassScatter.groundTexturePath);
      } catch (error) {
        disposeModel(gltf.scene);
        if (!disposed) onError(error);
        return;
      }
      if (disposed) {
        disposeModel(gltf.scene, grassGroundMap);
        return;
      }
      grassGroundMap.flipY = false;
      grassGroundMap.colorSpace = THREE.SRGBColorSpace;
      grassGroundMap.wrapS = grassGroundMap.wrapT = THREE.RepeatWrapping;
    }


    // add the Blender scene and prepare its animated opening and collision indexes
    root = gltf.scene;
    root.scale.multiplyScalar(modelScale);
    if (matteUnassignedMeshes) showUnassignedSurfaces(gltf);
    scene.add(root);
    root.updateMatrixWorld(true);
    const startCamera = root.getObjectByName(cameraName) || gltf.cameras[0];
    intro = createEnvironmentIntro({ root, animations: gltf.animations, sourceCamera: startCamera, camera });
    const collision = createEnvironmentCollision(root, [root.getObjectByName('Yalelogo'), intro?.rig]);
    // finish building collision indexes before enabling walking or the follow camera
    collision?.prepare();


    // reuse precomputed outlines on dense meshes and generate outlines on other surfaces
    const outlines = new Map();
    const outlineMaterial = new THREE.LineBasicMaterial({ color: 0x1d1920, depthWrite: false });
    // pull the lines slightly forward in depth to avoid flickering against their own faces
    outlineMaterial.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\ngl_Position.z -= 0.0000005 * gl_Position.w;',
      );
    };
    const characterObjects = new Set();
    intro?.rig.traverse(object => characterObjects.add(object));
    root.traverse(object => {
      if (!object.isMesh || object.isSkinnedMesh || characterObjects.has(object)) return;
      let outline = object.children.find(child => child.isLineSegments && child.userData.environmentOutline);
      if (!outline) {
        // simplified surfaces can expose triangle boundaries that read as stray outlines
        if (object.userData.skipEnvironmentOutline) return;
        if (/^Grass_Card_Textures(?:\.?\d+)?$/i.test(object.name)) return;
        const isGrassGround = /^Grass_Plane(?:\.?\d+)?$/i.test(object.name);
        // on grass ground, trace open borders without drawing the terrain's interior creases
        const edges = new THREE.EdgesGeometry(object.geometry, isGrassGround ? 180 : 40);
        if (!edges.getAttribute('position').count) {
          edges.dispose();
          return;
        }
        outline = new THREE.LineSegments(edges, outlineMaterial);
      }
      outline.name = 'EnvironmentOutline';
      outline.material = outlineMaterial;
      outline.renderOrder = 1;
      outlines.set(object, outline);
    });
    for (const [object, outline] of outlines) {
      if (outline.parent !== object) object.add(outline);
    }
    if (!outlines.size) outlineMaterial.dispose();


    // prepare the grass, cap texture resolution, and apply the stylized lighting
    const updateGrassWind = grassScatter && scatterEnvironmentGrass(root, { ...grassScatter, grassGroundMap });
    lowerTextureResolution(root, Math.min(textureSize, renderer.capabilities.maxTextureSize));
    if (paintedLighting) applyPaintedLighting(root);
    const spawnPosition = root.getObjectByName(spawnName)?.getWorldPosition(new THREE.Vector3());



    // prefer the named Blender camera, then the first exported camera
    if (startCamera?.isPerspectiveCamera) {
      startCamera.getWorldPosition(camera.position);
      startCamera.getWorldQuaternion(camera.quaternion);
      camera.near = startCamera.near * modelScale;
      camera.far = Math.max(startCamera.far * modelScale, revealRadius);
    } else {
      // without a camera, estimate a viewpoint using the model bounds
      const bounds = new THREE.Box3().setFromObject(root);
      if (!bounds.isEmpty()) {
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3()).length();

        const distance = Math.min(size, revealRadius * 0.4);
        camera.position.copy(center).add(new THREE.Vector3(0, distance * 0.15, distance));
        camera.lookAt(center);
        camera.far = Math.max(1000, size * 10);
      }
    }



    // finalize the camera and make the prepared environment available to EnvironmentWorld
    camera.position.add(new THREE.Vector3(...startOffset).applyQuaternion(camera.quaternion));
    camera.fov = intro ? startCamera.fov : fieldOfView;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const updateReveal = prepareEnvironmentMeshes(root, revealRadius, intro?.rig, outlines);
    updateReveal(camera.position);
    onReady({ updateReveal, updateGrassWind,
      collision, spawnPosition, intro, fieldOfView });
  }, event => { if (!disposed) onProgress(event); }, error => { if (!disposed) onError(error); });


  // clean up the environment when leaving the world
  return {
    dispose() {
      disposed = true;
      if (root) {
        intro?.dispose();
        scene.remove(root);
        disposeModel(root, grassGroundMap);
        root = null;
      }
    },
  };
}
