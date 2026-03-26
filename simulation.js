// ============================================================
// LAYER 1: SIMULATION ENGINE (pure JS, no DOM access)
// ============================================================

const LAYOUT = {
  ROW_SPACING: 40,
  DEVICE_SPACING: 30,
  MARGIN_X: 60,
  MARGIN_Y: 50,
};

class GCodeParser {
  static parse(line) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('(')) return null;

    const parts = trimmed.toUpperCase().split(/\s+/);
    const cmd = parts[0];

    if (cmd === 'G28') {
      return { type: 'home' };
    }

    if (cmd === 'G4') {
      const sParam = parts.find(p => p.startsWith('S'));
      const pParam = parts.find(p => p.startsWith('P'));
      let seconds = 0;
      if (sParam) seconds = parseFloat(sParam.slice(1)) || 0;
      else if (pParam) seconds = (parseFloat(pParam.slice(1)) || 0) / 1000;
      return { type: 'dwell', seconds };
    }

    if (cmd === 'G0' || cmd === 'G1') {
      const params = {};
      for (let i = 1; i < parts.length; i++) {
        const p = parts[i];
        const letter = p[0];
        const value = parseFloat(p.slice(1));
        if (!isNaN(value)) params[letter] = value;
      }

      if ('Z' in params && !('X' in params) && !('Y' in params)) {
        return { type: 'click', down: params.Z >= 1 };
      }

      if ('X' in params || 'Y' in params) {
        return { type: 'move', x: params.X, y: params.Y };
      }
    }

    return null;
  }
}

class Device {
  constructor(name, originX, originY, width, height) {
    this.name = name;
    this.origin = { x: originX, y: originY };
    this.width = width;
    this.height = height;
    this.gcode = [];
    this.currentLine = 0;
    this.isActive = false;
  }

  setGcode(lines) {
    const filtered = lines.filter(l => l.trim() !== '');
    const unchanged = this.currentLine <= filtered.length &&
      filtered.slice(0, this.currentLine).every((l, i) => l === this.gcode[i]);
    this.gcode = filtered;
    if (!unchanged) {
      this.currentLine = 0;
    }
  }

  hasRemainingGcode() {
    return this.currentLine < this.gcode.length;
  }

  peekLine() {
    if (this.currentLine >= this.gcode.length) return null;
    return this.gcode[this.currentLine];
  }

  advanceLine() {
    if (this.currentLine < this.gcode.length) {
      this.currentLine++;
    }
  }

  reset() {
    this.currentLine = 0;
    this.isActive = false;
  }

  toGlobal(localX, localY) {
    return {
      x: this.origin.x + (localX !== undefined ? localX : 0),
      y: this.origin.y + (localY !== undefined ? localY : 0)
    };
  }

  containsPoint(px, py) {
    return px >= this.origin.x && px <= this.origin.x + this.width &&
           py >= this.origin.y && py <= this.origin.y + this.height;
  }
}

class Stylus {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.targetX = 0;
    this.targetY = 0;
    this.isClicking = false;
    this.moving = false;
  }

  setTarget(x, y) {
    if (x !== undefined) this.targetX = x;
    if (y !== undefined) this.targetY = y;
    this.moving = true;
  }

  update(deltaTime, velocity) {
    if (!this.moving) return;

    const dx = this.targetX - this.x;
    const dy = this.targetY - this.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < 1) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.moving = false;
      return;
    }

    const step = velocity * deltaTime;
    if (step >= dist) {
      this.x = this.targetX;
      this.y = this.targetY;
      this.moving = false;
    } else {
      this.x += (dx / dist) * step;
      this.y += (dy / dist) * step;
    }
  }

  reset() {
    this.x = 0;
    this.y = 0;
    this.targetX = 0;
    this.targetY = 0;
    this.isClicking = false;
    this.moving = false;
  }
}

class SimulationEngine {
  constructor() {
    this.devices = [];
    this.stylus = new Stylus();
    this.velocity = 400;
    this.deviceQueueSize = 5;
    this.activeDeviceIndex = -1;
    this.linesExecutedForCurrent = 0;
    this.state = 'idle'; // idle | running | paused
    this.dwellRemaining = 0;
    this.trail = [];
    this.maxTrail = 100;
    this.clickEffects = [];
    this.switchEvent = null;
    this._lastStylusPos = null;
  }

  addDevice(device) {
    this.devices.push(device);
  }

  start() {
    if (this.state === 'idle') {
      this.activeDeviceIndex = -1;
      this.linesExecutedForCurrent = 0;
      this._advanceToNextDevice();
    }
    this.state = 'running';
  }

  pause() {
    if (this.state === 'running') this.state = 'paused';
  }

  stepForward() {
    if (this.state !== 'paused') return;

    // If stylus is mid-move, finish it instantly
    if (this.stylus.moving) {
      this.stylus.x = this.stylus.targetX;
      this.stylus.y = this.stylus.targetY;
      this.stylus.moving = false;
    }

    // Skip any remaining dwell
    this.dwellRemaining = 0;

    // Record trail position
    const sx = Math.round(this.stylus.x * 10) / 10;
    const sy = Math.round(this.stylus.y * 10) / 10;
    this.trail.push({ x: sx, y: sy, clicking: this.stylus.isClicking });
    if (this.trail.length > this.maxTrail) {
      this.trail = this.trail.slice(this.trail.length - this.maxTrail);
    }

    // Execute one line
    this._executeNext();

    // If a move was issued, snap to target instantly
    if (this.stylus.moving) {
      this.stylus.x = this.stylus.targetX;
      this.stylus.y = this.stylus.targetY;
      this.stylus.moving = false;
      // Record new position
      this.trail.push({ x: this.stylus.x, y: this.stylus.y, clicking: this.stylus.isClicking });
      if (this.trail.length > this.maxTrail) {
        this.trail = this.trail.slice(this.trail.length - this.maxTrail);
      }
    }
  }

  reset() {
    this.state = 'idle';
    this.stylus.reset();
    this.activeDeviceIndex = -1;
    this.linesExecutedForCurrent = 0;
    this.dwellRemaining = 0;
    this.trail = [];
    this.clickEffects = [];
    this.switchEvent = null;
    for (const dev of this.devices) {
      dev.reset();
    }
  }

  update(deltaTime) {
    if (this.state !== 'running') return;

    // Update click effects
    this.clickEffects = this.clickEffects
      .map(e => ({ ...e, age: e.age + deltaTime }))
      .filter(e => e.age < 0.5);

    // Record trail
    const sx = Math.round(this.stylus.x * 10) / 10;
    const sy = Math.round(this.stylus.y * 10) / 10;
    if (!this._lastStylusPos || this._lastStylusPos.x !== sx || this._lastStylusPos.y !== sy) {
      this.trail.push({ x: sx, y: sy, clicking: this.stylus.isClicking });
      if (this.trail.length > this.maxTrail) {
        this.trail = this.trail.slice(this.trail.length - this.maxTrail);
      }
      this._lastStylusPos = { x: sx, y: sy };
    }

    // Dwell
    if (this.dwellRemaining > 0) {
      this.dwellRemaining -= deltaTime;
      if (this.dwellRemaining > 0) return;
      this.dwellRemaining = 0;
    }

    // If stylus is still moving, wait
    if (this.stylus.moving) {
      this.stylus.update(deltaTime, this.velocity);
      return;
    }

    // Execute next instruction
    this._executeNext();
  }

  _executeNext() {
    if (this.activeDeviceIndex < 0 || this.activeDeviceIndex >= this.devices.length) {
      this._advanceToNextDevice();
      if (this.activeDeviceIndex < 0) {
        this.state = 'idle';
        return;
      }
    }

    // Check if we've used up our queue for this device
    if (this.linesExecutedForCurrent >= this.deviceQueueSize) {
      this._advanceToNextDevice();
      if (this.activeDeviceIndex < 0) {
        this.state = 'idle';
        return;
      }
    }

    const device = this.devices[this.activeDeviceIndex];
    if (!device || !device.hasRemainingGcode()) {
      this._advanceToNextDevice();
      if (this.activeDeviceIndex < 0) {
        this.state = 'idle';
        return;
      }
      return this._executeNext();
    }

    const line = device.peekLine();
    const parsed = GCodeParser.parse(line);
    device.advanceLine();
    this.linesExecutedForCurrent++;

    if (!parsed) {
      // Unparseable line — give it one frame so the highlight is visible
      return;
    }

    switch (parsed.type) {
      case 'move': {
        const global = device.toGlobal(parsed.x, parsed.y);
        this.stylus.setTarget(
          parsed.x !== undefined ? global.x : undefined,
          parsed.y !== undefined ? global.y : undefined
        );
        break;
      }
      case 'click': {
        this.stylus.isClicking = parsed.down;
        if (parsed.down) {
          this.clickEffects.push({ x: this.stylus.x, y: this.stylus.y, age: 0 });
        }
        // Don't chain — let the next frame pick up the next line
        // so this line gets a visible highlight
        break;
      }
      case 'dwell': {
        this.dwellRemaining = parsed.seconds;
        break;
      }
      case 'home': {
        this.stylus.setTarget(0, 0);
        break;
      }
    }
  }

  _advanceToNextDevice() {
    const n = this.devices.length;
    if (n === 0) {
      this.activeDeviceIndex = -1;
      return;
    }

    if (this.activeDeviceIndex >= 0 && this.activeDeviceIndex < n) {
      this.devices[this.activeDeviceIndex].isActive = false;
    }

    const startIndex = this.activeDeviceIndex;
    let checked = 0;
    let idx = (this.activeDeviceIndex + 1) % n;

    while (checked < n) {
      if (this.devices[idx].hasRemainingGcode()) {
        this.activeDeviceIndex = idx;
        this.linesExecutedForCurrent = 0;
        this.devices[idx].isActive = true;
        if (startIndex !== idx) {
          this.switchEvent = { name: this.devices[idx].name, time: 0 };
        }
        return;
      }
      idx = (idx + 1) % n;
      checked++;
    }

    this.activeDeviceIndex = -1;
  }

  // Recompute all device origins based on layout grid
  layoutDevices(canvasWidth) {
    const usableWidth = canvasWidth || 1200;
    let x = LAYOUT.MARGIN_X;
    let y = LAYOUT.MARGIN_Y;
    let rowHeight = 0;

    for (const dev of this.devices) {
      // If this device would exceed canvas width, wrap to next row
      if (x + dev.width + LAYOUT.MARGIN_X > usableWidth && x > LAYOUT.MARGIN_X) {
        x = LAYOUT.MARGIN_X;
        y += rowHeight + LAYOUT.ROW_SPACING;
        rowHeight = 0;
      }
      dev.origin.x = x;
      dev.origin.y = y;
      x += dev.width + LAYOUT.DEVICE_SPACING;
      rowHeight = Math.max(rowHeight, dev.height);
    }
  }

  // Snap a device to the nearest valid grid slot among existing devices
  snapDeviceToGrid(deviceIndex, canvasWidth) {
    const dev = this.devices[deviceIndex];
    if (!dev) return;

    // Remove device temporarily to compute slots
    const others = this.devices.filter((_, i) => i !== deviceIndex);

    // Build rows from other devices
    const rows = [];
    for (const d of others) {
      let foundRow = false;
      for (const row of rows) {
        // Same row if vertical overlap is significant
        if (Math.abs(d.origin.y - row.y) < LAYOUT.ROW_SPACING) {
          row.devices.push(d);
          row.y = Math.min(row.y, d.origin.y);
          row.height = Math.max(row.height, d.height);
          foundRow = true;
          break;
        }
      }
      if (!foundRow) {
        rows.push({ y: d.origin.y, height: d.height, devices: [d] });
      }
    }
    rows.sort((a, b) => a.y - b.y);

    // Sort devices within each row by x
    for (const row of rows) {
      row.devices.sort((a, b) => a.origin.x - b.origin.x);
    }

    // Find closest row by y
    let bestRow = null;
    let bestRowDist = Infinity;
    for (const row of rows) {
      const dist = Math.abs(dev.origin.y - row.y);
      if (dist < bestRowDist) {
        bestRowDist = dist;
        bestRow = row;
      }
    }

    // Check if device should go to a new row (dragged far from any existing row)
    const newRowThreshold = 80;
    const usableWidth = canvasWidth || 1200;

    if (!bestRow || bestRowDist > newRowThreshold) {
      // Create new row — snap Y to nearest row boundary
      let newY;
      if (rows.length === 0) {
        newY = LAYOUT.MARGIN_Y;
      } else if (dev.origin.y < rows[0].y) {
        newY = LAYOUT.MARGIN_Y;
      } else {
        // After last row
        const lastRow = rows[rows.length - 1];
        newY = lastRow.y + lastRow.height + LAYOUT.ROW_SPACING;
        // Or between rows
        for (let i = 0; i < rows.length - 1; i++) {
          const gapStart = rows[i].y + rows[i].height + LAYOUT.ROW_SPACING;
          const gapEnd = rows[i + 1].y;
          if (dev.origin.y >= rows[i].y + rows[i].height && dev.origin.y < rows[i + 1].y) {
            newY = gapStart;
            break;
          }
        }
      }
      dev.origin.x = LAYOUT.MARGIN_X;
      dev.origin.y = newY;
    } else {
      // Snap into existing row
      dev.origin.y = bestRow.y;

      // Find insertion position by x
      const rowDevices = bestRow.devices;
      let insertIdx = rowDevices.length;
      for (let i = 0; i < rowDevices.length; i++) {
        const midX = rowDevices[i].origin.x + rowDevices[i].width / 2;
        if (dev.origin.x < midX) {
          insertIdx = i;
          break;
        }
      }

      // Compute x position for this slot
      if (insertIdx === 0) {
        dev.origin.x = LAYOUT.MARGIN_X;
      } else {
        const prev = rowDevices[insertIdx - 1];
        dev.origin.x = prev.origin.x + prev.width + LAYOUT.DEVICE_SPACING;
      }

      // Re-layout devices after insertion point in this row
      let curX = dev.origin.x + dev.width + LAYOUT.DEVICE_SPACING;
      for (let i = insertIdx; i < rowDevices.length; i++) {
        rowDevices[i].origin.x = curX;
        curX += rowDevices[i].width + LAYOUT.DEVICE_SPACING;
      }

      // Update row height
      bestRow.height = Math.max(bestRow.height, dev.height);
    }

    // Recompute row Y positions top-down
    this._recomputeRowPositions();
  }

  _recomputeRowPositions() {
    // Group all devices into rows
    const rows = [];
    for (const d of this.devices) {
      let foundRow = false;
      for (const row of rows) {
        if (Math.abs(d.origin.y - row.y) < LAYOUT.ROW_SPACING / 2) {
          row.devices.push(d);
          foundRow = true;
          break;
        }
      }
      if (!foundRow) {
        rows.push({ y: d.origin.y, devices: [d] });
      }
    }
    rows.sort((a, b) => a.y - b.y);

    let y = LAYOUT.MARGIN_Y;
    for (const row of rows) {
      const maxH = Math.max(...row.devices.map(d => d.height));
      for (const d of row.devices) {
        d.origin.y = y;
      }
      // Sort by x and enforce spacing
      row.devices.sort((a, b) => a.origin.x - b.origin.x);
      let x = LAYOUT.MARGIN_X;
      for (const d of row.devices) {
        d.origin.x = x;
        x += d.width + LAYOUT.DEVICE_SPACING;
      }
      y += maxH + LAYOUT.ROW_SPACING;
    }
  }

  getState() {
    return {
      stylus: {
        x: this.stylus.x,
        y: this.stylus.y,
        targetX: this.stylus.targetX,
        targetY: this.stylus.targetY,
        isClicking: this.stylus.isClicking,
        moving: this.stylus.moving
      },
      devices: this.devices.map(d => ({
        name: d.name,
        origin: { ...d.origin },
        width: d.width,
        height: d.height,
        currentLine: d.currentLine,
        totalLines: d.gcode.length,
        isActive: d.isActive
      })),
      activeDeviceIndex: this.activeDeviceIndex,
      trail: this.trail,
      clickEffects: this.clickEffects,
      state: this.state,
      switchEvent: this.switchEvent
    };
  }
}
