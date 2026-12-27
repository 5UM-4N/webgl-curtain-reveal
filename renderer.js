/**
 * WebGL2 Renderer + Procedural Showcase Stage + Interactive HUD Orchestration.
 */
(function (global) {
  "use strict";

  const THEMES = {
    crimson: {
      base: [0.46, 0.03, 0.09],
      sheen: [0.95, 0.34, 0.38],
      rim: [0.96, 0.78, 0.42],
    },
    indigo: {
      base: [0.06, 0.09, 0.34],
      sheen: [0.38, 0.54, 0.98],
      rim: [0.76, 0.88, 1.0],
    },
    emerald: {
      base: [0.02, 0.24, 0.18],
      sheen: [0.24, 0.82, 0.62],
      rim: [0.92, 0.84, 0.52],
    },
    obsidian: {
      base: [0.06, 0.06, 0.08],
      sheen: [0.42, 0.44, 0.52],
      rim: [0.95, 0.78, 0.42],
    },
    pearl: {
      base: [0.44, 0.43, 0.48],
      sheen: [0.95, 0.96, 1.0],
      rim: [0.64, 0.84, 1.0],
    },
  };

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

  /**
   * Generates a crisp editorial stage showcase canvas as the default reveal layer
   * when no custom image/photo is uploaded yet.
   */
  function buildDefaultBackdropCanvas() {
    const c = document.createElement("canvas");
    c.width = 1600;
    c.height = 1000;
    const ctx = c.getContext("2d");

    // Deep luminous radial backdrop
    const grad = ctx.createRadialGradient(800, 440, 40, 800, 500, 920);
    grad.addColorStop(0, "#1d2642");
    grad.addColorStop(0.45, "#0d1222");
    grad.addColorStop(1, "#05070e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle geometric orbital rings
    ctx.strokeStyle = "rgba(255, 224, 160, 0.14)";
    ctx.lineWidth = 1.5;
    for (let r = 160; r <= 560; r += 90) {
      ctx.beginPath();
      ctx.arc(800, 500, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Precision grid ticks
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    for (let x = 100; x < 1600; x += 100) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 1000);
      ctx.stroke();
    }

    // Warm golden ambient flare
    const flare = ctx.createRadialGradient(800, 470, 10, 800, 470, 400);
    flare.addColorStop(0, "rgba(245, 200, 120, 0.24)");
    flare.addColorStop(1, "rgba(245, 200, 120, 0)");
    ctx.fillStyle = flare;
    ctx.fillRect(0, 0, 1600, 1000);

    // Editorial Stage Typography
    ctx.textAlign = "center";
    ctx.fillStyle = "#f5d796";
    ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("STAGE REVEAL · VERLET CLOTH · OPTICAL MOTION SENSING", 800, 392);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 84px Georgia, 'Times New Roman', serif";
    ctx.fillText("Behind the Velvet", 800, 490);

    ctx.fillStyle = "rgba(226, 232, 240, 0.78)";
    ctx.font = "400 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText("Move cursor fast to ripple · Click & drag to part · Drop any photo to replace stage", 800, 550);

    return c;
  }

  class CurtainApp {
    constructor() {
      this.canvas = document.getElementById("glCanvas");
      this.gl = this.canvas.getContext("webgl2", { antialias: true, alpha: false });
      if (!this.gl) {
        document.getElementById("fallbackBanner").hidden = false;
        return;
      }

      this.reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.params = {
        theme: "crimson",
        motionScale: 1.15,
        wind: 0.42,
        damping: 0.35,
        springStiffness: 30.0,
        springDamping: 8.6,
        iterations: 4,
        autoRevealOnWave: true,
        reducedMotion: this.reducedQuery.matches,
      };
      this.reducedQuery.addEventListener("change", (e) => {
        this.params.reducedMotion = e.matches;
      });

      this.sim = new global.CurtainSimulation(44, 28);
      this.sensor = new global.MotionSensor(this.canvas);
      this.sensor.onDragDelta = (delta) => {
        this.sim.setTarget(this.sim.targetOpen + delta);
        this.syncOpenLabel();
      };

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

      requestAnimationFrame((now) => this.frame(now));
    }

    initGL() {
      const { gl } = this;
      const { STAGE_VS, STAGE_FS, CURTAIN_VS, CURTAIN_FS } = global.CurtainShaders;

      this.stageProg = compileProgram(gl, STAGE_VS, STAGE_FS);
      this.curtainProg = compileProgram(gl, CURTAIN_VS, CURTAIN_FS);

      // Stage quad VAO
      this.stageVao = gl.createVertexArray();
      gl.bindVertexArray(this.stageVao);
      const quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      // Backdrop texture
      this.backdropTex = gl.createTexture();
      const defCanvas = buildDefaultBackdropCanvas();
      this.uploadBackdrop(defCanvas, defCanvas.width, defCanvas.height);

      // Create panel GPU buffers
      this.leftBuffers = this.createPanelBuffers(this.sim.left);
      this.rightBuffers = this.createPanelBuffers(this.sim.right);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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
      const w = Math.floor(window.innerWidth * dpr);
      const h = Math.floor(window.innerHeight * dpr);
      this.canvas.width = w;
      this.canvas.height = h;
      this.gl.viewport(0, 0, w, h);
    }

    frame(now) {
      const dt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const timeSec = now / 1000;

      this.sensor.update(dt, this.params.motionScale);
      this.sim.update(dt, timeSec, this.params, this.sensor);

      const { gl } = this;
      const energy = this.sensor.getTotalEnergy();

      gl.clearColor(0.02, 0.02, 0.04, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // 1) Draw Stage Backdrop Layer
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.stageProg);
      gl.bindVertexArray(this.stageVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
      gl.uniform1i(gl.getUniformLocation(this.stageProg, "uBackdropTex"), 0);
      gl.uniform2f(gl.getUniformLocation(this.stageProg, "uResolution"), this.canvas.width, this.canvas.height);
      gl.uniform2f(gl.getUniformLocation(this.stageProg, "uTexResolution"), this.texWidth, this.texHeight);
      gl.uniform2f(gl.getUniformLocation(this.stageProg, "uCursor"), this.sensor.x, this.sensor.y);
      gl.uniform1f(gl.getUniformLocation(this.stageProg, "uOpen"), this.sim.open);
      gl.uniform1f(gl.getUniformLocation(this.stageProg, "uMotionEnergy"), energy);
      gl.uniform1f(gl.getUniformLocation(this.stageProg, "uTime"), timeSec);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 2) Draw Left & Right Velvet Curtain Panels
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const pal = THEMES[this.params.theme];
      gl.useProgram(this.curtainProg);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uBaseColor"), pal.base);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uSheenColor"), pal.sheen);
      gl.uniform3fv(gl.getUniformLocation(this.curtainProg, "uRimAccent"), pal.rim);
      gl.uniform2f(gl.getUniformLocation(this.curtainProg, "uCursor"), this.sensor.x, this.sensor.y);
      gl.uniform1f(gl.getUniformLocation(this.curtainProg, "uMotionEnergy"), energy);
      gl.uniform1f(gl.getUniformLocation(this.curtainProg, "uTime"), timeSec);

      this.drawPanel(this.sim.left, this.leftBuffers);
      this.drawPanel(this.sim.right, this.rightBuffers);

      // Update lightweight telemetry HUD
      this.fpsFrames++;
      if (now - this.fpsClock >= 400) {
        const fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsClock));
        if (this.fpsDisplay) this.fpsDisplay.textContent = `${fps} FPS`;
        this.fpsFrames = 0;
        this.fpsClock = now;
      }
      if (this.energyFill) this.energyFill.style.width = `${Math.round(energy * 100)}%`;
      if (this.openDisplay) this.openDisplay.textContent = `${Math.round(Math.max(0, Math.min(1, this.sim.open)) * 100)}%`;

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

      const themeSelect = document.getElementById("themeSelect");
      themeSelect.onchange = (e) => {
        this.params.theme = e.target.value;
      };

      const scaleSlider = document.getElementById("motionScaleSlider");
      scaleSlider.oninput = (e) => {
        this.params.motionScale = Number(e.target.value);
        document.getElementById("motionScaleVal").textContent = `${this.params.motionScale.toFixed(2)}×`;
      };

      const windSlider = document.getElementById("windSlider");
      windSlider.oninput = (e) => {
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
