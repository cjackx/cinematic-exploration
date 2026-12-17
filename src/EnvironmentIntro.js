import * as THREE from 'three';
import { CINEMATIC_PRESETS } from './CinematicPlayer';
import { createBlenderCinematic, getRigForward } from './BlenderCinematic';

export function createEnvironmentIntro({ root, animations, sourceCamera, camera }) {
  const { blender, fps, endFrame, landingFrame, landingRotationFrame, ...presentation } = CINEMATIC_PRESETS.opening;
  const duration = endFrame / fps;
  // Ground the character while the camera is still approaching the landing.
  const landingTime = landingFrame / fps;
  const shot = createBlenderCinematic({
    root, animations, camera, sourceCamera,
    ...blender,
  });
  if (!shot) return;

  const { rig, mesh } = shot;
  const rootBones = mesh.skeleton.bones.filter(bone => !bone.parent?.isBone).map(bone => ({
    bone,
    inverseBindParent: bone.parent.matrixWorld.clone().invert(),
  }));
  const localBone = new THREE.Matrix4();
  let resting = false;

  function sample(seconds) {
    shot.sample(Math.min(seconds, duration), Math.min(seconds, landingTime));
    if (!resting && seconds >= landingTime) {
      const position = rig.position.clone();
      const scale = rig.scale.clone();
      shot.sampleCharacter(landingRotationFrame / fps);
      const rotation = rig.quaternion.clone();
      shot.stopCharacter();
      rig.position.copy(position);
      rig.quaternion.copy(rotation);
      rig.scale.copy(scale);
      rig.updateWorldMatrix(true, true);
      mesh.pose();
      // Three.js leaves root bones in bind-world coordinates after pose().
      for (const { bone, inverseBindParent } of rootBones) {
        localBone.compose(bone.position, bone.quaternion, bone.scale).premultiply(inverseBindParent);
        localBone.decompose(bone.position, bone.quaternion, bone.scale);
      }
      relaxArms(rig);
      resting = true;
    }
    return resting;
  }

  return {
    rig,
    cinematic: {
      ...presentation,
      id: 'opening',
      duration,
      fps,
      barExitCue: landingTime,
      sample,
    },
    mount: shot.mount,
    dispose: shot.dispose,
  };
}

function relaxArms(rig) {
  const forward = getRigForward(rig);
  const upperPosition = new THREE.Vector3();
  const lowerPosition = new THREE.Vector3();
  const parentInverse = new THREE.Quaternion();
  const rotation = new THREE.Quaternion();

  function aimBone(bone, child, direction) {
    bone.getWorldPosition(upperPosition);
    child.getWorldPosition(lowerPosition);
    bone.parent.getWorldQuaternion(parentInverse).invert();
    lowerPosition.sub(upperPosition).normalize().applyQuaternion(parentInverse);
    direction.normalize().applyQuaternion(parentInverse);
    bone.quaternion.premultiply(rotation.setFromUnitVectors(lowerPosition, direction));
  }

  for (const side of ['L', 'R']) {
    const upper = rig.getObjectByName(`upperarm${side}`);
    const lower = rig.getObjectByName(`lowerarm${side}`);
    const hand = rig.getObjectByName(`hand${side}`);
    if (!upper || !lower || !hand) continue;
    const outward = lower.getWorldPosition(lowerPosition).sub(upper.getWorldPosition(upperPosition)).clone();
    outward.y = 0;
    outward.normalize();
    aimBone(upper, lower, new THREE.Vector3(0, -1, 0).addScaledVector(outward, 0.17));
    aimBone(lower, hand, new THREE.Vector3(0, -1, 0).addScaledVector(forward, 0.28));
  }
}
