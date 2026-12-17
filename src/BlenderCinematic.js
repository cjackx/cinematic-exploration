import * as THREE from 'three';
import { PLAYER_RADIUS } from './EnvironmentCollision';



// help retrieve the camera, character, and animations we have within Blender
export function createBlenderCinematic({root, animations, sourceCamera, sourceCameraName, camera, rigName, meshName, characterClipName, cameraClipName,}) {
  const rig = root.getObjectByName(rigName);
  const mesh = rig?.getObjectByName(meshName);
  const shotCamera = root.getObjectByName(sourceCameraName) ?? sourceCamera;
  const characterClip = THREE.AnimationClip.findByName(animations, characterClipName);
  const cameraClip = THREE.AnimationClip.findByName(animations, cameraClipName);
  if (!mesh?.isSkinnedMesh || !shotCamera?.isPerspectiveCamera || !characterClip || !cameraClip) return;


  // prepare for playback
  const mixer = new THREE.AnimationMixer(root);
  const characterAction = mixer.clipAction(characterClip).play();
  const cameraAction = mixer.clipAction(cameraClip).play();
  mesh.frustumCulled = false;


  return {
    rig, mesh, sample(seconds, characterTime = seconds) {
      cameraAction.time = seconds;
      characterAction.time = characterTime;
      mixer.update(0);
      shotCamera.getWorldPosition(camera.position);
      shotCamera.getWorldQuaternion(camera.quaternion);
    },

    sampleCharacter(seconds) {
      characterAction.time = seconds;
      mixer.update(0);
    },

    stopCharacter() {
      characterAction.stop();
    },


    // transfer charactwers position and orientation to the gameplay marker
    mount(marker) {
      rig.updateWorldMatrix(true, false);
      rig.updateMatrixWorld(true);
      mesh.computeBoundingBox();
      const bounds = mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      const position = rig.getWorldPosition(new THREE.Vector3());
      position.y = bounds.min.y + PLAYER_RADIUS;
      marker.position.copy(position);
      const forward = getRigForward(rig);
      marker.rotation.y = Math.atan2(-forward.x, -forward.z);
      marker.attach(rig);
      return position;
    },

    // stop animations
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      root.add(rig);
      mesh.skeleton.dispose();
    },
  };
}


export function getRigForward(rig) {
  const foot = rig.getObjectByName('footL');
  const toes = rig.getObjectByName('tooseL');
  if (!foot || !toes) return new THREE.Vector3(0, 0, -1);
  const forward = toes.getWorldPosition(new THREE.Vector3()).sub(foot.getWorldPosition(new THREE.Vector3()));
  forward.y = 0;
  return forward.normalize();
}
