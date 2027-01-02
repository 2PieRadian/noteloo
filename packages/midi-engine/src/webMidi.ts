export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: 'connected' | 'disconnected';
  connection: 'open' | 'closed' | 'pending';
}

export interface LiveMidiNoteEvent {
  type: 'note-on' | 'note-off' | 'sustain';
  midi: number;
  velocity: number; // 0..1
  sustainDown?: boolean;
  timestamp: number;
  deviceId: string;
}

export interface WebMidiSupportInfo {
  supported: boolean;
  secureContext: boolean;
  reason: string | null;
  recommendedBrowser: string;
}

export function checkWebMidiSupport(): WebMidiSupportInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      supported: false,
      secureContext: false,
      reason: 'Web MIDI is only available in a browser context.',
      recommendedBrowser: 'Desktop Chrome or Microsoft Edge',
    };
  }

  const secureContext = window.isSecureContext;
  const hasRequestMidi = typeof navigator.requestMIDIAccess === 'function';

  if (!secureContext) {
    return {
      supported: false,
      secureContext: false,
      reason: 'Web MIDI requires a secure HTTPS (or localhost) context.',
      recommendedBrowser: 'Desktop Chrome or Microsoft Edge over HTTPS',
    };
  }

  if (!hasRequestMidi) {
    return {
      supported: false,
      secureContext: true,
      reason:
        'Your current browser does not expose navigator.requestMIDIAccess. Use Desktop Chrome or Edge for hardware MIDI keyboards, or use the virtual QWERTY/on-screen piano fallback.',
      recommendedBrowser: 'Desktop Chrome or Microsoft Edge',
    };
  }

  return {
    supported: true,
    secureContext: true,
    reason: null,
    recommendedBrowser: 'Desktop Chrome or Microsoft Edge',
  };
}

export type MidiEventListener = (event: LiveMidiNoteEvent) => void;
export type DevicesChangedListener = (devices: MidiDeviceInfo[]) => void;
export type ConnectionChangedListener = (connected: boolean) => void;

export class WebMidiManager {
  private access: MIDIAccess | null = null;
  private activeInputId: string | null = null;
  private readonly eventListeners = new Set<MidiEventListener>();
  private readonly deviceListeners = new Set<DevicesChangedListener>();
  private readonly connectionListeners = new Set<ConnectionChangedListener>();

  isConnected(): boolean {
    return this.access !== null;
  }

  async requestAccess(): Promise<{ ok: true; devices: MidiDeviceInfo[] } | { ok: false; error: string }> {
    const support = checkWebMidiSupport();
    if (!support.supported) {
      return { ok: false, error: support.reason ?? 'Web MIDI unavailable' };
    }
    try {
      const nextAccess = await navigator.requestMIDIAccess({ sysex: false });
      if (this.access && this.access !== nextAccess) {
        this.access.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
        this.access.onstatechange = null;
      }
      const wasConnected = this.access !== null;
      this.access = nextAccess;
      this.access.onstatechange = () => {
        this.bindInputs();
        this.emitDevices();
      };
      this.bindInputs();
      const devices = this.getDevices();
      if (!wasConnected) {
        this.emitConnection(true);
      }
      this.emitDevices();
      return { ok: true, devices };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'MIDI permission was denied or blocked by browser settings.';
      return { ok: false, error: msg };
    }
  }

  getDevices(): MidiDeviceInfo[] {
    if (!this.access) return [];
    const list: MidiDeviceInfo[] = [];
    this.access.inputs.forEach((input) => {
      list.push({
        id: input.id,
        name: input.name || 'MIDI Input Device',
        manufacturer: input.manufacturer || 'Generic MIDI',
        state: input.state,
        connection: input.connection,
      });
    });
    return list;
  }

  selectDevice(deviceId: string | null): void {
    this.activeInputId = deviceId;
    this.bindInputs();
  }

  getSelectedDeviceId(): string | null {
    return this.activeInputId;
  }

  onMidiEvent(listener: MidiEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onDevicesChanged(listener: DevicesChangedListener): () => void {
    this.deviceListeners.add(listener);
    return () => this.deviceListeners.delete(listener);
  }

  onConnectionChanged(listener: ConnectionChangedListener): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  private emitDevices(): void {
    const devices = this.getDevices();
    for (const l of this.deviceListeners) l(devices);
  }

  private emitConnection(connected: boolean): void {
    for (const l of this.connectionListeners) l(connected);
  }

  private emitEvent(ev: LiveMidiNoteEvent): void {
    if (this.eventListeners.size === 0) return;
    for (const l of this.eventListeners) l(ev);
  }

  private bindInputs(): void {
    if (!this.access) return;
    this.access.inputs.forEach((input) => {
      if (this.activeInputId && input.id !== this.activeInputId) {
        input.onmidimessage = null;
        return;
      }
      input.onmidimessage = (msg) => this.handleMidiMessage(input.id, msg);
    });
  }

  handleMidiMessage(deviceId: string, msg: MIDIMessageEvent): void {
    const data = msg.data;
    if (!data || data.length < 2) return;
    const status = data[0]! & 0xf0;
    const data1 = data[1]!;
    const data2 = data[2] ?? 0;
    const timestamp = msg.timeStamp || performance.now();

    // Note On
    if (status === 0x90 && data2 > 0) {
      this.emitEvent({
        type: 'note-on',
        midi: data1,
        velocity: Math.min(1, Math.max(0.05, data2 / 127)),
        timestamp,
        deviceId,
      });
      return;
    }

    // Note Off (or Note On with velocity 0) — always emit immediately on physical key release;
    // audio sustain is handled independently via CC 64 'sustain' events.
    if (status === 0x80 || (status === 0x90 && data2 === 0)) {
      this.emitEvent({
        type: 'note-off',
        midi: data1,
        velocity: 0,
        timestamp,
        deviceId,
      });
      return;
    }

    // Sustain Pedal CC 64
    if (status === 0xb0 && data1 === 64) {
      const nextSustain = data2 >= 64;
      this.emitEvent({
        type: 'sustain',
        midi: 64,
        velocity: data2 / 127,
        sustainDown: nextSustain,
        timestamp,
        deviceId,
      });
    }
  }

  disconnect(): void {
    const wasConnected = this.access !== null;
    if (this.access) {
      this.access.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
      this.access.onstatechange = null;
    }
    this.access = null;
    if (wasConnected) {
      this.emitConnection(false);
      this.emitDevices();
    }
  }
}

let sharedWebMidiManager: WebMidiManager | null = null;

/**
 * Returns the app-wide singleton WebMidiManager so active Web MIDI connections
 * and selected input devices persist across route transitions (e.g., Live MIDI
 * <-> Studio <-> Practice).
 */
export function getSharedWebMidiManager(): WebMidiManager {
  if (!sharedWebMidiManager) {
    sharedWebMidiManager = new WebMidiManager();
  }
  return sharedWebMidiManager;
}
