# Transformed Next-Level WebGL Engineering Prompt

## Original Prompt
> make the curtain Revealing with adavance motion and motion sacling ,sensing with curcur and effect and animation in webgl

## Next-Level Blender-Grade Studio Prompt

Build a zero-dependency, 60fps interactive **WebGL2 Linear-HDR Velvet Curtain Reveal & Optical Motion-Sensing Engine** featuring physically based cloth simulation, Blender Principled **Charlie Sheen BRDF** microfacet shading, 3D hardware, volumetric stage atmosphere, and Dual Kawase HDR post-processing:

1. **High-Resolution Verlet Cloth Physics (`58×36` subdivided mesh per half):**
   - Sculpt **cylindrical sinusoidal drapery pleats** with top curtain-ring pinching and natural catenary sag anchored beneath a **3D Cook-Torrance brass rod**.
   - Drive open/close transitions through an **interruptible underdamped spring** with adaptive horizontal compression relaxation so deep folds gather cleanly without self-intersection.
   - Apply gentle outer framing hold-back when parted so the stage stays framed cleanly at any viewport aspect ratio.

2. **Hybrid Motion Sensing & Motion-Scaling Pipeline:**
   - **Cursor Velocity Field:** Frame-rate-independent smoothed coordinates `(x, y)`, velocity `(vx, vy)`, and kinetic `speed`; dynamically scale disturbance radius, radial parting force, Z-billow amplitude, and sheen energy with pointer velocity via `Motion Scale`, plus direct click-and-drag parting in 3D space.
   - **Local Webcam Optical Flow:** Toggleable local webcam capture (`getUserMedia`) running temporal frame differencing (`|Frame_N - Frame_N-1|`) and spatial luminance gradients `(gx, gy)` to convert real-world motion into directional cloth impulses—100% locally in-browser.

3. **Blender Principled Charlie Sheen BRDF & 3-Point Linear-HDR Lighting (`shaders.js`):**
   - Replace naive normal noise with **smooth sculptural mesh normals** plus **Conty & Kulla (Sony Pictures Imageworks / Blender Principled BSDF) Charlie Sheen (`D_Charlie` + `Vis_Charlie`)**, ultra-fine anisotropic vertical silk thread warp, deep Z-crevice ambient occlusion, and subsurface back-edge transmission.
   - Light with a **3-point linear-HDR theater rig** (overhead key spotlight, cursor interactive fill/rim light, and rear stage transmission) + 3D metallic brass rod highlights.

4. **Linear HDR FBO Pipeline + Dual Kawase Bloom + ACES Filmic Tone Mapping (`renderer.js`):**
   - Render the 3D scene (**Stage Spotlight Cone + Volumetric Dust Motes + Brass Rod + Charlie-Sheen Curtains**) into an `RGBA16F` linear HDR Framebuffer Object (`EXT_color_buffer_float`).
   - Run a **Bright Prefilter + 4-Level Dual Kawase Downsample / Upsample Bloom** chain.
   - Composite with **screen-space radial seam god-rays**, **Krzysztof Narkowicz ACES Filmic tone mapping**, linear-to-sRGB gamma correction (`1/2.2`), and sub-LSB triangular dithering to eliminate dark velvet banding.
