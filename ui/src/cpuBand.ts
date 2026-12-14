import type { Guardian } from './types'

export function cpuBand(c: number | null, guardian: Guardian | null) {
  if (c == null) return { band: 'unknown', label: 'Sin datos', title: 'Sin lectura reciente de temperatura' }
  const configured = guardian && Number.isFinite(guardian.tempThrottleC) && Number.isFinite(guardian.tempCriticalC)
    && guardian.tempThrottleC < guardian.tempCriticalC
  const high = configured ? guardian.tempThrottleC : 90
  const critical = configured ? guardian.tempCriticalC : 96
  // Only the upper two boundaries come from GuardianEvaluator. Warm is a visual cue.
  const warm = high - 10
  const title = `Lectura interna de la CPU, no de la carcasa${configured ? '' : ' (referencias predeterminadas)'}. `
    + `Tibia desde ${warm} °C, alta desde ${high} °C y crítica desde ${critical} °C. `
    + 'El color no indica si la protección está actuando.'
  if (c >= critical) return { band: 'critical', label: 'Crítica', title }
  if (c >= high) return { band: 'high', label: 'Alta', title }
  if (c >= warm) return { band: 'warm', label: 'Tibia', title }
  return { band: 'normal', label: 'Normal', title }
}
