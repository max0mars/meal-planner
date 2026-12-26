/** A soft two-note chime made with Web Audio, so no sound file is needed. */
let ctx: AudioContext | null = null

const Ctor = (): typeof AudioContext | undefined => (typeof window === 'undefined' ? undefined : window.AudioContext)

/** Reads a reminder out loud, where the device can speak. The latest one replaces anything still being said. */
export function speak(text: string, volume = 1): boolean {
  const s = typeof window === 'undefined' ? undefined : window.speechSynthesis
  if (!s) return false
  s.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.volume = volume
  u.rate = 0.95
  s.speak(u)
  return true
}

/** Browsers keep audio locked until someone touches the page once. Call this from a tap or key press. */
export async function unlockAudio(): Promise<boolean> {
  const C = Ctor()
  if (!C) return false
  ctx ??= new C()
  if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
  return ctx.state === 'running'
}

export const audioReady = () => ctx?.state === 'running'
export const audioSupported = () => Ctor() !== undefined

export function playChime(volume = 1) {
  if (!ctx || ctx.state !== 'running') return false
  const t0 = ctx.currentTime
  ;[660, 880].forEach((freq, i) => {
    const osc = ctx!.createOscillator()
    const gain = ctx!.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    const t = t0 + i * 0.35
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.3 * volume), t + 0.05)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
    osc.connect(gain).connect(ctx!.destination)
    osc.start(t)
    osc.stop(t + 1)
  })
  return true
}
