/**
 * Artifact-free high-resolution dual-panel Verlet cloth simulation (`72 x 48` per half).
 * - Alternating checkerboard triangulation eliminates diagonal shading zigzags.
 * - Rest lengths for BOTH horizontal AND diagonal shear constraints scale cleanly with
 *   gather compression (`hCompress`), eliminating buckling/bow-tie inversions.
 * - Monotonic column guard prevents any vertex from crossing a neighbor under violent swipes.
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
      this.speed = new Float32Array(this.count);
      this.normals = new Float32Array(this.count * 3);
      this.uvs = new Float32Array(this.count * 2);

      // Alternating checkerboard triangulation prevents diagonal shading bands
      const indices = [];
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const i0 = r * cols + c;
          const i1 = i0 + 1;
          const i2 = (r + 1) * cols + c;
          const i3 = i2 + 1;
          if ((r + c) % 2 === 0) {
            indices.push(i0, i2, i1, i1, i2, i3);
          } else {
            indices.push(i0, i2, i3, i0, i3, i1);
          }
        }
      }
      this.indices = new Uint16Array(indices);
      this.constraints = [];

      this.resetPositions();
      this.buildConstraints();
      this.computeNormals();
    }

    // Lush smooth cylindrical drapery folds (keeps curvature gentle so faces never self-clip)
    pleatZ(u, v, openAmount) {
      const freq = Math.PI * 10.0; // 5 clean broad cylindrical pleats per panel
      const phase = this.side < 0 ? 0.0 : Math.PI * 0.5;
      const verticalEnvelope = 0.72 + 0.28 * Math.sin(v * Math.PI * 0.85);
      // Scale depth gently while gathering so ridges never turn concave/cross
      const depth = (0.085 + openAmount * 0.025) * verticalEnvelope;
      return Math.sin(u * freq + phase) * depth;
    }

    resetPositions() {
      const { cols, rows, side } = this;
      const startX = side < 0 ? -1.45 : -0.05;
      const endX = side < 0 ? 0.05 : 1.45;

      for (let r = 0; r < rows; r++) {
        const v = r / (rows - 1);
        const y = 1.05 - v * 2.12;
        for (let c = 0; c < cols; c++) {
          const u = c / (cols - 1);
          const i = r * cols + c;
          const x = startX + u * (endX - startX);
          const z = this.pleatZ(u, v, 0.0) + (side < 0 ? 0.015 : -0.015);

          this.pos[i * 3] = x;
          this.pos[i * 3 + 1] = y;
          this.pos[i * 3 + 2] = z;
          this.prev[i * 3] = x;
          this.prev[i * 3 + 1] = y;
          this.prev[i * 3 + 2] = z;

          this.uvs[i * 2] = u;
          this.uvs[i * 2 + 1] = v;
        }
      }
    }

    buildConstraints() {
      const { cols, rows, pos } = this;
      const add = (a, b, stiffness, kind) => {
        const dx = pos[b * 3] - pos[a * 3];
        const dy = pos[b * 3 + 1] - pos[a * 3 + 1];
        const dz = pos[b * 3 + 2] - pos[a * 3 + 2];
        // Store 2D rest components so shear constraints scale accurately during horizontal gathering
        this.constraints.push({ a, b, dx, dy, dz, len: Math.hypot(dx, dy, dz), stiffness, kind });
      };

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          if (c < cols - 1) add(i, i + 1, 0.85, "horiz");
          if (r < rows - 1) add(i, i + cols, 1.0, "vert");
          if (r < rows - 1 && c < cols - 1) {
            add(i, i + cols + 1, 0.48, "shear");
            add(i + 1, i + cols, 0.48, "shear");
          }
        }
      }
    }

    step(dt, time, openAmount, params, sensor, worldAspect) {
      const { cols, rows, pos, prev, side } = this;
      const damping = 0.96 - params.damping * 0.025;
      const gravity = -0.38 * dt * dt;
      const reduced = params.reducedMotion;

      const halfSpan = 1.08 * worldAspect;
      const outerAnchor = side < 0 ? -halfSpan : halfSpan;
      const gatheredWidth = Math.min(0.56, halfSpan * 0.34);
      const closedEdge = side < 0 ? 0.055 : -0.055;
      const innerEdge = side < 0
        ? (closedEdge * (1 - openAmount) + (outerAnchor + gatheredWidth) * openAmount)
        : (closedEdge * (1 - openAmount) + (outerAnchor - gatheredWidth) * openAmount);

      const currentSpan = side < 0 ? (innerEdge - outerAnchor) : (outerAnchor - innerEdge);
      const baseSpan = side < 0 ? (closedEdge - outerAnchor) : (outerAnchor - closedEdge);
      const hCompress = Math.max(0.24, currentSpan / Math.max(0.1, baseSpan));

      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const railX = side < 0
          ? (outerAnchor + u * (innerEdge - outerAnchor))
          : (innerEdge + u * (outerAnchor - innerEdge));
        const railZ = this.pleatZ(u, 0.0, openAmount) + (side < 0 ? 0.015 : -0.015);

        pos[c * 3] = railX;
        pos[c * 3 + 1] = 1.05;
        pos[c * 3 + 2] = railZ;
        prev[c * 3] = railX;
        prev[c * 3 + 1] = 1.05;
        prev[c * 3 + 2] = railZ;
        this.speed[c] = 0;
      }

      const cursorX = (sensor.x * 2 - 1) * halfSpan;
      const cursorY = -(sensor.y * 2 - 1) * 1.05;
      const cVelX = sensor.vx * halfSpan * 0.55;
      const cVelY = -sensor.vy * 0.55;
      const cSpeed = sensor.speed;
      const radius = (0.48 + Math.min(0.32, cSpeed * 0.09)) * Math.max(0.6, params.motionScale);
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

          if (!reduced && params.wind > 0.001) {
            const w = params.wind * dt * dt * 0.36 * vNorm;
            fx += Math.sin(time * 1.2 + y * 2.4 + x * 1.3) * w * 0.25;
            fz += (Math.sin(time * 1.55 + x * 3.5 + y * 1.8) + Math.cos(time * 0.72 + x * 2.0)) * w;
          }

          if (sensor.active && !reduced) {
            const dx = x - cursorX;
            const dy = y - cursorY;
            const dist = Math.hypot(dx, dy);
            if (dist < radius) {
              const falloff = Math.pow(1 - dist / radius, 2.0);
              const dragBoost = sensor.dragging ? 1.9 : 1.0;
              fx += cVelX * falloff * forceGain * 0.38 * dragBoost;
              fy += cVelY * falloff * forceGain * 0.22 * dragBoost;
              const radialX = dist > 1e-4 ? (dx / dist) : side;
              fx += radialX * falloff * forceGain * (0.012 + cSpeed * 0.036) * dragBoost;
              fz -= falloff * forceGain * (0.036 + cSpeed * 0.10) * dragBoost;
            }
          }

          if (sensor.camEnabled && !reduced && sensor.camGrid) {
            const uScreen = Math.min(0.999, Math.max(0.0, (x / halfSpan + 1) * 0.5));
            const vScreen = Math.min(0.999, Math.max(0.0, (1 - y / 1.05) * 0.5));
            const gx = Math.floor(uScreen * sensor.camCols);
            const gy = Math.floor(vScreen * sensor.camRows);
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

          // Gentle outer curtain hold-back when parted so drapes frame stage edges cleanly
          if (openAmount > 0.15) {
            const holdOut = outerAnchor - side * (0.34 * gatheredWidth);
            fx += (holdOut - x) * 0.0045 * openAmount * (0.35 + 0.65 * vNorm);
          }

          // Smooth Z-pleat restoring force keeps sculptural folds intact
          const u = c / (cols - 1);
          const targetZ = this.pleatZ(u, vNorm, openAmount) + (side < 0 ? 0.015 : -0.015);
          fz += (targetZ - z) * 0.065;

          const nx = x + vx + fx;
          const ny = y + vy + fy;
          const nz = Math.max(-0.35, Math.min(0.35, z + vz + fz));

          pos[p3] = nx;
          pos[p3 + 1] = ny;
          pos[p3 + 2] = nz;
          this.speed[i] = Math.min(1.0, Math.hypot(nx - prev[p3], ny - prev[p3 + 1], nz - prev[p3 + 2]) * 24.0);
        }
      }

      // Relaxation with proportionally scaled rest lengths for ALL horizontal/shear springs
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

          let targetLen = ct.len;
          if (ct.kind === "horiz") {
            targetLen = Math.hypot(ct.dx * hCompress, ct.dy, ct.dz);
          } else if (ct.kind === "shear") {
            targetLen = Math.hypot(ct.dx * hCompress, ct.dy, ct.dz);
          }

          const diff = ((d - targetLen) / d) * ct.stiffness;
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

        // Monotonic column separation guard: guarantees ZERO horizontal fold crossover / polygon inversion
        const minGap = (currentSpan / (cols - 1)) * 0.42;
        for (let r = 1; r < rows; r++) {
          for (let c = 0; c < cols - 1; c++) {
            const iL = (r * cols + c) * 3;
            const iR = iL + 3;
            const gap = pos[iR] - pos[iL];
            if (gap < minGap) {
              const fix = (minGap - gap) * 0.5;
              pos[iL] -= fix;
              pos[iR] += fix;
            }
          }
        }
      }

      this.computeNormals();
    }

    computeNormals() {
      const { cols, rows, pos, normals } = this;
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

          const nx = ty * bz - tz * by;
          const ny = tz * bx - tx * bz;
          const nz = tx * by - ty * bx;
          const len = Math.hypot(nx, ny, nz) || 1;

          const i3 = (r * cols + c) * 3;
          normals[i3] = nx / len;
          normals[i3 + 1] = ny / len;
          normals[i3 + 2] = nz / len;
        }
      }
    }
  }

  class CurtainSimulation {
    constructor(cols = 72, rows = 48) {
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

    update(dt, time, params, sensor, aspect = 1.6) {
      const clampedDt = Math.min(dt, 1 / 30);
      if (params.reducedMotion) {
        this.open += (this.targetOpen - this.open) * Math.min(1, clampedDt * 12);
        this.openVel = 0;
      } else {
        const stiffness = params.springStiffness || 28.0;
        const springDamp = params.springDamping || 8.6;
        const force = (this.targetOpen - this.open) * stiffness;
        this.openVel += (force - this.openVel * springDamp) * clampedDt;
        this.open = Math.min(1.04, Math.max(-0.02, this.open + this.openVel * clampedDt));
      }

      if (sensor.camEnabled && sensor.camEnergy > 0.35 && params.autoRevealOnWave) {
        this.targetOpen = Math.min(1, this.targetOpen + sensor.camEnergy * clampedDt * 0.55);
      }

      this.left.step(clampedDt, time, this.open, params, sensor, aspect);
      this.right.step(clampedDt, time, this.open, params, sensor, aspect);
    }
  }

  global.CurtainSimulation = CurtainSimulation;
})(window);
