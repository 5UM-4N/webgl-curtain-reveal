# webgl-curtain-reveal

Zero-dependency, 60 FPS **WebGL2 Linear-HDR Velvet Curtain Reveal & Optical Motion-Sensing Engine** featuring **Blender Principled Charlie Sheen BRDF** velvet shading, high-resolution Verlet drapery physics, Dual Kawase HDR Bloom, ACES Filmic tone mapping, cursor velocity scaling, and optional local webcam optical flow.

- **Live Demo:** https://5um-4n.github.io/webgl-curtain-reveal/
- **Full Engineered Prompt:** [`PROMPT.md`](PROMPT.md)

## Rendering & Physics Architecture

- **Blender Principled Charlie Sheen BRDF ([`shaders.js`](shaders.js)):** Implements the Conty & Kulla (`D_Charlie` + `Vis_Charlie`) microfacet sheen model in linear HDR space with ultra-fine anisotropic silk-warp shimmer, Z-depth crease occlusion, subsurface back-edge transmission, and embroidered parting-seam piping.
- **4-Pass Linear HDR Post-Processing ([`renderer.js`](renderer.js)):** Renders the 3D perspective stage, volumetric dust motes, metallic brass curtain rod, and Verlet panels into an `RGBA16F` FBO, extracts HDR highlights, runs a 4-level **Dual Kawase Bloom** downsample/upsample pyramid, and finishes with **ACES Filmic tone mapping**, seam god-rays, and sub-LSB dithering.
- **Sculpted Verlet Drapery ([`cloth-physics.js`](cloth-physics.js)):** `58×36` vertices per curtain panel (`4,176` vertices total) with deep cylindrical pleats, adaptive gather compression, outer hold-back framing, and an interruptible underdamped open/close spring (`Space` or drag).
- **Hybrid Motion Sensing ([`motion-sensor.js`](motion-sensor.js)):** Frame-rate-independent cursor velocity force scaling + direct drag-to-part + optional local webcam frame differencing & optical flow (`Enable Optical Cam`).

## Quick Start

Serve locally:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Controls

- **`Space`** or **Part Curtain**: Interruptible spring toggle open/closed
- **Move cursor quickly**: Sends velocity-scaled kinetic waves, rim light, and RGB dispersion across the folds
- **Click & drag**: Physically grab and part either velvet panel
- **Enable Optical Cam**: Uses your webcam locally for motion-driven curtain physics
- **Drag & drop / Stage Image**: Replace the revealed stage backdrop with any image

## License

MIT — see [`LICENSE`](LICENSE).
