import * as THREE from 'three';

const TURN_RELEASE_SECONDS = 0.50;

// settings presets
export const DEFAULT_WALKING_SETTINGS = {
  speed: 10,
  turnSpeed: THREE.MathUtils.degToRad(80),
  responsiveness: 5,
  bindings: { forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD' },
};


// recieve character markers, and initializes 
export function createWalkingControls({ actor, canMove, moveActor, canJump, onMovementStart, render, settings = {} }) {
  const { speed, turnSpeed, responsiveness } = { ...DEFAULT_WALKING_SETTINGS, ...settings };
  const bindings = { ...DEFAULT_WALKING_SETTINGS.bindings, ...settings.bindings };
  const movementKeys = new Set(Object.values(bindings));
  const keys = new Set();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const movement = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const turn = new THREE.Quaternion();
  let straight = 0;
  let sideways = 0;
  let turnAmount = 0;
  let releaseTime = 0;
  let releaseInput = 0;
  let releaseSideways = 0;
  let frame = null;
  let previousTime = 0;
  const takeoff = new THREE.Vector3();
  let verticalSpeed = 0;
  let airborne = false;
  let jumpQueued = false;


  // stops and clears character movement
  function stop() {
    if (airborne) actor.position.copy(takeoff);

    airborne = false;
    jumpQueued = false;
    keys.clear();
    straight = 0;
    sideways = 0;
    turnAmount = 0;
    releaseTime = 0;

    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    render();
  }

  
  // main character movement loop
  function tick(now) {
    frame = null;

    if (!canMove()) { stop(); return; }
    
    // calculate time between frames and convert keyboard input into movement values
    const dt = Math.min((now - previousTime) / 1000, 0.05);
    previousTime = now;
    const targetStraight = Number(keys.has(bindings.forward)) - Number(keys.has(bindings.backward));
    const targetSideways = Number(keys.has(bindings.right)) - Number(keys.has(bindings.left));

    if ((targetStraight || targetSideways) && !straight && !sideways && !turnAmount) onMovementStart();
    straight = easeInput(straight, targetStraight, dt);

    // smooth sideways movement and gradually ease out of turns when a key is released
    if (targetSideways) {
      releaseTime = 0;
      sideways = easeInput(sideways, targetSideways, dt);
      turnAmount = targetSideways;
    } else if (sideways || turnAmount) {
      if (releaseTime === 0) {
        releaseInput = turnAmount;
        releaseSideways = sideways;
      }

      releaseTime += dt;
      
      const progress = Math.min(releaseTime / TURN_RELEASE_SECONDS, 1);
      const taper = (1 - progress) ** 4 * (1 + 4 * progress);
      sideways = releaseSideways * taper;
      turnAmount = releaseInput * taper;
    }


    // begin a jump by saving the takeoff position and setting upward velocity
    if (jumpQueued) {
      jumpQueued = false;
      takeoff.copy(actor.position);
      verticalSpeed = 9;
      airborne = true;
    }


    if (straight || sideways || turnAmount || airborne) {

      // rotate the character's local forward direction into world space
      forward.set(0, 0, -1).applyQuaternion(actor.quaternion);
      forward.y = 0;
      forward.normalize();

      const yaw = -turnAmount * turnSpeed * dt;
      
      // combine forward and sideways directions to calculate displacement for this frame
      forward.applyAxisAngle(up, yaw / 2);
      right.crossVectors(forward, up);
      movement.copy(forward).multiplyScalar(straight).addScaledVector(right, sideways);
      movement.clampLength(0, 1).multiplyScalar(speed * dt);

      // apply gravity and pass the desired displacement to the collision system
      if (airborne) {
        movement.y = (verticalSpeed - 9 * dt) * dt;
        verticalSpeed -= 18 * dt;
        const landed = moveActor(movement, true);

        if (landed || actor.position.y < takeoff.y - 15) {
          if (!landed) actor.position.copy(takeoff);
          airborne = false;
        }
      } else {
        takeoff.copy(actor.position);
        if (moveActor(movement) === false) {
          verticalSpeed = 0;
          airborne = true;
        }
      }

      // rotate the character around the vertical Y axis
      actor.quaternion.premultiply(turn.setFromAxisAngle(up, yaw));

    }
    render();
    if (airborne || keys.size || straight || sideways || turnAmount) frame = requestAnimationFrame(tick);
  }


  // exponential smoothing
  function easeInput(current, target, dt) {
    const value = THREE.MathUtils.damp(current, target, responsiveness, dt);
    // Snap the final fraction so the render loop can go idle.
    return Math.abs(value - target) < 0.01 ? target : value;
  }


  // track which movement keys are pressed or released and find when the spacebar initiates a jump
  function keyDown(event) {
    if ((!movementKeys.has(event.code) && event.code !== 'Space') || !canMove() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    if (event.code === 'Space' && event.target?.closest?.('button, a, summary, [role="button"]')) return;
    event.preventDefault();
    if (event.code === 'Space') {
      if (event.repeat || airborne || !canJump()) return;
      jumpQueued = true;
    } else {
      keys.add(event.code);
    }
    start();
  }


  function start() {
    if (frame === null) {
      previousTime = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }


  function keyUp(event) {
    keys.delete(event.code);
  }


  window.addEventListener('keydown', keyDown);
  window.addEventListener('keyup', keyUp);
  window.addEventListener('blur', stop);
  document.addEventListener('visibilitychange', stop);


  // ismoving tells the camera controller whether the movement loop is active
  return {
    isMoving: () => frame !== null,
    dispose() {
      stop();
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
    },
  };
}
