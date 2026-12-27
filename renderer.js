/**
 * Blender-Grade WebGL2 Multi-Pass HDR Renderer:
 *   Pass 1 -> Linear HDR Scene FBO (Stage + Volumetric Dust + 3D Brass Rod + Verlet Charlie-Sheen Curtains)
 *   Pass 2 -> Bright Prefilter FBO
 *   Pass 3 -> 4-Level Dual Kawase Bloom Downsample -> Upsample Chain
 *   Pass 4 -> ACES Filmic Tone Mapping + Volumetric Seam God-Rays + Sub-LSB Dithering
 */
(function (global) {
  "use strict";

  // Linear-space albedos & Charlie Sheen tints tuned for ACES Filmic output
  const THEMES = {
    crimson: {
      base: [0.34, 0.012, 0.032],
      sheen: [0.95, 0.22, 0.26],
      rim: [1.35, 0.92, 0.36],
    },
    indigo: {
      base: [0.022, 0.036, 0.24],
      sheen: [0.24, 0.42, 0.98],
      rim: [0.85, 0.96, 1.35],
    },
    emerald: {
      base: [0.008, 0.14, 0.09],
      sheen: [0.16, 0.78, 0.52],
      rim: [1.28, 0.95, 0.38],
    },
    obsidian: {
      base: [0.028, 0.029, 0.036],
      sheen: [0.14, 0.145, 0.18],
      rim: [1.35, 0.94, 0.36],
    },
    pearl: {
      base: [0.28, 0.27, 0.31],
      sheen: [0.58, 0.62, 0.72],
      rim: [0.78, 1.02, 1.32],
    },
  };

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1.0 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let zLen = Math.hypot(zx, zy, zz) || 1;
    zx /= zLen; zy /= zLen; zz /= zLen;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    let xLen = Math.hypot(xx, xy, xz) || 1;
    xx /= xLen; xy /= xLen; xz /= xLen;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1,
    ]);
  }

  function compileProgram(gl, vsSrc, fsSrc) {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || "Shader compile error");
      }
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || "Program link error");
    }
    return prog;
  }

  function buildRodGeometry(halfSpan = 2.6, y = 1.055, z = 0.0, radius = 0.024, segs = 16, slices = 24) {
    const pos = [];
    const norm = [];
    const idx = [];
    for (let s = 0; s <= slices; s++) {
      const x = -halfSpan + (s / slices) * (halfSpan * 2);
      for (let g = 0; g <= segs; g++) {
        const a = (g / segs) * Math.PI * 2;
        const ny = Math.cos(a);
        const nz = Math.sin(a);
        pos.push(x, y + ny * radius, z + nz * radius);
        norm.push(0, ny, nz);
      }
    }
    const stride = segs + 1;
    for (let s = 0; s < slices; s++) {
      for (let g = 0; g < segs; g++) {
        const i0 = s * stride + g;
        const i1 = i0 + stride;
        idx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
      }
    }
    return {
      pos: new Float32Array(pos),
      norm: new Float32Array(norm),
      idx: new Uint16Array(idx),
    };
  }

  function buildDefaultBackdropCanvas() {
    const c = document.createElement("canvas");
    c.width = 1600;
    c.height = 1000;
    const ctx = c.getContext("2d");

    const grad = ctx.createRadialGradient(800, 440, 40, 800, 500, 920);
    grad.addColorStop(0, "#232d4f");
    grad.addColorStop(0.45, "#0e1326");
    grad.addColorStop(1, "#05070e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle reflective theater floor gradient
    const floor = ctx.createLinearGradient(0, 740, 0, 1000);
    floor.addColorStop(0, "rgba(10, 14, 26, 0)");
    floor.addColorStop(0.35, "rgba(245, 200, 120, 0.08)");
    floor.addColorStop(1, "rgba(4, 6, 12, 0.92)");
    ctx.fillStyle = floor;
    ctx.fillRect(0, 740, 1600, 260);

    ctx.strokeStyle = "rgba(255, 224, 160, 0.14)";
    ctx.lineWidth = 1.5;
    for (let r = 160; r <= 560; r += 90) {
      ctx.beginPath();
      ctx.arc(800, 500, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "#f5d796";
    ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("CHARLIE SHEEN BRDF · HDR BLOOM · OPTICAL MOTION SENSING", 800, 392);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 84px Georgia, 'Times New Roman', serif";
    ctx.fillText("Behind the Velvet", 800, 490);

    ctx.fillStyle = "rgba(226, 232, 240, 0.78)";
    ctx.font = "400 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText("Click anywhere or press Space to toggle · Move fast to ripple · Drag to part", 800, 550);

    return c;
  }

  class CurtainApp {
    constructor() {
      this.canvas = document.getElementById("glCanvas");
      this.gl = this.canvas.getContext("webgl2", { antialias: false, alpha: false });
      if (!this.gl) {
        document.getElementById("fallbackBanner").hidden = false;
        return;
      }

      this.extFloat = this.gl.getExtension("EXT_color_buffer_float");
      this.extFloatLinear = this.gl.getExtension("OES_texture_float_linear");

      this.reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.params = {
        theme: "crimson",
        motionScale: 1.15,
        wind: 0.42,
        damping: 0.35,
        springStiffness: 28.0,
        springDamping: 8.6,
        iterations: 4,
        autoRevealOnWave: true,
        reducedMotion: this.reducedQuery.matches,
      };
      this.reducedQuery.addEventListener("change", (e) => {
        this.params.reducedMotion = e.matches;
      });

      this.sim = new global.CurtainSimulation(72, 48);
      this.sensor = new global.MotionSensor(this.canvas);
      this.sensor.onClick = () => {
        this.sim.toggle();
        this.syncOpenLabel();
      };
      this.sensor.onDragDelta = (delta) => {
        this.sim.setTarget(this.sim.targetOpen + delta);
        this.syncOpenLabel();
      };

      this.fbos = null;
      this.initGL();
      this.bindUI();
      this.resize();
      window.addEventListener("resize", () => this.resize());

      this.lastTime = performance.now();
      this.fpsFrames = 0;
      this.fpsClock = this.lastTime;
      this.fpsDisplay = document.getElementById("hudFps");
      this.energyFill = document.getElementById("hudEnergyFill");
      this.openDisplay = document.getElementById("hudOpen");
      this.senseDisplay = document.getElementById("hudSense");
      this.clickHint = document.getElementById("clickHint");

      requestAnimationFrame((now) => this.frame(now));
    }

    initGL() {
      const { gl } = this;
      const S = global.CurtainShaders;

      this.stageProg = compileProgram(gl, S.STAGE_VS, S.STAGE_FS);
      this.curtainProg = compileProgram(gl, S.CURTAIN_VS, S.CURTAIN_FS);
      this.rodProg = compileProgram(gl, S.ROD_VS, S.ROD_FS);
      this.prefilterProg = compileProgram(gl, S.QUAD_VS, S.BLOOM_PREFILTER_FS);
      this.downProg = compileProgram(gl, S.QUAD_VS, S.BLOOM_DOWN_FS);
      this.upProg = compileProgram(gl, S.QUAD_VS, S.BLOOM_UP_FS);
      this.compProg = compileProgram(gl, S.QUAD_VS, S.COMPOSITE_FS);

      // Fullscreen quad VAO
      this.quadVao = gl.createVertexArray();
      gl.bindVertexArray(this.quadVao);
      const quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      // 3D Brass Rod VAO
      const rod = buildRodGeometry();
      this.rodVao = gl.createVertexArray();
      gl.bindVertexArray(this.rodVao);
      const rPos = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, rPos);
      gl.bufferData(gl.ARRAY_BUFFER, rod.pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

      const rNorm = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, rNorm);
      gl.bufferData(gl.ARRAY_BUFFER, rod.norm, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

      const rIdx = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, rIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, rod.idx, gl.STATIC_DRAW);
      this.rodCount = rod.idx.length;

      // Backdrop texture
      this.backdropTex = gl.createTexture();
      const defCanvas = buildDefaultBackdropCanvas();
      this.uploadBackdrop(defCanvas, defCanvas.width, defCanvas.height);

      // Curtain panels
      this.leftBuffers = this.createPanelBuffers(this.sim.left);
      this.rightBuffers = this.createPanelBuffers(this.sim.right);
    }

    createFBO(w, h, withDepth = false) {
      const { gl } = this;
      const useFloat = Boolean(this.extFloat);
      const internalFmt = useFloat ? gl.RGBA16F : gl.RGBA8;
      const type = useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, gl.RGBA, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

      let depth = null;
      if (withDepth) {
        depth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, depth, w, h };
    }

    rebuildFBOs(w, h) {
      const { gl } = this;
      const destroy = (target) => {
        if (!target) return;
        gl.deleteFramebuffer(target.fbo);
        gl.deleteTexture(target.tex);
        if (target.depth) gl.deleteRenderbuffer(target.depth);
      };
      if (this.fbos) {
        destroy(this.fbos.scene);
        destroy(this.fbos.prefilter);
        this.fbos.mips.forEach(destroy);
      }

      const scene = this.createFBO(w, h, true);
      const pw = Math.max(2, Math.floor(w / 2));
      const ph = Math.max(2, Math.floor(h / 2));
      const prefilter = this.createFBO(pw, ph, false);
      const mips = [];
      let mw = pw, mh = ph;
      for (let i = 0; i < 4; i++) {
        mw = Math.max(2, Math.floor(mw / 2));
        mh = Math.max(2, Math.floor(mh / 2));
        mips.push(this.createFBO(mw, mh, false));
      }
      this.fbos = { scene, prefilter, mips };
    }

    uploadBackdrop(source, width, height) {
      const { gl } = this;
      this.texWidth = width;
      this.texHeight = height;
      gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    }

    createPanelBuffers(panel) {
      const { gl } = this;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, panel.pos, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, panel.normals, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

      const uvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, panel.uvs, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

      const spdBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, spdBuf);
      gl.bufferData(gl.ARRAY_BUFFER, panel.speed, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);

      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, panel.indices, gl.STATIC_DRAW);

      return { vao, posBuf, normBuf, spdBuf, count: panel.indices.length };
    }

    drawPanel(panel, gpu) {
      const { gl, curtainProg } = this;
      gl.bindVertexArray(gpu.vao);

      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, panel.pos);

      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.normBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, panel.normals);

      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.spdBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, panel.speed);

      gl.uniform1f(gl.getUniformLocation(curtainProg, "uSide"), panel.side);
      gl.drawElements(gl.TRIANGLES, gpu.count, gl.UNSIGNED_SHORT, 0);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.floor(window.innerWidth * dpr));
      const h = Math.max(2, Math.floor(window.innerHeight * dpr));
      this.canvas.width = w;
      this.canvas.height = h;
      this.rebuildFBOs(w, h);
    }

    frame(now) {
      const dt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const timeSec = now / 1000;

      const aspect = this.canvas.width / Math.max(1, this.canvas.height);
      this.sensor.update(dt, this.params.motionScale);
      this.sim.update(dt, timeSec, this.params, this.sensor, aspect);

      const { gl, fbos } = this;
      const energy = this.sensor.getTotalEnergy();

      // Subtle camera parallax matching Blender perspective
      const camPos = [(this.sensor.x - 0.5) * 0.14, (0.5 - this.sensor.y) * 0.08, 3.05];
      const proj = mat4Perspective((38 * Math.PI) / 180, aspect, 0.1, 20.0);
      const view = mat4LookAt(camPos, [0, 0, 0], [0, 1, 0]);

      // ------------------------------------------------------------------
      // PASS 1: Linear HDR 3D Scene FBO
      // ------------------------------------------------------------------
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.scene.fbo);
      gl.viewport(0, 0, fbos.scene.w, fbos.scene.h);
      gl.clearColor(0.01, 0.01, 0.018, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // 1A. Stage Layer
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(this.stageProg);
      gl.bindVertexArray(this.quadVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
      gl.uniform1i(gl.getUniformLocation(this.stageProg, "uBackdropTex"), 0);
      gl.uniform2f(gl.getUniformLocation(this.stageProg, "uResolution"), fbos.scene.w, fbos.scene.h);
      gl.uniform2f(gl.getUniformLocation(this.stageProg, "uTexResolution"), this.texWidth, this.texHeight);
      gl.uniform2f(gl.getUniformLocation(this.stageProg, "uCursor"), this.sensor.x, this.sensor.y);
      gl.uniform1f(gl.getUniformLocation(this.stageProg, "uOpen"), this.sim.open);
      gl.uniform1f(gl.getUniformLocation(this.stageProg, "uMotionEnergy"), energy);
      gl.uniform1f(gl.getUniformLocation(this.stageProg, "uTime"), timeSec);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 1B. 3D Brass Curtain Rod
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.rodProg);
      gl.bindVertexArray(this.rodVao);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.rodProg, "uProj"), false, proj);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.rodProg, "uView"), false, view);
      gl.uniform3fv(gl.getUniformLocation(this.rodProg, "uCameraPos"), camPos);
      gl.uniform2f(gl.getUniformLocation(this.rodProg, "uCursor"), this.sensor.x, this.sensor.y);
      gl.drawElements(gl.TRIANGLES, this.rodCount, gl.UNSIGNED_SHORT, 0);

      // 1C. Left & Right Velvet Panels (Charlie Sheen BRDF)
      const pal = THEMES[this.params.theme];
      gl.useProgram(this.curtainProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.curtainProg, "uProj"), false, proj);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.curtainProg, "uView"), false, view);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uBaseColor"), pal.base);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uSheenColor"), pal.sheen);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uRimAccent"), pal.rim);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uCameraPos"), camPos);
      gl.uniform2f(gl.getUniformLocation(this.curtainProg, "uCursor"), this.sensor.x, this.sensor.y);
      gl.uniform1f(gl.getUniformLocation(this.curtainProg, "uMotionEnergy"), energy);
      gl.uniform1f(gl.getUniformLocation(this.curtainProg, "uTime"), timeSec);

      this.drawPanel(this.sim.left, this.leftBuffers);
      this.drawPanel(this.sim.right, this.rightBuffers);

      // ------------------------------------------------------------------
      // PASS 2: Dual Kawase Bloom Prefilter -> Downsample -> Upsample
      // ------------------------------------------------------------------
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.quadVao);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.prefilter.fbo);
      gl.viewport(0, 0, fbos.prefilter.w, fbos.prefilter.h);
      gl.useProgram(this.prefilterProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fbos.scene.tex);
      gl.uniform1i(gl.getUniformLocation(this.prefilterProg, "uTex"), 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.useProgram(this.downProg);
      let prevTex = fbos.prefilter.tex;
      let prevW = fbos.prefilter.w;
      let prevH = fbos.prefilter.h;
      for (let i = 0; i < fbos.mips.length; i++) {
        const mip = fbos.mips[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, mip.fbo);
        gl.viewport(0, 0, mip.w, mip.h);
        gl.bindTexture(gl.TEXTURE_2D, prevTex);
        gl.uniform1i(gl.getUniformLocation(this.downProg, "uTex"), 0);
        gl.uniform2f(gl.getUniformLocation(this.downProg, "uTexelSize"), 1 / prevW, 1 / prevH);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        prevTex = mip.tex;
        prevW = mip.w;
        prevH = mip.h;
      }

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.upProg);
      for (let i = fbos.mips.length - 1; i > 0; i--) {
        const src = fbos.mips[i];
        const dst = fbos.mips[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform1i(gl.getUniformLocation(this.upProg, "uTex"), 0);
        gl.uniform2f(gl.getUniformLocation(this.upProg, "uTexelSize"), 1 / src.w, 1 / src.h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.prefilter.fbo);
      gl.viewport(0, 0, fbos.prefilter.w, fbos.prefilter.h);
      gl.bindTexture(gl.TEXTURE_2D, fbos.mips[0].tex);
      gl.uniform1i(gl.getUniformLocation(this.upProg, "uTex"), 0);
      gl.uniform2f(gl.getUniformLocation(this.upProg, "uTexelSize"), 1 / fbos.mips[0].w, 1 / fbos.mips[0].h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);

      // ------------------------------------------------------------------
      // PASS 3: ACES Filmic Composite + Volumetric God Rays to Screen
      // ------------------------------------------------------------------
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(this.compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fbos.scene.tex);
      gl.uniform1i(gl.getUniformLocation(this.compProg, "uSceneTex"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fbos.prefilter.tex);
      gl.uniform1i(gl.getUniformLocation(this.compProg, "uBloomTex"), 1);
      gl.uniform1f(gl.getUniformLocation(this.compProg, "uOpen"), this.sim.open);
      gl.uniform1f(gl.getUniformLocation(this.compProg, "uMotionEnergy"), energy);
      gl.uniform2f(gl.getUniformLocation(this.compProg, "uResolution"), this.canvas.width, this.canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Telemetry HUD
      this.fpsFrames++;
      if (now - this.fpsClock >= 400) {
        const fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsClock));
        if (this.fpsDisplay) this.fpsDisplay.textContent = `${fps} FPS`;
        this.fpsFrames = 0;
        this.fpsClock = now;
      }
      if (this.energyFill) this.energyFill.style.width = `${Math.round(energy * 100)}%`;
      const openPct = Math.round(Math.max(0, Math.min(1, this.sim.open)) * 100);
      if (this.openDisplay) this.openDisplay.textContent = `${openPct}%`;
      if (this.clickHint) this.clickHint.classList.toggle("is-hidden", openPct > 5);

      requestAnimationFrame((t) => this.frame(t));
    }

    syncOpenLabel() {
      const btn = document.getElementById("toggleReveal");
      if (btn) btn.textContent = this.sim.targetOpen > 0.5 ? "Close Curtain (Space)" : "Part Curtain (Space)";
    }

    bindUI() {
      const toggleBtn = document.getElementById("toggleReveal");
      toggleBtn.onclick = () => {
        this.sim.toggle();
        this.syncOpenLabel();
      };

      window.addEventListener("keydown", (e) => {
        if (e.code === "Space" && e.target === document.body) {
          e.preventDefault();
          this.sim.toggle();
          this.syncOpenLabel();
        }
      });

      document.getElementById("themeSelect").onchange = (e) => {
        this.params.theme = e.target.value;
      };

      document.getElementById("motionScaleSlider").oninput = (e) => {
        this.params.motionScale = Number(e.target.value);
        document.getElementById("motionScaleVal").textContent = `${this.params.motionScale.toFixed(2)}×`;
      };

      document.getElementById("windSlider").oninput = (e) => {
        this.params.wind = Number(e.target.value);
        document.getElementById("windVal").textContent = `${Math.round(this.params.wind * 100)}%`;
      };

      const camBtn = document.getElementById("toggleCam");
      const camBox = document.getElementById("camPreviewBox");
      const camCanvas = document.getElementById("camPreview");
      camBtn.onclick = async () => {
        if (!this.sensor.camEnabled) {
          try {
            await this.sensor.enableWebcam(camCanvas);
            camBtn.textContent = "Stop Optical Cam";
            camBtn.classList.add("active");
            camBox.hidden = false;
            this.senseDisplay.textContent = "Cursor + Optical Cam";
          } catch (err) {
            alert("Camera permission denied or unavailable: " + err.message);
          }
        } else {
          this.sensor.disableWebcam();
          camBtn.textContent = "Enable Optical Cam";
          camBtn.classList.remove("active");
          camBox.hidden = true;
          this.senseDisplay.textContent = "Cursor Velocity";
        }
      };

      const handleStageFile = (file) => {
        if (!file || !file.type.startsWith("image/")) return;
        const img = new Image();
        img.onload = () => {
          this.uploadBackdrop(img, img.naturalWidth, img.naturalHeight);
          if (this.sim.targetOpen < 0.25) {
            this.sim.setTarget(0.85);
            this.syncOpenLabel();
          }
        };
        img.src = URL.createObjectURL(file);
      };

      document.getElementById("backdropInput").onchange = (e) => handleStageFile(e.target.files[0]);
      window.addEventListener("dragover", (e) => e.preventDefault());
      window.addEventListener("drop", (e) => {
        e.preventDefault();
        if (e.dataTransfer?.files?.length) handleStageFile(e.dataTransfer.files[0]);
      });

      const panelToggle = document.getElementById("collapseControls");
      const drawer = document.getElementById("controlBody");
      panelToggle.onclick = () => {
        drawer.hidden = !drawer.hidden;
        panelToggle.textContent = drawer.hidden ? "Controls ▴" : "Controls ▾";
      };
    }
  }

  window.addEventListener("DOMContentLoaded", () => new CurtainApp());
})(window);
