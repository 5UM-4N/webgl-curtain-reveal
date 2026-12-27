/**
 * Hybrid Motion Sensor:
 * 1) Pointer / Cursor Velocity Field (normalized coordinates, exponential smoothing,
 *    kinetic speed scaling, and click/touch drag-to-part tracking).
 * 2) Optional Webcam Optical Flow & Temporal Frame Differencing:
 *    compares Frame N vs Frame N-1 to compute directional motion impulses (fx, fy, mag)
 *    100% locally in-browser with zero network transfers.
 */
(function (global) {
  "use strict";

  class MotionSensor {
    constructor(targetEl) {
      this.targetEl = targetEl;
      this.x = 0.5;
      this.y = 0.5;
      this.rawX = 0.5;
      this.rawY = 0.5;
      this.vx = 0;
      this.vy = 0;
      this.speed = 0;
      this.active = false;
      this.dragging = false;
      this.onDragDelta = null;
      this.onClick = null;

      // Webcam motion-sensing state
      this.camEnabled = false;
      this.camStream = null;
      this.camVideo = document.createElement("video");
      this.camVideo.playsInline = true;
      this.camVideo.muted = true;

      this.camCols = 32;
      this.camRows = 24;
      this.camCanvas = document.createElement("canvas");
      this.camCanvas.width = this.camCols;
      this.camCanvas.height = this.camRows;
      this.camCtx = this.camCanvas.getContext("2d", { willReadFrequently: true });
      this.prevLuma = null;
      this.camGrid = new Float32Array(this.camCols * this.camRows * 3);
      this.camEnergy = 0;
      this.previewCanvas = null;

      this.bindPointer();
    }

    bindPointer() {
      const toNorm = (e) => {
        const rect = this.targetEl.getBoundingClientRect();
        return {
          x: Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))),
          y: Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height))),
        };
      };

      let lastDragX = 0.5;
      let downClientX = 0;
      let downClientY = 0;
      let didDrag = false;
      this.targetEl.addEventListener("pointerenter", (e) => {
        const p = toNorm(e);
        this.rawX = p.x;
        this.rawY = p.y;
        this.x = p.x;
        this.y = p.y;
        this.active = true;
      });

      this.targetEl.addEventListener("pointermove", (e) => {
        const p = toNorm(e);
        this.rawX = p.x;
        this.rawY = p.y;
        this.active = true;
        if (this.dragging) {
          if (!didDrag && Math.hypot(e.clientX - downClientX, e.clientY - downClientY) > 7) {
            didDrag = true;
          }
          if (didDrag && this.onDragDelta) {
            const dx = p.x - lastDragX;
            // Dragging outward from center opens; inward closes
            const outward = p.x < 0.5 ? -dx : dx;
            this.onDragDelta(outward * 2.2);
          }
          lastDragX = p.x;
        }
      });

      this.targetEl.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        const p = toNorm(e);
        this.rawX = p.x;
        this.rawY = p.y;
        this.dragging = true;
        this.active = true;
        didDrag = false;
        downClientX = e.clientX;
        downClientY = e.clientY;
        lastDragX = p.x;
        if (this.targetEl.setPointerCapture) {
          try { this.targetEl.setPointerCapture(e.pointerId); } catch (_) {}
        }
      });

      this.targetEl.addEventListener("pointerup", (e) => {
        const wasClick = this.dragging && !didDrag;
        this.dragging = false;
        didDrag = false;
        if (wasClick && this.onClick) {
          this.onClick(toNorm(e));
        }
      });
      this.targetEl.addEventListener("pointercancel", () => {
        this.dragging = false;
        didDrag = false;
      });
      this.targetEl.addEventListener("pointerleave", () => {
        if (!this.dragging) {
          this.active = false;
        }
      });
    }

    async enableWebcam(previewCanvas = null) {
      this.previewCanvas = previewCanvas;
      if (this.camEnabled) return true;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Camera API unavailable in this browser/context.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: "user" },
        audio: false,
      });
      this.camStream = stream;
      this.camVideo.srcObject = stream;
      await this.camVideo.play();
      this.prevLuma = null;
      this.camEnabled = true;
      return true;
    }

    disableWebcam() {
      this.camEnabled = false;
      this.camEnergy = 0;
      this.camGrid.fill(0);
      if (this.camStream) {
        this.camStream.getTracks().forEach((t) => t.stop());
        this.camStream = null;
      }
      this.camVideo.srcObject = null;
    }

    update(dt, sensitivity = 1.0) {
      const safeDt = Math.max(dt, 1 / 120);
      const prevX = this.x;
      const prevY = this.y;

      // Smooth pointer tracking (frame-rate independent)
      const smooth = 1 - Math.exp(-26 * safeDt);
      this.x += (this.rawX - this.x) * smooth;
      this.y += (this.rawY - this.y) * smooth;

      const instVx = (this.x - prevX) / safeDt;
      const instVy = (this.y - prevY) / safeDt;
      const velSmooth = 1 - Math.exp(-16 * safeDt);
      this.vx += (instVx - this.vx) * velSmooth;
      this.vy += (instVy - this.vy) * velSmooth;

      const rawSpeed = Math.hypot(this.vx, this.vy) * sensitivity;
      const decay = 1 - Math.exp(-10 * safeDt);
      this.speed += (Math.min(4.0, rawSpeed) - this.speed) * decay;

      if (this.camEnabled && this.camVideo.readyState >= 2) {
        this.processWebcamFrame(sensitivity);
      }
    }

    processWebcamFrame(sensitivity) {
      const { camCols: W, camRows: H, camCtx, camVideo } = this;
      // Mirror horizontally so moving your right hand moves the right side naturally
      camCtx.save();
      camCtx.translate(W, 0);
      camCtx.scale(-1, 1);
      camCtx.drawImage(camVideo, 0, 0, W, H);
      camCtx.restore();

      const rgba = camCtx.getImageData(0, 0, W, H).data;
      const luma = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) {
        const p = i * 4;
        luma[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) / 255;
      }

      if (!this.prevLuma) {
        this.prevLuma = luma;
        return;
      }

      let energySum = 0;
      let pCtx = null;
      let pImg = null;
      if (this.previewCanvas) {
        this.previewCanvas.width = W;
        this.previewCanvas.height = H;
        pCtx = this.previewCanvas.getContext("2d");
        pImg = pCtx.createImageData(W, H);
      }

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const dtLuma = Math.abs(luma[i] - this.prevLuma[i]);
          const mag = dtLuma > 0.055 ? Math.min(1.0, (dtLuma - 0.055) * 4.5 * sensitivity) : 0;

          // Spatial gradient optical-flow proxy around current frame
          const xm = Math.max(0, x - 1);
          const xp = Math.min(W - 1, x + 1);
          const ym = Math.max(0, y - 1);
          const yp = Math.min(H - 1, y + 1);
          const gx = (luma[y * W + xp] - luma[y * W + xm]) * 2.5;
          const gy = (luma[yp * W + x] - luma[ym * W + x]) * 2.5;
          const temporalSign = luma[i] - this.prevLuma[i] >= 0 ? 1 : -1;

          const cell = i * 3;
          // Blend smoothly with prior frame motion grid
          const fx = gx * temporalSign * mag;
          const fy = gy * temporalSign * mag;
          this.camGrid[cell] = this.camGrid[cell] * 0.65 + fx * 0.35;
          this.camGrid[cell + 1] = this.camGrid[cell + 1] * 0.65 + fy * 0.35;
          this.camGrid[cell + 2] = this.camGrid[cell + 2] * 0.72 + mag * 0.28;
          energySum += mag;

          if (pImg) {
            const p4 = i * 4;
            const b = Math.floor(luma[i] * 70);
            pImg.data[p4] = Math.min(255, b + Math.floor(mag * 210));
            pImg.data[p4 + 1] = Math.min(255, b + Math.floor(Math.abs(fx) * 255 + mag * 90));
            pImg.data[p4 + 2] = Math.min(255, b + Math.floor(mag * 255));
            pImg.data[p4 + 3] = 255;
          }
        }
      }

      if (pCtx && pImg) pCtx.putImageData(pImg, 0, 0);
      this.prevLuma = luma;
      this.camEnergy = Math.min(1.0, (energySum / (W * H)) * 8.5);
    }

    getTotalEnergy() {
      return Math.min(1.0, Math.max(this.speed * 0.38, this.camEnergy));
    }
  }

  global.MotionSensor = MotionSensor;
})(window);
