export function percentil(samples: readonly number[], p: number) {
  if (!samples.length) return null
  const sorted = [...samples].sort((a,b)=>a-b)
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]
}
export function resumir(samples: readonly number[]) {
  return { samples: samples.length, p50: percentil(samples,.5), p95: percentil(samples,.95), p99: percentil(samples,.99),
    max: samples.length ? Math.max(...samples) : null, over25: samples.filter(x=>x>25).length,
    over50: samples.filter(x=>x>50).length }
}
export function habilitable(samples: readonly number[]) {
  if(samples.some(x=>!Number.isFinite(x)||x<=0))return false
  const stats = resumir(samples)
  return cumpleUmbralAnterior(stats)
}

/** Only used to recognize approvals saved by the original stability check. */
export function cumpleUmbralAnterior(s: {samples:number; p95:number|null; p99:number|null}) {
  return s.samples >= 150 && s.p95 !== null && s.p95 <= 20 && s.p99 !== null && s.p99 <= 33.3
}

export const fpsMinimos = 12
export const fpsRecomendados = 30

export async function medirFluidez(medir: () => Promise<number>) {
  const fps = [await medir()]
  if (fps[0] < fpsMinimos) fps.push(await medir())
  if (!fps.every(n => Number.isFinite(n) && n > 0)) throw new Error('La medición de FPS quedó incompleta.')
  return { fps, accepted: fps[fps.length - 1] >= fpsMinimos }
}
