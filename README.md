# Cinematic Exploration

Yale Computing and the Arts senior thesis prototype exploring Blender-authored cinematic environments in the browser. Built with React, Three.js, and Vite.

## Run locally

Requires Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

## Project files

- `WorldLoad.jsx` — asset loading and settings.
- `EnvironmentWorld.jsx` — scene rendering and interaction.
- `CameraController.jsx` — spatial camera control.
- `WalkingControls.jsx` — character movement.
- `EnvironmentCollision.js` — ground and camera raycasts.
- `CinematicPlayer.jsx` — cinematic playback and storyboards.
- `BlenderCinematic.js` — Blender animation sampling.
- `EnvironmentIntro.js` — opening cinematic.
- `EnvironmentGrass.js` — procedural grass.
- `public/` — optimized GLB, textures, and storyboard image.
