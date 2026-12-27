# Transformed Next-Level WebGL Engineering Prompt

## Original Prompt
> make the curtain Revealing with adavance motion and motion sacling ,sensing with curcur and effect and animation in webgl

## Next-Level Studio Prompt

Build a zero-dependency, 60fps interactive **WebGL2 / GLSL Velvet Curtain Reveal & Optical Motion-Sensing Engine** combining physical cloth simulation, procedural surface shading, and dual-mode kinetic input:

1. **Dual-Panel Verlet Cloth Physics (`44×28` subdivided mesh per half):**
   - Pin top curtain rings along a dynamic rail that compresses into accordion Z-pleats when parting open (`0% → 100%`).
   - Drive open/close transitions through an **interruptible underdamped spring** so rapid toggles or pointer grabs carry momentum cleanly instead of restarting keyframes.
   - Enforce structural, shear, and bending distance constraints across multiple relaxation iterations while keeping vertex arrays cache-friendly in `Float32Array`.

2. **Hybrid Motion Sensing & Motion-Scaling Pipeline:**
   - **Cursor Velocity Field:** Compute frame-rate-independent exponentially smoothed cursor coordinates `(x, y)`, velocity `(vx, vy)`, and scalar kinetic energy `speed`. Scale disturbance radius, radial parting force, Z-billow depth, and edge glow proportionally to gesture speed via a live `Motion Scale` multiplier.
   - **Direct Drag-to-Part Gesture:** Allow click-and-drag parting from the curtain edge directly in NDC space.
   - **Optional Local Webcam Optical Flow (`Enable Optical Cam`):** Capture webcam frames locally into an offscreen buffer, perform temporal frame differencing (`|Frame_N - Frame_N-1|`) combined with spatial brightness gradients `(gx, gy)` to extract directional impulse vectors, and feed those forces straight into the Verlet cloth grid—zero cloud uploads.

3. **Procedural GLSL Velvet & Stage Reveal Shaders (WebGL2):**
   - **Curtain Fragment Shader:** Perturb dynamic Verlet mesh normals with 4-octave FBM micro-fiber noise (`perturbVelvetNormal`), suppress harsh specular highlights, compute grazing-angle **Fresnel velvet rim sheen**, darken deep creases via depth ambient occlusion, and add kinetic chromatic shimmer on fast-moving folds.
   - **Stage Backdrop Layer:** Reveal any default editorial composition or user-uploaded image underneath with cursor-driven 3D parallax, zoom settle, cast shadow near the curtain edge, and velocity-scaled RGB chromatic aberration.

4. **UX, Telemetry & Accessibility:**
   - Provide a real-time HUD displaying sensing mode, open percentage, motion energy bar, and FPS, plus fabric presets (`Crimson`, `Indigo`, `Emerald`, `Obsidian`, `Silver`), `Motion Scale` / `Ambient Sway` sliders, drag-and-drop stage image replacement, and full `@media (prefers-reduced-motion: reduce)` respect.
