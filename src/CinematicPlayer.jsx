import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { MathUtils } from 'three';


// in all helps manage the presentation and timing of cinematics

// CONSTS and labels in accordance with the cinematic
export const CINEMATIC_PRESETS = {
  opening: {
    fps: 24,
    endFrame: 222,
    landingFrame: 125,
    landingRotationFrame: 157,
    skipLabel: 'Skip intro',
    blender: {
      sourceCameraName: 'HomeCamera',
      rigName: 'Armature',
      meshName: 'Cube',
      characterClipName: 'ArmatureAction.001',
      cameraClipName: 'HomeCameraAction',
    },
    barPreset: {
      height: '10%',
      enterDuration: 0,
      exitDelay: 0.8,
      exitDuration: 2.5,
    },
    boards: [
      {
        frame: 81,
        holdSeconds: 3,
        image: 'media/falling-81.jpg',
        scale: 1,
        alt: 'falling sky character',
      },
    ],
  },
};



export default function CinematicPlayer({ shot }) {
  const { duration, fps, boards, barPreset, barExitCue, sample, onComplete, onPauseChange, skipLabel } = shot;
  const [activeBoard, setActiveBoard] = useState(null);
  const [boardEnabled, setBoardEnabled] = useState(false);
  const bars = useRef(null);
  const { height, enterDuration, exitDelay, exitDuration } = barPreset;
  const controls = useRef(null);
  const storyboardImages = useRef(new Map());



  // setup playback loop
  useEffect(() => {
    if (shot.finished) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let startedAt = performance.now();
    let seconds = 0;
    let frame;
    let timer;
    let paused = false;
    let storyboardEnabled = false;
    let nextBoard = 0;
    let stopped = false;
    const decodedBoards = new Set();


    // calc pos of the black bars
    function renderShot() {
      const exitStart = barExitCue + exitDelay;
      const reduced = reducedMotion.matches;
      const entrance = reduced || enterDuration <= 0
        ? 1
        : MathUtils.smoothstep(seconds, 0, enterDuration);
      
        const exit = reduced || exitDuration <= 0
        ? Number(seconds >= exitStart)
        : MathUtils.smoothstep(seconds, exitStart, exitStart + exitDuration);
      
        const slide = 1 - entrance * (1 - exit);
      bars.current?.style.setProperty('--cinematic-bar-slide', `${slide * 100}%`);
      sample(seconds);
    }


    // adjust the playback timer to account for the storyboard pause
    function resumeShot() {
      clearTimeout(timer);
      const now = performance.now();
      startedAt = now - seconds * 1000;
      paused = false;
      onPauseChange?.(null);
      setActiveBoard(null);
      frame = requestAnimationFrame(playShot);
    }


    // main cinematic loop: advance playback, pause at storyboard cues and finish the shot
    function playShot(now) {
      seconds = Math.min(duration, (now - startedAt) / 1000);
      while (nextBoard < boards.length && seconds >= boards[nextBoard].frame / fps) {
        const board = boards[nextBoard++];
        if (storyboardEnabled && decodedBoards.has(board)) {
          seconds = board.frame / fps;
          paused = true;
          onPauseChange?.(now);
          renderShot();
          flushSync(() => setActiveBoard(board));
          timer = setTimeout(resumeShot, board.holdSeconds * 1000);
          return;
        }
      }

      renderShot();
      if (seconds < duration) frame = requestAnimationFrame(playShot);
      else onComplete(false);
    }



    controls.current = {
      toggleStoryboard() {
        storyboardEnabled = !storyboardEnabled;
        setBoardEnabled(storyboardEnabled);
        if (paused) resumeShot();
      },

      skip() {
        stopped = true;
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        seconds = duration;
        renderShot();
        if (paused) onPauseChange?.(null);
        onComplete(true);
      },
    };

    // spacebar event and toggle storyboard mode
    function handleKey(event) {
      if (event.code !== 'Space' || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey
        || event.target?.closest?.('button, a, input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      if (!event.repeat) controls.current?.toggleStoryboard();
    }

    window.addEventListener('keydown', handleKey);
    renderShot();
    
    Promise.allSettled(boards.map(async board => {
      await storyboardImages.current.get(board).decode();
      decodedBoards.add(board);
    })).then(() => {
      if (stopped) return;
      startedAt = performance.now();
      frame = requestAnimationFrame(playShot);
    });
    
    return () => {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      controls.current = null;
      window.removeEventListener('keydown', handleKey);
      if (paused) onPauseChange?.(null);
    };
  }, [duration, fps, boards, barExitCue, sample, onComplete, onPauseChange, shot.finished, enterDuration, exitDelay, exitDuration]);


  // displays
  return (
    <>
      {!shot.finished && <Storyboard boards={boards} active={activeBoard} images={storyboardImages.current} />}
      {!shot.finished && (
        <div ref={bars} className="world-cinematic-bars" style={{
          '--cinematic-bar-height': height,
          '--cinematic-bar-slide': enterDuration > 0 ? '100%' : '0%',
        }}>

          <div className="world-shot-top">
            <button
              type="button"
              className="world-storyboard-toggle"
              aria-label="Storyboard mode"
              title="Storyboard mode (Space)"
              aria-pressed={boardEnabled}
              aria-keyshortcuts="Space"
              onClick={() => controls.current?.toggleStoryboard()}
            />
          </div>

        </div>
      )}
      <div className="world-intro-controls" data-active={!shot.finished} aria-hidden={shot.finished} aria-label="Cinematic controls">
        
        <button
          type="button"
          className="world-intro-skip"
          disabled={shot.finished}
          aria-label={skipLabel}
          title={skipLabel}
          onClick={() => controls.current?.skip()}
        >
          <span aria-hidden="true" />
        </button>

      </div>
    </>
  );
}


function Storyboard({ boards, active, images }) {
  return boards.map(board => (
    <img key={board.frame} hidden={active !== board} className="storyboard-inset"
      ref={image => {
        if (image) images.set(board, image);
        else images.delete(board);
      }}
      style={{ scale: board.scale ?? 1 }}
      src={import.meta.env.BASE_URL + board.image} alt={board.alt} />
  ));
}
