import * as THREE from 'three';


// CONST VALUES
// idle orbit speed
const IDLE_PAN_SPEED = THREE.MathUtils.degToRad(1.25);

// vertical bob amount and speed (per cycle) -- higher would make the bob slower
const BOB_HEIGHT = 0.085;
const BOB_PERIOD = 5;

// how far behind the target the camera sits
const FOLLOW_DISTANCE = 8;
const DEFAULT_SPAWN_DISTANCE = 5;

// camera height relative to the sphere
const FOLLOW_HEIGHT = 0;
const MAX_FOLLOW_HEIGHT = 2;
const MOUSE_LOOK_PITCH = 32;

// camera drop/rise with cursor up/down
const MOUSE_HEIGHT_TRAVEL = 1;
const MOUSE_LOW_HEIGHT_TRAVEL = 5;

// cursor response speed
const MOUSE_RESPONSE_SPEED = 0.35;

// max cursor turn in degrees per side and vertically
const MOUSE_ORBIT = THREE.MathUtils.degToRad(24);
const MOUSE_VERTICAL_ORBIT = THREE.MathUtils.degToRad(24);

// fraction of follow distance removed during a turn
const TURN_CAMERA_TIGHTNESS = 0.3;
const CAMERA_HANDOFF_SECONDS = 3;



// export function and what comes into controller
export function createFollowCamera({ camera, scene, canvas, canFollow, isMoving, constrainCamera, render, lookUpDegrees = 20 }) {
  
  // create empty 3D container that holds the characters position and rotation
  const marker = new THREE.Group();
  marker.visible = false;
  scene.add(marker);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const up = new THREE.Vector3(0, 1, 0);
  const followOffset = new THREE.Vector3();
  const followPosition = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const mouseTarget = new THREE.Vector2();
  const mouseSteering = new THREE.Vector2();
  const mouseView = new THREE.Vector2();
  let followFrame = null;
  let previousTime = null;
  let bobPhase = 0;
  let orbit = 0;
  let orbitSpeed = 0;
  let idleDirection = -1;
  let previousHeading = null;
  let turnTightening = 0;
  let followHeight = 0;
  let clearance = 1;
  let baseDistance = FOLLOW_DISTANCE;
  let baseHeight = FOLLOW_HEIGHT;
  let handoff = null;



  // central actions in one camera update
    // Find the imaginary camera point
    // Move the camera somewhere safe along that path
    // Point the camera
    // Apply the cmatic blend, if one is running
    // Draw the scene using the render function passed in by EnvironmentWorld
  function follow(time, snap = false) {
    // use 1 when snapping... otherwise calculate a smoothing weight
    const blend = snap ? 1 : 1 - Math.exp(-4.5 * time);
    computeDesiredPosition(blend);
    resolveObstruction(blend, snap);
    aimCamera();
    blendCinematicHandoff(time);
    render();
  }



  // find the imaginary point we want the camera to be...
  function computeDesiredPosition(blend) {
    const bob = reducedMotion.matches ? 0 : Math.sin(bobPhase * Math.PI * 2) * BOB_HEIGHT;
    const yaw = orbit - mouseView.x * MOUSE_ORBIT;

    // rotate the characters local back direction into the worlds space
    followOffset.set(0, 0, 1).applyQuaternion(marker.quaternion);

    // place camera horizontally with the orbit angle and follow distance
    const targetYaw = Math.atan2(followOffset.x, followOffset.z) + yaw; // equation theta
    const turnDistance = baseDistance * (1 - turnTightening);
    followOffset.set(0, 0, turnDistance).applyAxisAngle(up, targetYaw);

    // calculate heights and limits, then smooth toward the target height
    const maxHeightTravel = turnDistance * Math.tan(MOUSE_VERTICAL_ORBIT);
    const heightTravel = Math.min(mouseView.y < 0 ? MOUSE_LOW_HEIGHT_TRAVEL : MOUSE_HEIGHT_TRAVEL, maxHeightTravel);
    const targetHeight = baseHeight + bob - mouseView.y * heightTravel;
    followHeight = THREE.MathUtils.lerp(followHeight, targetHeight, blend);
    followOffset.y = followHeight;

    // finally turn the offset into the imaginry point
    // followOffset is the displacement from the character
    // followPosition is the imaginary point in the world
    followPosition.copy(marker.position).add(followOffset);
  }



  // takes imaginary camera point and checks whether there is a clear line
  // from character to the point
  function resolveObstruction(blend, snap) {
    // start slightly above the character and measure
    lookTarget.copy(marker.position);
    lookTarget.y += 0.4;
    const desiredDistance = lookTarget.distanceTo(followPosition);

    // cast the ray between the two points
    constrainCamera(lookTarget, followPosition);
    const safeDistance = lookTarget.distanceTo(followPosition);

    //expresses new distance as a fraction of the og
    const safeClearance = desiredDistance ? Math.min(1, safeDistance / desiredDistance) : 1;

    // pull in immediately and ease back out when the path is better
    clearance = snap ? safeClearance : Math.min(safeClearance, THREE.MathUtils.lerp(clearance, safeClearance, blend));


    camera.position.copy(lookTarget).lerp(followPosition, safeClearance ? clearance / safeClearance : 1);
  }



  // point the camera (where does the camera sit?)
  function aimCamera() {
    // place the aiming point at the height that creates the configured pitch angle
    const pitch = THREE.MathUtils.degToRad(lookUpDegrees + mouseView.y * MOUSE_LOOK_PITCH);
    const horizontalDistance = Math.hypot(camera.position.x - lookTarget.x, camera.position.z - lookTarget.z);
    lookTarget.y = camera.position.y + horizontalDistance * Math.tan(pitch);

    camera.lookAt(lookTarget);
  }


  // Help smoothly transition from the blender camera to the initial gameplay pose
  function blendCinematicHandoff(time) {
    if (!handoff) return;
    handoff.elapsed += time;
  
    const t = reducedMotion.matches
      ? 1
      : THREE.MathUtils.smootherstep(handoff.elapsed, 0, CAMERA_HANDOFF_SECONDS);

    camera.position.lerp(handoff.position, 1 - t);
    camera.quaternion.slerp(handoff.quaternion, 1 - t);
    camera.fov = THREE.MathUtils.lerp(handoff.fromFov, handoff.toFov, t);
    camera.updateProjectionMatrix();

    if (t === 1) handoff = null;
  }


  // camera update loop -> whats running?
  function tickFollow(now) {
    followFrame = null;

    if (!canFollow() || reducedMotion.matches) return;

    const time = Math.min((now - (previousTime ?? now)) / 1000, 0.05);
    previousTime = now;
    const moving = isMoving();
    followOffset.set(0, 0, 1).applyQuaternion(marker.quaternion);
    const heading = Math.atan2(followOffset.x, followOffset.z);
    const change = heading - (previousHeading ?? heading);
    const headingDelta = Math.atan2(Math.sin(change), Math.cos(change));
    const turning = Math.abs(headingDelta) > 0.0001;

    if (turning) {
      idleDirection = Math.sign(headingDelta);
      if (orbitSpeed * idleDirection < 0) orbitSpeed = 0;
    }

    previousHeading = heading;
    turnTightening = THREE.MathUtils.damp(turnTightening, turning ? TURN_CAMERA_TIGHTNESS : 0, 4.5, time);
    orbitSpeed = THREE.MathUtils.damp(orbitSpeed, moving ? 0 : idleDirection * IDLE_PAN_SPEED, 2.5, time);

    if (!moving) {
      orbit = THREE.MathUtils.euclideanModulo(orbit + orbitSpeed * time + Math.PI, Math.PI * 2) - Math.PI;
    }

    // Help ease the steering change
    const mouseTime = time * MOUSE_RESPONSE_SPEED;
    mouseSteering.lerp(mouseTarget, 1 - Math.exp(-4 * mouseTime));
    mouseView.lerp(mouseSteering, 1 - Math.exp(-5 * mouseTime));
    bobPhase = (bobPhase + time / BOB_PERIOD) % 1;
    follow(time);
    followFrame = requestAnimationFrame(tickFollow);
  }


  // diretly update camera when reduced motion is up
  function updateMouseView() {
    if (canFollow() && reducedMotion.matches) {
      mouseSteering.copy(mouseTarget);
      mouseView.copy(mouseTarget);
      follow(0, true);
    }
  }


  // convert mouse pos into norm x and y cords
  function aimWithMouse(event) {
    if (event.pointerType !== 'mouse' || event.buttons || !canFollow()) return;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const x = THREE.MathUtils.clamp(2 * (event.clientX - left) / width - 1, -1, 1);
    const y = THREE.MathUtils.clamp(1 - 2 * (event.clientY - top) / height, -1, 1);
    
    // Blend turn and titlt
    mouseTarget.set(x * Math.sqrt(1 - y * y / 2), y * Math.sqrt(1 - x * x / 2));
    updateMouseView();
  }


  // reset mouse to og x and y cords
  function resetMouseView() {
    mouseTarget.set(0, 0);
    updateMouseView();
  }


  function syncFollow() {
    marker.visible = canFollow();
    
    if (marker.visible && !reducedMotion.matches) {
      followFrame ??= requestAnimationFrame(tickFollow);
    } else {
      if (followFrame !== null) cancelAnimationFrame(followFrame);
      followFrame = null;
      previousTime = null;
      previousHeading = null;
      turnTightening = 0;
      orbitSpeed = 0;

      if (marker.visible) {
        orbit = 0;
        updateMouseView();
      } else {
        mouseView.set(0, 0);
        mouseSteering.set(0, 0);
        mouseTarget.set(0, 0);
      }
    }
  }


  reducedMotion.addEventListener('change', syncFollow);
  canvas.addEventListener('pointermove', aimWithMouse);
  canvas.addEventListener('pointerleave', resetMouseView);


  // find displacement between character and the current camera pos
  function measureStartingView() {
    followOffset.subVectors(camera.position, marker.position);
    baseHeight = THREE.MathUtils.clamp(followOffset.y, FOLLOW_HEIGHT, MAX_FOLLOW_HEIGHT);

    const distance = Math.hypot(followOffset.x, followOffset.z);
    
    if (distance > 0.5) baseDistance = Math.max(FOLLOW_DISTANCE, distance + 3);
    return distance;
  }


  // now expose everything to within our enviornment build run
  return {
    marker,
    sync: syncFollow,
    restore: () => follow(0, true),
    transitionFromCamera(fieldOfView) {
      measureStartingView();
      handoff = {position: camera.position.clone(), quaternion: camera.quaternion.clone(), fromFov: camera.fov, toFov: fieldOfView, elapsed: 0,};
    },

    alignForMovement() {
      if (!orbit) return;
      marker.rotateY(orbit);
      orbit = 0;
      orbitSpeed = 0;
      previousHeading = null;
    },

    onActorMove() {
      if (reducedMotion.matches && canFollow()) follow(0, true);
    },


    placeMarker(collision, spawnPosition) {
      const heading = camera.getWorldDirection(new THREE.Vector3());
      marker.rotation.y = Math.atan2(-heading.x, -heading.z);
      marker.position.set(0, 0, -DEFAULT_SPAWN_DISTANCE).applyQuaternion(marker.quaternion).add(camera.position);
      marker.position.y -= 2;
      if (spawnPosition) marker.position.copy(spawnPosition);
      if (collision && !collision.place(marker.position, !spawnPosition)) return false;
      if (collision && measureStartingView() > 0.5) {
        marker.rotation.y = Math.atan2(followOffset.x, followOffset.z);
      }
      return true;
    },

    dispose() {
      if (followFrame !== null) cancelAnimationFrame(followFrame);
      reducedMotion.removeEventListener('change', syncFollow);
      canvas.removeEventListener('pointermove', aimWithMouse);
      canvas.removeEventListener('pointerleave', resetMouseView);
      scene.remove(marker);
    },
  };
}
