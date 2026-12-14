// GPD Forge · compact local covers, no network requests. GPL-3.0-or-later.
import { useId, useRef, useState } from 'react'
import { useToast } from '../Toast'
import { CrystalIcon } from '../components/CrystalIcon'

const key = (app: string) => 'forge-cover:' + app

function readCover(app: string) {
  try {
    const uri = localStorage.getItem(key(app))
    return uri?.startsWith('data:image/jpeg;base64,') ? uri : null
  } catch { return null }
}

// Original procedural landscape used until a local cover is selected.
export function GameCover({ app }: { app: string }) {
  const id = useId().replace(/:/g, '')
  const src = readCover(app)
  const hue = [...app].reduce((seed, c) => (seed * 31 + c.charCodeAt(0)) % 360, 197)
  const x = 30 + hue % 70
  return src ? <img alt="" src={src} className="game-cover" /> : (
    <svg className="game-cover" viewBox="0 0 128 160" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2=".25" y1="0" y2="1">
          <stop stopColor={`hsl(${hue},85%,24%)`} />
          <stop offset=".6" stopColor={`hsl(${hue + 42},92%,72%)`} />
          <stop offset="1" stopColor="#081946" />
        </linearGradient>
      </defs>
      <rect width="128" height="160" fill={`url(#${id})`} />
      <circle cx={x} cy={52} r={29} fill="#fff" opacity=".88"/>
      <ellipse cx={x} cy="52" rx="56" ry="9" fill="none" stroke="#fff" strokeWidth="2" transform={`rotate(-26 ${x} 52)`} />
      <path d="M0 115L46 60 63 79 81 62 128 116V160H0Z" fill="#142466" opacity=".7"/>
      <path d="M0 94L64 130 128 75V160H0Z" fill="#071842"/>
      <path d="M2 144Q42 142 129 93M0 155Q59 151 128 119" stroke="#64E6FA" fill="none" opacity=".8"/>
    </svg>
  )
}

export function ChangeCover({ app, refresh }: { app: string; refresh: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  async function change(file?: File) {
    setBusy(true)
    try {
      if (!file) localStorage.removeItem(key(app))
      else {
        if (file.size > 6 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error()
        const bitmap = await createImageBitmap(file)
        try {
          const canvas = document.createElement('canvas')
          canvas.width = 192
          canvas.height = 240
          const ctx = canvas.getContext('2d')
          if (!ctx) throw Error()
          const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height)
          const w = bitmap.width * scale, h = bitmap.height * scale
          ctx.drawImage(bitmap, (192 - w) / 2, (240 - h) / 2, w, h)
          localStorage.setItem(key(app), canvas.toDataURL('image/jpeg', 0.86))
        } finally { bitmap.close() }
      }
      refresh()
    } catch {
      toast.push({ kind: 'error', message: 'Comprueba el espacio local y elige un JPG, PNG o WebP de hasta 6 MB.' })
    } finally { setBusy(false) }
  }
  return <div className="row">
    <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" data-testid="cover-file"
      onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void change(file) }} />
    <button className="btn btn-ghost" disabled={busy} onClick={() => input.current?.click()}>
      <CrystalIcon name="games" size={17} /> Carátula local
    </button>
    {readCover(app) && <button className="btn btn-ghost" disabled={busy} onClick={() => void change()}>Quitar carátula</button>}
  </div>
}
