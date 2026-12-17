import CinematicPlayer from './CinematicPlayer';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createWalkingControls } from './WalkingControls';
import { createFollowCamera } from './CameraController';



export default function EnvironmentWorld({ settings, walkingSettings, loadEnvironment }) {
  const host = useRef(null);
  const setPreviewMode = useRef(null);
  const [cinematic, setCinematic] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [nonRendered, setNonRendered] = useState(false);



  // build the world when mounted or its settings change. The return function cleans it up
  useEffect(() => {
    setLoading(true);
    setProgress(null);
    setError('');
    setUnavailable(false);
    setNonRendered(false);
    setCinematic(null);
    const container = host.current;

    // renderer draws the Three.js scene onto a WebGL canvas
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setUnavailable(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, settings.maxPixelRatio ?? 1.25));
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;

    canvas.setAttribute('aria-label', '3D environment. Move the mouse to look around. Use WASD to move and Space to jump.');
    container.appendChild(canvas);



    // scene holds the model/lights; camera determines the viewer position and perspective
    const scene = new THREE.Scene();
    const renderedBackground = new THREE.Color(settings.paintedLighting ? '#9fbad3' : '#19262c');
    scene.background = renderedBackground;
    const previewBackground = new THREE.Color('#353535');
    const previewMaterial = new THREE.MeshLambertMaterial({
      color: '#a6a6a6',
      side: THREE.DoubleSide,
    });


    // initialize the live browser camera
    const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 100000);

    camera.position.set(0, 1.7, 6);
    camera.rotation.order = 'YXZ';

    // soft sky/ground lighting plus a directional light make the model visible
    const fill = settings.paintedLighting
      ? new THREE.HemisphereLight(0xb5cbe7, 0x66799a, 1.75)
      : new THREE.HemisphereLight(0xcbe5ee, 0x32312e, 2);
    scene.add(fill);
    const sun = new THREE.DirectionalLight(0xffe5bc, settings.paintedLighting ? 2 : 3);
    sun.position.set(-6, 10, 5);
    scene.add(sun);



    // track the loaded environment and the current interaction mode
    let environmentData;
    let collision;
    let ready = false;
    let pausedAt = null;

    const cinematics = new Map();

    // play a registered cinematic and hand control back when it finishes
    function playCinematic(id) {
      const shot = cinematics.get(id);
      if (!shot) return;
      ready = false;
      setCinematic({
        ...shot,
        sample(seconds) {
          shot.sample(seconds);
          updateCamera();
        },
        onPauseChange(time) {
          pausedAt = time;
        },
        onComplete(skipped) {
          setCinematic(current => ({ ...current, finished: true }));
          shot.onComplete();
          if (skipped) canvas.focus({ preventScroll: true });
        },
      });
    }

    const canFollow = () => ready;



    // update visibility, grass animation, and render the current camera view
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    function updateCamera() {
      const now = pausedAt ?? performance.now();
      environmentData?.updateReveal(camera.position);
      if (!scene.overrideMaterial) {
        environmentData?.updateGrassWind?.(reducedMotion.matches ? 0 : now / 1000, camera.position);
      }
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
    }



    // switch between stylized and clay rendering
    setPreviewMode.current = enabled => {
      scene.overrideMaterial = enabled ? previewMaterial : null;
      scene.background = enabled ? previewBackground : renderedBackground;
      scene.traverse(object => {
        // the grass cards rely on texture transparency for their blade shapes
        if (object.name === 'NO_COLLISION_ScatteredGrass' || object.name === 'EnvironmentOutline') {
          object.visible = !enabled;
        }
      });
      updateCamera();
    };



    // connect the spatial camera and walking controls to the scene
    const followCamera = createFollowCamera({
      camera, scene, canvas, canFollow,
      lookUpDegrees: settings.lookUpDegrees,
      isMoving: () => walking.isMoving(),
      constrainCamera: (target, position) => environmentData?.collision?.constrainCamera(target, position),
      render: updateCamera,
    });
    const walking = createWalkingControls({
      actor: followCamera.marker,
      moveActor: (displacement, airborne) => {
        const position = followCamera.marker.position;
        if (!collision) {
          position.add(displacement);
          return;
        }
        return airborne
          ? collision.moveAirborne(position, displacement)
          : collision.move(position, displacement);
      },
      canJump: () => Boolean(collision),
      onMovementStart: followCamera.alignForMovement,
      render: followCamera.onActorMove,
      canMove: canFollow,
      settings: walkingSettings,
    });



    // match the canvas and camera proportions to the available container space
    function resize() {
      const { width, height } = container.getBoundingClientRect();
      renderer.setSize(width, height);
      camera.aspect = width / Math.max(height, 1);

      camera.updateProjectionMatrix();
      updateCamera();
    }

    
    // load the Blender model and update the progress/error UI through callbacks
    const environment = loadEnvironment({
      scene, camera, renderer, settings,
      onReady: result => {
        const { intro, spawnPosition, fieldOfView } = result;
        environmentData = result;
        collision = result.collision;

        // null means the cinematic landing has not been attempted yet
        let landingPlaced = null;

        // attach the animated character to the gameplay marker and place it on the ground
        function landCharacter() {
          const landing = intro.mount(followCamera.marker);
          landingPlaced = !collision || collision.place(landing);
          if (!landingPlaced && spawnPosition) {
            landing.copy(spawnPosition);
            landingPlaced = collision.place(landing);
          }
          if (landingPlaced) followCamera.marker.position.copy(landing);
          followCamera.marker.visible = true;
        }


        // activate player movement and blend from the final cinematic camera pose
        function startWalking() {
          const placed = intro
            ? landingPlaced
            : followCamera.placeMarker(collision, spawnPosition);
          if (!placed && spawnPosition) {
            setError('No walkable surface under PlayerSpawn.');
            resize();
            return;
          }
          if (!placed) {
            collision = null;
            if (!intro) followCamera.placeMarker();
          }
          if (intro) followCamera.transitionFromCamera(fieldOfView);
          ready = true;
          followCamera.sync();
          followCamera.restore();
        }

        setLoading(false);
        setProgress(1);
        if (!intro) {
          startWalking();
          return;
        }

        // register the opening cinematic with its landing and completion callbacks
        cinematics.set(intro.cinematic.id, {
          ...intro.cinematic,
          sample(seconds) {
            if (intro.cinematic.sample(seconds) && landingPlaced === null) landCharacter();
          },
          onComplete: startWalking,
        });
        playCinematic('opening');
      },
      onProgress: event => {
        if (event.lengthComputable && event.total > 0) setProgress(Math.min(event.loaded / event.total, 1));
      },
      onError: error => {
        console.error('Environment loading failed:', error);
        setLoading(false);
        setError('The environment could not load. Reload the page to try again.');
      },
    });
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();



    // release the scene, controllers, and graphics resources when the world closes
    return () => {
      ready = false;
      setPreviewMode.current = null;
      followCamera.dispose();
      walking.dispose();
      observer.disconnect();
      environment.dispose();
      previewMaterial.dispose();
      renderer.dispose();
      canvas.remove();
    };

  }, [settings, walkingSettings, loadEnvironment]);



  // display the canvas, cinematic interface, render toggle, and loading status
  return (
    <section className="home-world" aria-label="3D environment">
      <div ref={host} className="world-canvas" />
      {cinematic && <CinematicPlayer key={cinematic.id} shot={cinematic} />}
      {!unavailable && !loading && !error && (!cinematic || cinematic.finished) && (
        <button
          type="button"
          className="world-preview-toggle"
          aria-label="Non Rendered"
          aria-pressed={nonRendered}
          onClick={event => {
            const enabled = !nonRendered;
            setPreviewMode.current?.(enabled);
            setNonRendered(enabled);
            // return pointer users to the game so Space jumps after a click
            if (event.detail > 0) host.current?.querySelector('canvas')?.focus({ preventScroll: true });
          }}
        >
          <span className="world-preview-track" aria-hidden="true" />
        </button>
      )}
      {!unavailable && loading && <div
        className={`world-loading-bar${progress === null ? ' world-loading-bar-pending' : ''}`}
        role="progressbar" aria-label="Loading environment" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}>
        <span style={{ transform: `scaleX(${progress ?? 0})` }} />
      </div>}
      {!unavailable && error && <p className="world-fallback" role="status">{error}</p>}
      {unavailable && <p className="world-fallback" role="status">3D is unavailable in this browser.</p>}
    </section>
  );
}
