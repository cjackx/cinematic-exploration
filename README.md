# Realm

Realm is a walkable Three.js world built with React and Vite.

## Run locally

Use Node.js 22.12 or newer. Run `npm install`, then `npm run dev` and open the local URL it prints. Use W/S to move forward and back, A/D to turn, and Space to jump. Move the mouse over the canvas to aim the camera.

## Edit the world

- `src/WorldLoad.jsx` holds the world settings and loads the Blender export.
- `src/EnvironmentWorld.jsx` renders the world and connects the controls.
- `src/CameraController.jsx` and `src/WalkingControls.jsx` handle the view and player controls.
- `src/EnvironmentGrass.js` handles grass placement and shading.

Export a GLB to `public/models/` and update `modelPath` in `WorldLoad.jsx`. Include the perspective camera `HomeCamera` and put the Empty `PlayerSpawn` over walkable ground. Meshes named `Grass_Plane`, `Plane`, or `floor` (including numbered copies) support character grounding. Static scene meshes can obstruct the camera. Use the `NO_COLLISION_` prefix for decorative objects.

Keep the grass surfaces named `Grass_Plane` with numbered copies and include the textured grass card source meshes. The website scatters those cards and animates the wind.

Run `npm run build` to generate the production site, then `npm run preview` to check it locally.
