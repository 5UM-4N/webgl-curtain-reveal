# webgl-curtain-reveal

Zero-dependency **WebGL2 / GLSL Velvet Curtain Reveal & Optical Motion-Sensing Engine** featuring Verlet cloth physics, cursor velocity field force scaling, optional local webcam optical flow, and procedural velvet micro-fiber shaders.

- **Live Demo:** https://5um-4n.github.io/webgl-curtain-reveal/
- **Full Engineered Prompt:** [`PROMPT.md`](PROMPT.md)

## Features

- **Dual-Panel Verlet Cloth Physics ([`cloth-physics.js`](cloth-physics.js)):** `44×28` subdivided mesh per panel with structural + shear + bending constraints, pinned rail rings with accordion Z-pleats, and an interruptible underdamped spring for smooth `Part / Close` transitions (`Space` or drag).
- **Hybrid Motion Sensing & Motion Scaling ([`motion-sensor.js`](motion-sensor.js)):**
  - **Cursor Velocity Field:** Tracks pointer velocity and scales ripple radius, Z-billow amplitude, and parting force dynamically with gesture speed.
  - **Local Webcam Optical Flow:** Toggle **Enable Optical Cam** to run local frame differencing + spatial gradient optical flow in-browser so hand waves physically billow and part the curtain.
- **Procedural Velvet GLSL Shaders ([`shaders.js`](shaders.js)):** Perturbs dynamic Verlet mesh normals with 4-octave FBM weave noise, computes grazing-angle Fresnel rim sheen, crease occlusion, and velocity-scaled chromatic shimmer + backdrop dispersion.
- **Custom Stage Backdrops:** Drag and drop any image onto the stage (or click **Stage Image**) to replace the reveal layer underneath.
- **Accessible by Default:** Respects `prefers-reduced-motion: reduce` and uses explicit GPU-composited transitions on UI controls.

## Quick Start

Serve locally or open [`index.html`](index.html):

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080`.

## Controls

- **`Space`** or **Part Curtain**: Smooth spring toggle open/closed
- **Move cursor quickly**: Sends velocity-scaled ripple waves and Fresnel sheen across folds
- **Click & drag**: Physically part or draw the curtains with the pointer
- **Enable Optical Cam**: Uses your webcam locally for motion-driven curtain physics

## License

MIT — see [`LICENSE`](LICENSE).
