// GPD Forge UI — Sessions page (per-session and per-game play history). GPL-3.0-or-later.
//
// The daemon only records a session while an application is actually presenting frames (PresentMon,
// see core/Sessions/). So an empty list has two very different meanings and this page must not blur
// them: either frame-rate telemetry is off — in which case nothing can ever be recorded and we say
// so — or it is on and you have not played anything yet. Likewise, every metric can be null because
// every sensor behind it is optional on this hardware; null renders as an em dash, never as a zero.
import { SecondaryFrame } from './SecondaryFrame'
import { useEffect, useState } from 'react'
import type { GameSession, GameSummary, GamesResponse, SessionsResponse } from '../types'
import { getSessions, getSessionGames } from '../api'
import { Readout, Badge, Button, Segmented, Unavailable } from '../components'
import { Sparkline } from '../Chart'
import { DASH, duration, num, when } from './sessionFormat'

const VIEWS = [
  { id: 'sessions', label: 'Sesiones' },
  { id: 'games', label: 'Por juego' },
] as const
type ViewId = typeof VIEWS[number]['id']

// --- page ---------------------------------------------------------------------
export function SessionsPage() {
  const [view, setView] = useState<ViewId>('sessions')
  const [data, setData] = useState<SessionsResponse | null>(null)
  const [games, setGames] = useState<GamesResponse | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    Promise.all([getSessions(), getSessionGames()])
      .then(([s, g]) => { if (live) { setData(s); setGames(g) } })
      .catch(() => { if (live) setFailed(true) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [])

  const sessions = data?.sessions ?? []
  const detail = selected ? sessions.find((s) => s.id === selected) ?? null : null
  // Either response answers the question; the daemon reports the same gate on both.
  const fpsAvailable = data?.fpsAvailable ?? games?.fpsAvailable ?? true

  if (detail) return <SessionDetail session={detail} onBack={() => setSelected(null)} />

  return (
    <>
      <SecondaryFrame icon="sessions"
        title="Historial de juego"
        hint={data?.current
          ? <Badge tone="ok">Grabando · {data.current}</Badge>
          : <Badge tone="muted">{fpsAvailable ? 'Sin sesión activa' : 'Telemetría FPS desactivada'}</Badge>}
        testid="sessions-page"
      >
        <div className="row">
          <Segmented options={VIEWS} value={view} onChange={setView} label="Vista del historial de sesiones" />
        </div>

        {loading && <p className="muted">Cargando historial…</p>}
        {!loading && failed && (
          <p className="muted" data-testid="sessions-error">
            El servicio de GPD Forge no respondió al consultar el historial.
          </p>
        )}

        {!loading && !failed && !fpsAvailable && (
          <Unavailable
            testid="sessions-no-fps"
            reason="Para registrar sesiones, activa la telemetría de FPS con PresentMon."
          />
        )}

        {!loading && !failed && fpsAvailable && sessions.length === 0 && (
          <p className="muted" data-testid="sessions-empty">
            Las sesiones aparecen cuando un juego genera fotogramas durante al menos un minuto.
          </p>
        )}

        {!loading && !failed && view === 'sessions' && sessions.length > 0 && (
          <div className="session-list" data-testid="session-list">
            {sessions.map((s) => (
              <SessionRow key={s.id} session={s} onOpen={() => setSelected(s.id)} />
            ))}
          </div>
        )}

        {!loading && !failed && view === 'games' && (games?.games.length ?? 0) > 0 && (
          <div className="session-list" data-testid="game-list">
            {games!.games.map((g) => <GameRow key={g.app} game={g} />)}
          </div>
        )}
      </SecondaryFrame>
    </>
  )
}

function SessionRow({ session: s, onOpen }: { session: GameSession; onOpen: () => void }) {
  return (
    <article className="session-row" data-testid={`session-${s.id}`}>
      <div className="session-row-head">
        <h3 className="mono">{s.app}</h3>
        <span className="muted">{when(s.startedUtc)}</span>
      </div>
      <div className="stats">
        <Readout label="Duración" value={duration(s.durationSeconds)} />
        <Readout label="FPS promedio" value={num(s.fpsAvg, 1)} />
        <Readout label="1 % bajo" value={num(s.fps1PctLow, 1)} />
        <Readout label="CPU máxima" value={num(s.cpuTempMaxC, 1)} unit="°C" />
        {/* Battery drain only exists for a session that never saw the charger — see GameSession.OnBattery. */}
        <Readout label="Batería usada" value={s.onBattery ? num(s.batteryUsedPct) : DASH} unit={s.onBattery && s.batteryUsedPct !== null ? '%' : undefined} />
      </div>
      <div className="row-end">
        <Button variant="ghost" onClick={onOpen} testid={`session-open-${s.id}`}>Ver detalles</Button>
      </div>
    </article>
  )
}

function GameRow({ game: g }: { game: GameSummary }) {
  return (
    <article className="session-row" data-testid={`game-${g.app}`}>
      <div className="session-row-head">
        <h3 className="mono">{g.app}</h3>
        <span className="muted">Última partida {when(g.lastPlayedUtc)}</span>
      </div>
      <div className="stats">
        <Readout label="Tiempo de juego" value={duration(g.totalSeconds)} />
        <Readout label="Sesiones" value={String(g.sessions)} />
        <Readout label="FPS promedio" value={num(g.fpsAvg, 1)} />
        <Readout label="Mejores FPS" value={num(g.fpsBest, 1)} />
        <Readout label="CPU máxima" value={num(g.cpuTempMaxC, 1)} unit="°C" />
      </div>
    </article>
  )
}

function SessionDetail({ session: s, onBack }: { session: GameSession; onBack: () => void }) {
  // Coverage is worth stating whenever it is not total: an average over 40% of a session is a
  // weaker claim than one over all of it, and the reader deserves to know which they are reading.
  const covered = s.samples > 0 ? Math.round(((s.samples - s.samplesWithoutFps) / s.samples) * 100) : 0
  return (
    <SecondaryFrame icon="games"
      title={s.app}
      hint={<Badge tone={s.onBattery ? 'warn' : 'muted'}>{s.onBattery ? 'En batería' : 'Conectado'}</Badge>}
      testid="session-detail"
    >
      <p className="muted">{when(s.startedUtc)} → {when(s.endedUtc)} · {duration(s.durationSeconds)}</p>

      <div className="stats">
        <Readout label="FPS promedio" value={num(s.fpsAvg, 1)} />
        <Readout label="1 % bajo" value={num(s.fps1PctLow, 1)} />
        <Readout label="FPS máximo" value={num(s.fpsMax, 1)} />
        <Readout label="CPU promedio" value={num(s.cpuTempAvgC, 1)} unit="°C" />
        <Readout label="CPU máxima" value={num(s.cpuTempMaxC, 1)} unit="°C" />
        <Readout label="Potencia del chip" value={num(s.packageAvgW, 1)} unit="W" />
        <Readout
          label="Batería"
          value={s.onBattery && s.batteryStartPct !== null ? `${s.batteryStartPct} → ${num(s.batteryEndPct)}` : DASH}
          unit={s.onBattery && s.batteryStartPct !== null ? '%' : undefined}
          footer={s.onBattery && s.batteryUsedPct !== null
            ? <span className="muted">{s.batteryUsedPct} % usado</span>
            : undefined}
        />
      </div>

      {s.fpsTrend.length > 1 ? (
        <div className="charts">
          <Sparkline
            data={s.fpsTrend}
            label="FPS durante la sesión"
            color="var(--good)"
            width={360}
            height={92}
            surface="var(--bg-elev)"
            testid="session-fps-trend"
          />
        </div>
      ) : (
        <p className="muted">Se necesitan más muestras de FPS para mostrar la gráfica de esta sesión.</p>
      )}

      <p className="muted" data-testid="session-coverage">
        {s.samples} muestra{s.samples === 1 ? '' : 's'}
        {s.samplesWithoutFps > 0 && ` · FPS disponibles en el ${covered} %`}
      </p>

      <div className="row-end">
        <Button variant="ghost" onClick={onBack} testid="session-back">Volver al historial</Button>
      </div>
    </SecondaryFrame>
  )
}
