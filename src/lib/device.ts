import { useSyncExternalStore } from 'react'

/** What is different about this one device. Kept here and never synced. */
export interface Device {
  /** A screen on the wall: stays awake, goes back to Today by itself, updates itself, and has an on-screen keyboard. */
  wall: boolean
  /** Reminders make a sound here. */
  sound: boolean
  /** 0 to 1. */
  volume: number
}

const KEY = 'device'
const DEFAULT: Device = { wall: false, sound: true, volume: 0.8 }
const listeners = new Set<() => void>()
let cached: Device | null = null

function read(): Device {
  try {
    return { ...DEFAULT, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Device>) }
  } catch {
    return DEFAULT
  }
}

export const getDevice = (): Device => (cached ??= read())

export function setDevice(changes: Partial<Device>) {
  cached = { ...getDevice(), ...changes }
  try {
    localStorage.setItem(KEY, JSON.stringify(cached))
  } catch {
    /* private browsing: it lasts until the page closes */
  }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const useDevice = (): Device => useSyncExternalStore(subscribe, getDevice)
