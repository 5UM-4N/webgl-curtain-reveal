/**
 * Dual-panel Verlet cloth simulation for interactive WebGL curtain reveal.
 * Top edge pins glide smoothly along an interruptible spring track while
 * internal vertices react to gravity, structural/shear springs, ambient sway,
 * cursor velocity fields, and optional webcam optical-flow impulses.
 */
(function (global) {
  "use strict";

  class CurtainPanel {
    constructor(side, cols, rows) {
      this.side = side; // -1 = left, +1 = right
      this.cols = cols;
      this.rows = rows;
      this.count = cols * rows;

      this.pos = new Float32Array(this.count * 3);
      this.prev = new Float32Array(this.count * 3);
      this.restX = new Float32Array(this.count);
      this.restY = new Float32Array(this.count);
      this.speed = new Float32Array(this.count);
      this.normals = new Float32Array(this.count * 3);
      this.uvs = new Float32Array(this.count * 2);

      const indices = [];
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const i0 = r * cols + c;
          const i1 = i0 + 1;
          const i2 = (r + 1) * cols + c;
          const i3 = i2 + 1;
          indices.push(i0, i2, i1, i1, i2, i3);
        }
      }
      this.indices = new Uint16Array(indices);

      this.constraints = [];
      this.resetPositions();
      this.buildConstraints();
    }

    resetPositions() {
      const { cols, rows, side } = this;
      const startX = side < 0 ? -1.06 : -0.055;
      const endX = side < 0 ? 0.055 : 1.06;

      for (let r = 0; r < rows; r++) {
        const v = r / (rows - 1);
        const y = 1.04 - v * 2.08;
        for (let c = 0; c < cols; c++) {
          const u = c / (cols - 1);
          const idx = r * cols + c;
          const x = startX + u * (endX - startX);
          // Subtle initial drapery pleats in Z
          const pleat = Math.sin((u * Math.PI * 6) + (side < 0 ? 0 : Math.PI)) * 0.035;

          this.restX[idx] = x;
          this.restY[idx] = y;
          this.pos[idx * 3] = x;
          this.pos[idx * 3 + 1] = y;
          this.pos[idx * 3 + 2] = pleat;
          this.prev[idx * 3] = x;
          this.prev[idx * 3 + 1] = y;
          this.prev[idx * 3 + 2] = pleat;

          this.uvs[idx * 2] = u;
          this.uvs[idx * 2 + 1] = v;
        }
      }
    }

    buildConstraints() {
      const { cols, rows, pos } = this;
      const add = (a, b, stiffness) => {
        const dx = pos[b * 3] - pos[a * 3];
        const dy = pos[b * 3 + 1] - pos[a * 3 + 1];
        const dz = pos[b * 3 + 2] - pos[a * 3 + 2];
        const len = Math.hypot(dx, dy, dz);
        this.constraints.push({ a, b, len, stiffness });
      };

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          if (c < cols - 1) add(i, i + 1, 0.92);
          if (r < rows - 1) add(i, i + cols, 1.0);
          if (r < rows - 1 && c < cols - 1) {
            add(i, i + cols + 1, 0.45);
            add(i + 1, i + cols, 0.45);
          }
          if (c < cols - 2) add(i, i + 2, 0.28);
        }
      }
    }

    step(dt, time, openAmount, params, sensor) {
      const { cols, rows, pos, prev, side } = this;
      const damping = 0.965 - params.damping * 0.025;
      const gravity = -0.34 * dt * dt;
      const reduced = params.reducedMotion;

      // Target gathered rail geometry at top row (r = 0)
      const outerAnchor = side < 0 ? -1.06 : 1.06;
      const gatheredWidth = 0.22; // compressed accordion width when fully parted
      const innerEdge = side < 0
        ? (0.055 * (1 - openAmount) + (outerAnchor + gatheredWidth) * openAmount)
        : (-0.055 * (1 - openAmount) + (outerAnchor - gatheredWidth) * openAmount);

      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const railX = side < 0
          ? (outerAnchor + u * (innerEdge - outerAnchor))
          : (innerEdge + u * (outerAnchor - innerEdge));
        // Deeper accordion folds as curtain gathers open
        const pleatAmp = 0.03 + openAmount * 0.095;
        const railZ = Math.sin(u * Math.PI * 8 + (side < 0 ? 0 : Math.PI * 0.5)) * pleatAmp;

        pos[c * 3] = railX;
        pos[c * 3 + 1] = 1.04;
        pos[c * 3 + 2] = railZ;
        prev[c * 3] = railX;
        prev[c * 3 + 1] = 1.04;
        prev[c * 3 + 2] = railZ;
        this.speed[c] = 0;
      }

      // Free vertices Verlet + force field
      const cursorNdcX = sensor.x * 2 - 1;
      const cursorNdcY = -(sensor.y * 2 - 1);
      const cVelX = sensor.vx;
      const cVelY = -sensor.vy;
      const cSpeed = sensor.speed;
      const radius = 0.42 + Math.min(0.28, cSpeed * 0.08) * params.motionScale;
      const forceGain = params.motionScale * dt * dt * 60;

      for (let r = 1; r < rows; r++) {
        const vNorm = r / (rows - 1);
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const p3 = i * 3;
          const x = pos[p3];
          const y = pos[p3 + 1];
          const z = pos[p3 + 2];

          const vx = (x - prev[p3]) * damping;
          const vy = (y - prev[p3 + 1]) * damping;
          const vz = (z - prev[p3 + 2]) * damping;

          prev[p3] = x;
          prev[p3 + 1] = y;
          prev[p3 + 2] = z;

          let fx = 0;
          let fy = gravity;
          let fz = 0;

          // Subtle ambient airflow unless reduced-motion is active
          if (!reduced && params.wind > 0.001) {
            const w = params.wind * dt * dt * 0.45 * vNorm;
            fx += Math.sin(time * 1.45 + y * 2.8 + x * 1.7) * w * 0.35;
            fz += (Math.sin(time * 1.9 + x * 4.2 + y * 2.1) + Math.cos(time * 0.8 + x * 2.3)) * w;
          }

          // Cursor velocity field force + local push out of plane
          if (sensor.active && !reduced) {
            const dx = x - cursorNdcX;
            const dy = y - cursorNdcY;
            const dist = Math.hypot(dx, dy);
            if (dist < radius) {
              const falloff = Math.pow(1 - dist / radius, 1.8);
              const dragBoost = sensor.dragging ? 2.1 : 1.0;
              fx += cVelX * falloff * forceGain * 0.55 * dragBoost;
              fy += cVelY * falloff * forceGain * 0.32 * dragBoost;
              // Radial parting & Z-billow scaled by cursor speed
              const radialX = dist > 1e-4 ? (dx / dist) : side;
              fx += radialX * falloff * forceGain * (0.012 + cSpeed * 0.045) * dragBoost;
              fz -= falloff * forceGain * (0.032 + cSpeed * 0.11) * dragBoost;
            }
          }

          // Optional Webcam Optical Flow directional impulse
          if (sensor.camEnabled && !reduced && sensor.camGrid) {
            const gx = Math.min(sensor.camCols - 1, Math.max(0, Math.floor(((x + 1) * 0.5) * sensor.camCols)));
            const gy = Math.min(sensor.camRows - 1, Math.max(0, Math.floor(((1 - y) * 0.5) * sensor.camRows)));
            const cell = (gy * sensor.camCols + gx) * 3;
            const mfx = sensor.camGrid[cell];
            const mfy = sensor.camGrid[cell + 1];
            const mmag = sensor.camGrid[cell + 2];
            if (mmag > 0.04) {
              fx += mfx * forceGain * 0.18;
              fy += mfy * forceGain * 0.08;
              fz -= mmag * forceGain * 0.14;
            }
          }

          // Gentle fold pleat restoring spring in Z so open curtain keeps sculptural drapes
          const u = c / (cols - 1);
          const targetZ = Math.sin(u * Math.PI * 8 + (side < 0 ? 0 : Math.PI * 0.5)) * (0.03 + openAmount * 0.09);
          fz += (targetZ - z) * 0.025;

          const nx = x + vx + fx;
          const ny = y + vy + fy;
          const nz = Math.max(-0.55, Math.min(0.45, z + vz + fz));

          pos[p3] = nx;
          pos[p3 + 1] = ny;
          pos[p3 + 2] = nz;
          this.speed[i] = Math.min(1.0, Math.hypot(nx - prev[p3], ny - prev[p3 + 1], nz - prev[p3 + 2]) * 26.0);
        }
      }

      // Distance constraint relaxation
      const iters = params.iterations || 4;
      for (let it = 0; it < iters; it++) {
        for (let k = 0; k < this.constraints.length; k++) {
          const ct = this.constraints[k];
          const a = ct.a;
          const b = ct.b;
          const a3 = a * 3;
          const b3 = b * 3;
          const dx = pos[b3] - pos[a3];
          const dy = pos[b3 + 1] - pos[a3 + 1];
          const dz = pos[b3 + 2] - pos[a3 + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6;
          const diff = ((d - ct.len) / d) * ct.stiffness;

          const pinA = a < cols;
          const pinB = b < cols;
          if (!pinA && !pinB) {
            const h = diff * 0.5;
            pos[a3] += dx * h;
            pos[a3 + 1] += dy * h;
            pos[a3 + 2] += dz * h;
            pos[b3] -= dx * h;
            pos[b3 + 1] -= dy * h;
            pos[b3 + 2] -= dz * h;
          } else if (pinA && !pinB) {
            pos[b3] -= dx * diff;
            pos[b3 + 1] -= dy * diff;
            pos[b3 + 2] -= dz * diff;
          } else if (!pinA && pinB) {
            pos[a3] += dx * diff;
            pos[a3 + 1] += dy * diff;
            pos[a3 + 2] += dz * diff;
          }
        }
      }

      this.computeNormals();
    }

    computeNormals() {
      const { cols, rows, pos, normals, side } = this;
      for (let r = 0; r < rows; r++) {
        const rPrev = Math.max(0, r - 1);
        const rNext = Math.min(rows - 1, r + 1);
        for (let c = 0; c < cols; c++) {
          const cPrev = Math.max(0, c - 1);
          const cNext = Math.min(cols - 1, c + 1);

          const iL = (r * cols + cPrev) * 3;
          const iR = (r * cols + cNext) * 3;
          const iU = (rPrev * cols + c) * 3;
          const iD = (rNext * cols + c) * 3;

          const tx = pos[iR] - pos[iL];
          const ty = pos[iR + 1] - pos[iL + 1];
          const tz = pos[iR + 2] - pos[iL + 2];

          const bx = pos[iU] - pos[iD];
          const by = pos[iU + 1] - pos[iD + 1];
          const bz = pos[iU + 2] - pos[iD + 2];

          let nx = ty * bz - tz * by;
          let ny = tz * bx - tx * bz;
          let nz = tx * by - ty * bx;
          // Ensure normal points forward toward camera (+Z)
          if (nz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          const len = Math.hypot(nx, ny, nz) || 1;
          const i3 = (r * cols + c) * 3;
          normals[i3] = nx / len;
          normals[i3 + 1] = ny / len;
          normals[i3 + 2] = nz / len;
        }
      }
      void side;
    }
  }

  class CurtainSimulation {
    constructor(cols = 44, rows = 28) {
      this.left = new CurtainPanel(-1, cols, rows);
      this.right = new CurtainPanel(1, cols, rows);
      this.open = 0.0;
      this.targetOpen = 0.0;
      this.openVel = 0.0;
    }

    setTarget(openVal) {
      this.targetOpen = Math.min(1, Math.max(0, openVal));
    }

    toggle() {
      this.setTarget(this.targetOpen > 0.5 ? 0.0 : 1.0);
    }

    update(dt, time, params, sensor) {
      const clampedDt = Math.min(dt, 1 / 30);
      if (params.reducedMotion) {
        this.open += (this.targetOpen - this.open) * Math.min(1, clampedDt * 12);
        this.openVel = 0;
      } else {
        // Critically / lightly underdamped spring for tactile interruptible opening/closing
        const stiffness = params.springStiffness || 32.0;
        const springDamp = params.springDamping || 8.8;
        const force = (this.targetOpen - this.open) * stiffness;
        this.openVel += (force - this.openVel * springDamp) * clampedDt;
        this.open = Math.min(1.06, Math.max(-0.04, this.open + this.openVel * clampedDt));
      }

      // If webcam detects sustained strong wave while closed, gently nudge curtain open!
      if (sensor.camEnabled && sensor.camEnergy > 0.35 && params.autoRevealOnWave) {
        this.targetOpen = Math.min(1, this.targetOpen + sensor.camEnergy * clampedDt * 0.55);
      }

      this.left.step(clampedDt, time, this.open, params, sensor);
      this.right.step(clampedDt, time, this.open, params, sensor);
    }
  }

  global.CurtainSimulation = CurtainSimulation;
})(window);
