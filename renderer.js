// ============================================================
// LAYER 2: RENDERER (Canvas only)
// ============================================================

class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.showTrail = true;
    this.maxTrail = 100;
    this.dragState = null; // { deviceIndex, ghostX, ghostY } when dragging
  }

  resize() {
    const parent = this.canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = w;
    this.height = h;
  }

  draw(simState) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.fillStyle = '#0a0a0f';
    ctx.fillRect(0, 0, w, h);

    this._drawGrid(ctx, w, h);

    for (let i = 0; i < simState.devices.length; i++) {
      const dev = simState.devices[i];
      // If this device is being dragged, draw it faded at original spot
      if (this.dragState && this.dragState.deviceIndex === i) {
        this._drawDevice(ctx, dev, 0.3);
      } else {
        this._drawDevice(ctx, dev, 1.0);
      }
    }

    // Draw drag ghost
    if (this.dragState) {
      const dev = simState.devices[this.dragState.deviceIndex];
      if (dev) {
        const ghost = {
          ...dev,
          origin: { x: this.dragState.ghostX, y: this.dragState.ghostY }
        };
        this._drawDevice(ctx, ghost, 0.7, true);
      }
    }

    if (this.showTrail && simState.trail.length > 1) {
      this._drawTrail(ctx, simState.trail);
    }

    for (const effect of simState.clickEffects) {
      this._drawClickEffect(ctx, effect);
    }

    this._drawRails(ctx, simState.stylus, w, h);
    this._drawStylus(ctx, simState.stylus);
  }

  _drawGrid(ctx, w, h) {
    ctx.strokeStyle = '#1a1a2e';
    ctx.lineWidth = 1;
    const step = 50;
    for (let x = 0; x <= w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.fillStyle = '#333';
    ctx.font = '10px monospace';
    for (let x = 0; x <= w; x += 100) {
      ctx.fillText(x, x + 2, 12);
    }
    for (let y = 100; y <= h; y += 100) {
      ctx.fillText(y, 2, y - 2);
    }
  }

  _drawDevice(ctx, dev, alpha, isGhost) {
    ctx.save();
    ctx.globalAlpha = alpha;

    // Shadow
    ctx.fillStyle = 'rgba(249, 115, 22, 0.05)';
    ctx.fillRect(dev.origin.x + 2, dev.origin.y + 2, dev.width, dev.height);

    // Border
    if (isGhost) {
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
    } else {
      ctx.strokeStyle = dev.isActive ? '#f97316' : '#7c5a2e';
      ctx.lineWidth = dev.isActive ? 2.5 : 1.5;
    }
    ctx.strokeRect(dev.origin.x, dev.origin.y, dev.width, dev.height);
    if (isGhost) ctx.setLineDash([]);

    // Fill
    ctx.fillStyle = isGhost
      ? 'rgba(96, 165, 250, 0.08)'
      : dev.isActive ? 'rgba(249, 115, 22, 0.12)' : 'rgba(249, 115, 22, 0.04)';
    ctx.fillRect(dev.origin.x, dev.origin.y, dev.width, dev.height);

    // Label
    ctx.fillStyle = isGhost ? '#60a5fa' : dev.isActive ? '#f97316' : '#8a6a3e';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(dev.name, dev.origin.x + 6, dev.origin.y + 18);

    // Progress
    if (dev.totalLines > 0) {
      ctx.font = '10px monospace';
      ctx.fillStyle = '#666';
      ctx.fillText(`${dev.currentLine}/${dev.totalLines}`, dev.origin.x + 6, dev.origin.y + 32);

      const barW = dev.width - 12;
      const barH = 3;
      const barX = dev.origin.x + 6;
      const barY = dev.origin.y + dev.height - 8;
      ctx.fillStyle = '#222';
      ctx.fillRect(barX, barY, barW, barH);
      const pct = dev.currentLine / dev.totalLines;
      ctx.fillStyle = dev.isActive ? '#f97316' : '#7c5a2e';
      ctx.fillRect(barX, barY, barW * pct, barH);
    }

    ctx.restore();
  }

  _drawTrail(ctx, trail) {
    const len = trail.length;
    for (let i = 1; i < len; i++) {
      const alpha = (i / len) * 0.7;
      const p0 = trail[i - 1];
      const p1 = trail[i];
      ctx.strokeStyle = p1.clicking
        ? `rgba(239, 68, 68, ${alpha})`
        : `rgba(96, 165, 250, ${alpha * 0.6})`;
      ctx.lineWidth = p1.clicking ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
  }

  _drawClickEffect(ctx, effect) {
    const radius = 8 + effect.age * 80;
    const alpha = Math.max(0, 1 - effect.age * 2);
    ctx.strokeStyle = `rgba(239, 68, 68, ${alpha})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    const innerAlpha = Math.max(0, 0.5 - effect.age);
    ctx.fillStyle = `rgba(239, 68, 68, ${innerAlpha * 0.3})`;
    ctx.beginPath();
    ctx.arc(effect.x, effect.y, radius * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawRails(ctx, stylus, w, h) {
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.5)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    ctx.beginPath();
    ctx.moveTo(stylus.x, 0);
    ctx.lineTo(stylus.x, h);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, stylus.y);
    ctx.lineTo(w, stylus.y);
    ctx.stroke();

    ctx.setLineDash([]);
  }

  _drawStylus(ctx, stylus) {
    const x = stylus.x;
    const y = stylus.y;

    if (stylus.isClicking) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.15)';
      ctx.beginPath();
      ctx.arc(x, y, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    if (stylus.moving) {
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.3)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(stylus.targetX, stylus.targetY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = 'rgba(96, 165, 250, 0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(stylus.targetX, stylus.targetY, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = stylus.isClicking ? '#ef4444' : '#f87171';
    ctx.beginPath();
    ctx.arc(x, y, stylus.isClicking ? 8 : 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, stylus.isClicking ? 8 : 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#aaa';
    ctx.font = '10px monospace';
    ctx.fillText(`(${Math.round(x)}, ${Math.round(y)})`, x + 14, y - 10);
  }
}
