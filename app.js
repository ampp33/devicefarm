// ============================================================
// LAYER 3: UI (Alpine.js)
// ============================================================

const DEFAULT_DEVICES = [
  {
    name: 'Phone A',
    originX: 60, originY: 50,
    width: 180, height: 320,
    gcode: [
      'G0 X10 Y10',
      'G0 Z1',
      'G0 X80 Y20',
      'G0 X160 Y10',
      'G0 Z0',
      'G0 X90 Y160',
      'G0 Z1',
      'G4 S0.5',
      'G0 Z0',
      'G0 X90 Y300',
      'G0 Z1',
      'G0 X10 Y300',
      'G0 Z0',
      'G28',
    ].join('\n')
  },
  {
    name: 'Phone B',
    originX: 270, originY: 50,
    width: 180, height: 320,
    gcode: [
      'G0 X90 Y50',
      'G0 Z1',
      'G4 S0.3',
      'G0 Z0',
      'G0 X20 Y150',
      'G0 Z1',
      'G0 X160 Y150',
      'G0 Z0',
      'G0 X90 Y280',
      'G0 Z1',
      'G4 S0.5',
      'G0 Z0',
      'G28',
    ].join('\n')
  },
  {
    name: 'Tablet C',
    originX: 480, originY: 50,
    width: 280, height: 200,
    gcode: [
      'G0 X10 Y10',
      'G0 Z1',
      'G0 X270 Y10',
      'G0 X270 Y190',
      'G0 X10 Y190',
      'G0 X10 Y10',
      'G0 Z0',
      'G0 X140 Y100',
      'G0 Z1',
      'G4 S1',
      'G0 Z0',
      'G28',
    ].join('\n')
  }
];

function app() {
  return {
    // UI state
    velocity: 150,
    queueSize: 10,
    showTrail: true,
    trailLength: 100,
    simState: 'idle',
    activeDeviceIndex: -1,
    activeDeviceName: '',
    stylusPos: { x: 0, y: 0 },
    clicking: false,
    switchIndicator: '',
    devices: [],

    // Drag state
    _dragging: false,
    _dragDeviceIndex: -1,
    _dragOffsetX: 0,
    _dragOffsetY: 0,

    // Internal
    _sim: null,
    _renderer: null,
    _animId: null,
    _lastTimestamp: null,
    _switchTimer: null,

    init() {
      this._sim = new SimulationEngine();
      this._sim.velocity = this.velocity;
      this._sim.deviceQueueSize = this.queueSize;

      for (const cfg of DEFAULT_DEVICES) {
        const dev = new Device(cfg.name, cfg.originX, cfg.originY, cfg.width, cfg.height);
        dev.setGcode(cfg.gcode.split('\n'));
        this._sim.addDevice(dev);
      }

      this._syncDevices();

      this.$nextTick(() => {
        const canvas = this.$refs.canvas;
        this._renderer = new Renderer(canvas);
        this._renderer.resize();
        this._renderer.showTrail = this.showTrail;
        this._renderer.maxTrail = this.trailLength;

        // Initial layout
        this._sim.layoutDevices(this._renderer.width);
        this._syncDevices();

        window.addEventListener('resize', () => {
          this._renderer.resize();
        });

        this._loop();
      });
    },

    _syncDevices() {
      this.devices = this._sim.devices.map(d => ({
        name: d.name,
        width: d.width,
        height: d.height,
        gcodeText: d.gcode.join('\n'),
        gcodeLines: [...d.gcode],
        currentLine: d.currentLine,
        isActive: d.isActive
      }));
    },

    _loop() {
      const tick = (timestamp) => {
        if (this._lastTimestamp === null) this._lastTimestamp = timestamp;
        const deltaTime = Math.min((timestamp - this._lastTimestamp) / 1000, 0.1);
        this._lastTimestamp = timestamp;

        this._sim.update(deltaTime);

        const state = this._sim.getState();
        this.simState = state.state;
        this.activeDeviceIndex = state.activeDeviceIndex;
        this.activeDeviceName = state.activeDeviceIndex >= 0
          ? state.devices[state.activeDeviceIndex].name : '';
        this.stylusPos = {
          x: Math.round(state.stylus.x),
          y: Math.round(state.stylus.y)
        };
        this.clicking = state.stylus.isClicking;

        for (let i = 0; i < this._sim.devices.length; i++) {
          if (this.devices[i]) {
            this.devices[i].currentLine = this._sim.devices[i].currentLine;
            this.devices[i].isActive = this._sim.devices[i].isActive;
            this.devices[i].gcodeLines = [...this._sim.devices[i].gcode];
          }
        }

        if (state.switchEvent && state.switchEvent.time === 0) {
          this.switchIndicator = `>> ${state.switchEvent.name}`;
          clearTimeout(this._switchTimer);
          this._switchTimer = setTimeout(() => {
            this.switchIndicator = '';
          }, 800);
          this._sim.switchEvent = null;
        }

        this._renderer.showTrail = this.showTrail;
        this._renderer.maxTrail = this.trailLength;
        this._sim.maxTrail = this.trailLength;
        this._renderer.draw(state);

        this._animId = requestAnimationFrame(tick);
      };
      this._animId = requestAnimationFrame(tick);
    },

    // --- Canvas drag handlers ---

    _canvasCoords(event) {
      const rect = this.$refs.canvas.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top
      };
    },

    onCanvasMouseDown(event) {
      const pos = this._canvasCoords(event);
      // Find topmost device under cursor (reverse order for z-order)
      for (let i = this._sim.devices.length - 1; i >= 0; i--) {
        if (this._sim.devices[i].containsPoint(pos.x, pos.y)) {
          this._dragging = true;
          this._dragDeviceIndex = i;
          this._dragOffsetX = pos.x - this._sim.devices[i].origin.x;
          this._dragOffsetY = pos.y - this._sim.devices[i].origin.y;
          this._renderer.dragState = {
            deviceIndex: i,
            ghostX: this._sim.devices[i].origin.x,
            ghostY: this._sim.devices[i].origin.y
          };
          this.$refs.canvas.style.cursor = 'grabbing';
          return;
        }
      }
    },

    onCanvasMouseMove(event) {
      if (!this._dragging) {
        // Update cursor on hover
        const pos = this._canvasCoords(event);
        let overDevice = false;
        for (const dev of this._sim.devices) {
          if (dev.containsPoint(pos.x, pos.y)) {
            overDevice = true;
            break;
          }
        }
        this.$refs.canvas.style.cursor = overDevice ? 'grab' : 'default';
        return;
      }
      const pos = this._canvasCoords(event);
      this._renderer.dragState = {
        deviceIndex: this._dragDeviceIndex,
        ghostX: pos.x - this._dragOffsetX,
        ghostY: pos.y - this._dragOffsetY
      };
    },

    onCanvasMouseUp(event) {
      if (!this._dragging) return;
      const pos = this._canvasCoords(event);
      const dev = this._sim.devices[this._dragDeviceIndex];
      if (dev) {
        dev.origin.x = pos.x - this._dragOffsetX;
        dev.origin.y = pos.y - this._dragOffsetY;
        this._sim.snapDeviceToGrid(this._dragDeviceIndex, this._renderer.width);
      }
      this._dragging = false;
      this._dragDeviceIndex = -1;
      this._renderer.dragState = null;
      this.$refs.canvas.style.cursor = 'default';
      this._syncDevices();
    },

    // --- UI handlers ---

    updateVelocity() {
      this._sim.velocity = this.velocity;
    },

    updateQueueSize() {
      this._sim.deviceQueueSize = this.queueSize;
    },

    updateDeviceGcode(index, text) {
      this.devices[index].gcodeText = text;
      const lines = text.split('\n');
      this._sim.devices[index].setGcode(lines);
    },

    updateDeviceName(index, name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      this._sim.devices[index].name = trimmed;
      this.devices[index].name = trimmed;
    },

    updateDeviceSize(index, dimension, value) {
      const clamped = Math.max(20, Math.min(800, value || 20));
      this._sim.devices[index][dimension] = clamped;
      this.devices[index][dimension] = clamped;
      // Re-layout after resize
      this._sim.layoutDevices(this._renderer.width);
      this._syncDevices();
    },

    addDevice() {
      const idx = this._sim.devices.length + 1;
      const dev = new Device('Device ' + idx, 0, 0, 180, 320);
      this._sim.addDevice(dev);
      this._sim.layoutDevices(this._renderer.width);
      this._syncDevices();
    },

    start() {
      this._sim.start();
    },

    pause() {
      this._sim.pause();
    },

    stepForward() {
      if (this._sim.state === 'paused') {
        this._sim.stepForward();
      } else if (this._sim.state === 'idle') {
        // Start then immediately pause, then step
        this._sim.start();
        this._sim.pause();
        this._sim.stepForward();
      }
    },

    reset() {
      this._sim.reset();
      for (let i = 0; i < this._sim.devices.length; i++) {
        const lines = this.devices[i].gcodeText.split('\n');
        this._sim.devices[i].setGcode(lines);
        this._sim.devices[i].currentLine = 0;
      }
      this._syncDevices();
    }
  };
}
