import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkWebMidiSupport,
  getSharedWebMidiManager,
  type LiveMidiNoteEvent,
  type MidiDeviceInfo,
  type WebMidiSupportInfo,
} from '@noteloo/midi-engine';

export interface UseSharedWebMidiOptions {
  onMidiEvent: (event: LiveMidiNoteEvent) => void;
}

export interface UseSharedWebMidiResult {
  support: WebMidiSupportInfo;
  connected: boolean;
  devices: MidiDeviceInfo[];
  selectedDeviceId: string;
  midiError: string | null;
  connect: () => Promise<{ ok: true; devices: MidiDeviceInfo[] } | { ok: false; error: string }>;
  selectDevice: (deviceId: string) => void;
}

/**
 * React hook wrapping the app-wide shared WebMidiManager singleton.
 * Preserves active MIDI keyboard connections and selected device state across
 * route transitions (e.g. Live MIDI <-> Studio <-> Practice) by unsubscribing
 * page listeners on unmount without tearing down the browser MIDIAccess session.
 */
export function useSharedWebMidi({
  onMidiEvent,
}: UseSharedWebMidiOptions): UseSharedWebMidiResult {
  const manager = getSharedWebMidiManager();
  const support = useMemo(() => checkWebMidiSupport(), []);

  const [connected, setConnected] = useState<boolean>(() => manager.isConnected());
  const [devices, setDevices] = useState<MidiDeviceInfo[]>(() => manager.getDevices());
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => manager.getSelectedDeviceId() ?? 'all',
  );
  const [midiError, setMidiError] = useState<string | null>(null);

  const onMidiEventRef = useRef(onMidiEvent);
  onMidiEventRef.current = onMidiEvent;

  useEffect(() => {
    // Synchronize immediately in case devices changed between render and effect commit
    setConnected(manager.isConnected());
    const currentDevices = manager.getDevices();
    setDevices(currentDevices);
    const savedDeviceId = manager.getSelectedDeviceId();
    if (savedDeviceId && !currentDevices.some((d) => d.id === savedDeviceId)) {
      manager.selectDevice(null);
      setSelectedDeviceId('all');
    } else {
      setSelectedDeviceId(savedDeviceId ?? 'all');
    }

    const unsubDevices = manager.onDevicesChanged((list) => {
      setDevices(list);
      const activeId = manager.getSelectedDeviceId();
      if (activeId && !list.some((d) => d.id === activeId)) {
        manager.selectDevice(null);
        setSelectedDeviceId('all');
      }
    });
    const unsubConn = manager.onConnectionChanged((isConn) => {
      setConnected(isConn);
    });
    const unsubEvents = manager.onMidiEvent((ev) => {
      onMidiEventRef.current(ev);
    });

    return () => {
      unsubDevices();
      unsubConn();
      unsubEvents();
    };
  }, [manager]);

  const connect = useCallback(async () => {
    setMidiError(null);
    const res = await manager.requestAccess();
    if (!res.ok) {
      setMidiError(res.error);
      setConnected(manager.isConnected());
      return res;
    }
    setDevices(res.devices);
    setConnected(true);
    const activeId = manager.getSelectedDeviceId();
    if (activeId && !res.devices.some((d) => d.id === activeId)) {
      manager.selectDevice(null);
      setSelectedDeviceId('all');
    } else {
      setSelectedDeviceId(activeId ?? 'all');
    }
    return res;
  }, [manager]);

  const selectDevice = useCallback(
    (id: string) => {
      setSelectedDeviceId(id);
      manager.selectDevice(id === 'all' ? null : id);
    },
    [manager],
  );

  return {
    support,
    connected,
    devices,
    selectedDeviceId,
    midiError,
    connect,
    selectDevice,
  };
}
