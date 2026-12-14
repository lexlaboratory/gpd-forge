// GPD Forge UI — local API client. GPL-3.0-or-later.
//
// Talks to daemon on http://127.0.0.1:8787 (see docs/api.md). BASE is empty when the UI is served BY
// the daemon (same origin), or set via VITE_FORGE_API for dev / a remote dashboard. When loaded from
// the Tauri desktop shell (tauri:// / file:// / tauri.localhost), force the absolute local API URL so
// relative requests do not stay inside the local shell. Calls throw on failure; callers degrade.

import type {
  Telemetry, ModeId, ModeInfo, GpuClockInfo, Job, Standby, Preset, BatteryBudget, BatteryHealth, ChargeGuard, AutoFps, Guardian, AiInfo, AntiStandby, VramInfo,
  InferenceHold,
  HistoryResponse, ImportResult, PowerSourceConfig, SettingsExport,
  RefreshRateInfo, NightMode, TabletModeInfo, KeyboardBacklightInfo,
  TuneGoal, TunerInfo, UpdateCheck,
  LedMode, LedInfo, ChargeLimitInfo, UndervoltInfo,
  HealthReport, PanicResult, IncumbentsInfo, FanInfo, FanCurve, PowerInput, AlertEvent, AlertSummary,
  DaemonHealth, DaemonVersion, GpuInfo, GpuDesired, GpuImageRequest, StandbyRestoreOutcome,
  AppRulesInfo, AppRule, ActiveGameProfile, GameSession, SessionsResponse, GamesResponse, FramesResponse, TdpInfo, RuleOverrides, AdvisorView,
  PowerPolicy, FreezeCandidates,
} from './types'

const LOCAL_API = 'http://127.0.0.1:8787'
const isLocalShell = typeof window !== 'undefined' && (
  window.location.protocol === 'file:' ||
  window.location.hostname === 'tauri.localhost' ||
  window.location.href.startsWith('tauri://')
)
// BASE is exported so the offline-banner UI can show a sensible "tried to reach" hint and so
// tests can stub it. Same-origin by default; absolute 127.0.0.1:8787 from the Tauri desktop shell.
export const BASE: string = import.meta.env.VITE_FORGE_API || (isLocalShell ? LOCAL_API : '')

// `observed` is null when the closed loop could not read the limit back (ryzenadj without its table,
// a PM table version it does not know). It was typed `number`, and the overlay wrote it straight into
// its stepper — an unreadable readback put null into a numeric control with no type error to say so.
export interface TdpResult { requested: number; observed: number | null; verified: boolean }

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init)
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string | { code?: string; message?: string } } | null
    if (path === '/settings/import' && body && 'failed' in body) {
      const names: Record<string, string> = { modePresets: 'perfiles', powerSource: 'alimentación', fanMode: 'ventilador' }
      const saved = 'applied' in body && Array.isArray(body.applied) ? body.applied.map(id => names[id] ?? id).join(', ') : ''
      throw new Error(saved ? 'Restauración parcial. Se guardaron ' + saved + '. Revisa los ajustes antes de reintentar.'
        : 'No se guardó ningún cambio. Comprueba los archivos de configuración.')
    }
    if (typeof body?.error === 'object' && body.error?.code === 'tdp_protected') {
      throw new Error('El TDP está protegido. Revisa la temperatura y los controles de potencia activos.')
    }
    const message = typeof body?.error === 'string' ? body.error
      : body?.error && typeof body.error.message === 'string' ? body.error.message
        : `${init?.method ?? 'GET'} ${path} → ${res.status}`
    throw new Error(message)
  }
  if(init?.method && init.method!=='GET'){
    window.dispatchEvent(new CustomEvent('forge-mutated',{detail:path}))
    if(location.pathname.endsWith('.html') && !location.pathname.endsWith('index.html')){
      const channel=new BroadcastChannel('forge-mutated')
      channel.postMessage(path)
      channel.close()
    }
  }
  return res.json() as Promise<T>
}

function post(body?: unknown): RequestInit {
  return {
    method: 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
}

export const getHealth = () => json<DaemonHealth>('/health')
// What the daemon build is, from its assembly. The UI compares this against its OWN build so a stale
// shell talking to a fresh daemon is visible on screen instead of being diagnosed from marker strings.
export const getVersion = () => json<DaemonVersion>('/version')
export const getTelemetry = () => json<Telemetry>('/telemetry')
export const getMode = async () => (await json<{ active: ModeId }>('/mode')).active
export const setMode = async (mode: ModeId) =>
  (await json<{ active: ModeId }>('/mode', post({ name: mode }))).active
// The mode with who chose it. Auto is the daemon's (2026-10-11): it used to be a switch in this window
// only, which said "Manual: Windows" while auto-profiles had moved the handheld to gaming at 25 W.
export const getModeInfo = () => json<ModeInfo>('/mode')
export const setModeAuto = (enabled: boolean) => json<ModeInfo>('/mode/auto', post({ enabled }))
export const getGpuClock = () => json<GpuClockInfo>('/gpu/clock')
export const setGpuClock = (mhz: number) => json<GpuClockInfo>('/gpu/clock', post({ mhz }))
export const setTdp = (stapmW: number) => json<TdpResult>('/tdp', post({ stapmW }))
// The last write and the manual override in force — what the TDP controls open on.
export const getTdp = () => json<TdpInfo>('/tdp', { signal: AbortSignal.timeout(4000) })
export const getJobs = () => json<Job[]>('/jobs')
export const createJob = (cmd: string, constraints?: Job['constraints']) =>
  json<{ id: string; status: Job['status'] }>('/jobs', post({ cmd, constraints }))
export const getStandby = () => json<Standby>('/standby')
export const restoreStandby = () => json<StandbyRestoreOutcome>('/standby/restore', post())

// --- editable TDP presets (per mode) ---
export const getProfiles = () => json<Record<string, Preset>>('/profiles')
export const setProfile = (mode: string, p: Preset) =>
  json<Preset & { mode: string }>(`/profiles/${mode}`, post(p))

// --- display ---
export const getBrightness = async () => (await json<{ brightness: number | null }>('/display')).brightness
export const setBrightness = async (level: number) =>
  (await json<{ brightness: number }>('/display/brightness', post({ level }))).brightness

// --- display: refresh rate + night mode (real), tablet mode + keyboard backlight (advisory) ---
export const getRefreshRate = () => json<RefreshRateInfo>('/display/refresh')
export const setRefreshRate = (hz: number) => json<RefreshRateInfo>('/display/refresh', post({ hz }))
export const getNightMode = () => json<NightMode>('/display/night')
export const setNightMode = (on: boolean, warmth?: number) => json<NightMode>('/display/night', post({ on, warmth }))
export const getTabletMode = () => json<TabletModeInfo>('/display/tablet')
export const setTabletMode = (enable: boolean) => json<TabletModeInfo>('/display/tablet', post({ enable }))
export const getKeyboardBacklight = () => json<KeyboardBacklightInfo>('/display/keyboard-backlight')
export const setKeyboardBacklight = () => json<KeyboardBacklightInfo>('/display/keyboard-backlight', post())

// --- fan mode preference + gated manual duty (core/Fan/GpdFanController.cs) ---
export const getFan = async () => (await json<{ mode: string }>('/fan')).mode
export const setFan = async (mode: string) => (await json<{ mode: string }>('/fan', post({ mode }))).mode
export const setFanCurve = (curve: FanCurve) => json<FanInfo>('/fan', post({ mode: 'Custom', curve }))
export const getPowerInput = () => json<PowerInput>('/power-input')
export const getFanInfo = () => json<FanInfo>('/fan')
export const setFanManualDuty = (manualDuty: number) => json<FanInfo>('/fan', post({ manualDuty }))
export const setFixedFan = (manualDuty: number) => json<FanInfo>('/fan', post({ mode: 'Manual', manualDuty }))

// --- battery budget ---
// `game` (F6) asks for another game's budget; without it the daemon uses the game presenting frames.
export const getBudget = (game?: string) =>
  json<BatteryBudget>(game ? `/battery/budget?game=${encodeURIComponent(game)}` : '/battery/budget')
// Health changes over months, so this is fetched once per mount rather than polled.
export const getBatteryHealth = () => json<BatteryHealth>('/battery/health')
export const getChargeGuard = () => json<ChargeGuard>('/battery/charge-guard')
export const setChargeGuard = (p: Partial<Pick<ChargeGuard, 'enabled' | 'highSocPct' | 'alertAfterHours' | 'coolWhileCharging' | 'coolToW'>>) =>
  json<ChargeGuard>('/battery/charge-guard', post(p))

// --- freezer ---
export const getFrozen = async () => (await json<{ frozen: string[] }>('/freezer')).frozen
export const freeze = (name: string) => json<{ name: string; suspended: number; frozen: string[] }>('/freezer/freeze', post({ name }))
export const thaw = (name: string) => json<{ name: string; resumed: number; frozen: string[] }>('/freezer/thaw', post({ name }))
/** F5: running heavy apps a game profile can freeze, `game` (the rule's match) left out. */
export const getFreezeCandidates = (game?: string) =>
  json<FreezeCandidates>(`/freezer/candidates${game ? `?game=${encodeURIComponent(game)}` : ''}`)

// --- auto-TDP to FPS ---
export const getAutoFps = () => json<AutoFps>('/auto-fps')
export const setAutoFps = (targetFps: number, enable: boolean) => json<AutoFps>('/auto-fps', post({ targetFps, enable }))

// --- thermal/battery guardian ---
export const getGuardian = () => json<Guardian>('/guardian', { signal: AbortSignal.timeout(4000) })
export const setGuardian = (patch: Partial<Guardian>) => json<Guardian>('/guardian', { ...post(patch), signal: AbortSignal.timeout(5000) })

// --- Agents / AI mode: anti-standby, sustained profile, VRAM/UMA advisory ---
export const getAi = () => json<AiInfo>('/ai')
export const setAntiStandby = (enable: boolean) => json<AntiStandby>('/ai/anti-standby', post({ enable }))
export const requestVram = (requestedMb?: number) =>
  json<VramInfo & { applied: boolean; requiresBiosReboot: boolean }>('/ai/vram', post({ requestedMb }))
// Attribution for the inference keep-awake: which process is holding, and since when. /ai carries a
// summary of the same state, so most callers do not need this — it exists for the detail view.
export const getInferenceHold = () => json<InferenceHold>('/ai/inference-hold')

// The DRIVER's frame cap (FRTC) — it holds each frame back. Distinct from setAutoFps, which steers
// TDP toward a target and does not stop the GPU exceeding it. `fps: null` turns the cap off.
//
// Never answers applied:true — the daemon cannot reach ADLX, so it records an intent the user-session
// agent carries out within a few seconds. Read GET /gpu afterwards for what the driver actually did.
export const setFrameCap = (fps: number | null) =>
  json<{ applied: boolean; pending: boolean; requested?: number | null; reason: string }>(
    '/gpu/frame-cap', post({ fps }))

// Radeon Super Resolution and Image Sharpening (F4). Same contract as setFrameCap: an intent the agent
// carries out within a few seconds, never applied:true. Omitted fields are left as the driver has them.
// A 400/409 RESOLVES with the daemon's reason ("the driver's lowest sharpness is 10 %") instead of
// throwing "→ 409": the reason is what tells the user what would work.
export async function setGpuImage(image: GpuImageRequest): Promise<{ applied: boolean; pending: boolean; requested?: GpuImageRequest; reason: string }> {
  const res = await fetch(`${BASE}/gpu/image`, post(image))
  const body = await res.json().catch(() => null) as { applied: boolean; pending: boolean; reason?: unknown } | null
  if (!body || typeof body.reason !== 'string') throw new Error(`POST /gpu/image → ${res.status}`)
  return body as { applied: boolean; pending: boolean; requested?: GpuImageRequest; reason: string }
}

// --- Processor power policy (EPP / boost / max state per mode, plan F4) ---
// Read-only: the daemon applies it when the mode changes. `current` is read fresh from powercfg.
export const getPowerPolicy = () => json<PowerPolicy>('/power-policy')

// --- AMD GPU profiles (ADLX) ---
// Read live on every call: Adrenalin is a second writer to these settings, so reporting our last
// write as the current state would be a stale claim dressed up as a reading.
export const getGpu = () => json<GpuInfo>('/gpu')
// What the daemon has asked the driver for (a game profile's cap, a cap set from any window), before
// the agent has carried it out. See GpuDesired.
export const getGpuDesired = () => json<GpuDesired>('/gpu/desired')

// --- telemetry history + CSV export ---
export const getHistory = (minutes?: number) => json<HistoryResponse>(`/history${minutes ? `?minutes=${minutes}` : ''}`)
export const historyExportUrl = () => `${BASE}/history/export.csv`

// --- MotionAssistant .ini importer ---
export const importMotionAssistant = () => json<ImportResult>('/import/motionassistant', post())

// --- per-power-source (AC vs battery) auto mode-switch ---
export const getPowerSource = () => json<PowerSourceConfig>('/power-source')
export const setPowerSource = (patch: Partial<PowerSourceConfig>) => json<PowerSourceConfig>('/power-source', post(patch))

// --- settings backup / restore ---
export const exportSettings = () => json<SettingsExport>('/settings/export')
export const importSettings = (blob: unknown) => json<{ applied: string[] }>('/settings/import', post(blob))
export const settingsExportUrl = () => `${BASE}/settings/export`

// --- auto-tuner (TDP sweep) ---
export interface StartTunerRequest { goal: TuneGoal; targetFps?: number; minW?: number; maxW?: number; tempCapC?: number }
export const getTuner = () => json<TunerInfo>('/tuner')
export const startTuner = (req: StartTunerRequest) => json<TunerInfo>('/tuner/start', post(req))

// --- update checker ---
export const checkUpdate = () => json<UpdateCheck>('/update/check')

// --- Advanced (hardware-gated): LED/RGB, battery charge limit, undervolt/Curve Optimizer ---
export const getLed = () => json<LedInfo>('/led')
export const setLed = (mode: LedMode, color?: string) => json<LedInfo>('/led', post({ mode, color }))
export const getChargeLimit = () => json<ChargeLimitInfo>('/battery/charge-limit')
export const setChargeLimit = (percent: number) => json<ChargeLimitInfo>('/battery/charge-limit', post({ percent }))
export const getUndervolt = () => json<UndervoltInfo>('/undervolt')
export const setUndervolt = (coCount?: number, offsetMv?: number) =>
  json<UndervoltInfo>('/undervolt', post({ coCount, offsetMv }))

// --- system health check / anomaly detection ---
export const getHealthCheck = (signal?: AbortSignal) => json<HealthReport>('/health/check', { signal })
export const getDoctor = (signal: AbortSignal) => json<import('./pages/DoctorCard').DoctorReport>('/doctor', { signal })
export const getHardwareAudit = (signal: AbortSignal) => json<import('./pages/DoctorCard').AuditReport>('/audit?limit=25', { signal })

// --- panic cool (safety) ---
export const panicCool = () => json<PanicResult>('/panic', post())

// --- first-run setup wizard: incumbent power-controller check ---
export const getIncumbents = () => json<IncumbentsInfo>('/system/incumbents')
export const getAlerts = (unreadOnly = false, limit = 100) => json<{ alerts: AlertEvent[] }>(`/alerts?limit=${limit}&unreadOnly=${unreadOnly}`)
export const getAlertSummary = (signal?: AbortSignal) => json<AlertSummary>('/alerts/summary', { signal })
export const acknowledgeAlert = (id: string) => json<{ acknowledged: boolean }>(`/alerts/${id}/ack`, post())
export const acknowledgeAllAlerts = () => json<{ acknowledged: number }>('/alerts/ack-all', post())
export const deleteAlert = (id: string) => json<void>(`/alerts/${id}`, { method: 'DELETE' })

// --- per-app profile rules (/app-rules) ---
// Its own request helper rather than `json` above: a rejected rule comes back as
// 400 { error: "A rule for 'steam' already exists." }, and that sentence is what the user is shown.
// `json` only carries the status code, which would turn an actionable message into an unactionable
// "POST /app-rules → 400". Every mutation answers with the whole ruleset, so the list cannot drift.
async function rules(path = '', init?: RequestInit): Promise<AppRulesInfo> {
  const res = await fetch(`${BASE}/app-rules${path}`, init)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `${init?.method ?? 'GET'} /app-rules${path} → ${res.status}`)
  }
  return res.json() as Promise<AppRulesInfo>
}
const sendJson = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export const getAppRules = () => rules()
// `overrides` (F1) is omitted, not sent as null, when absent: the Profiles page's add line predates
// game profiles and a plain mode rule is exactly what it means.
export const addAppRule = (match: string, mode: ModeId, overrides?: RuleOverrides | null) =>
  rules('', sendJson('POST', overrides === undefined ? { match, mode, enabled: true } : { match, mode, enabled: true, overrides }))
export const updateAppRule = (id: string, r: Omit<AppRule, 'id'>) => rules(`/${id}`, sendJson('PUT', r))
export const deleteAppRule = (id: string) => rules(`/${id}`, { method: 'DELETE' })
export const moveAppRule = (id: string, delta: number) => rules(`/${id}/move`, sendJson('POST', { delta }))
/** The game profile in force right now (F1). `active:false` whenever no ruled game is settled in front. */
export const getActiveProfile = () => json<ActiveGameProfile>('/profiles/active')

// --- play sessions (/sessions) ---
export const getSessions = (limit = 100, appFilter?: string) => json<SessionsResponse>(
  `/sessions?limit=${limit}${appFilter ? `&appFilter=${encodeURIComponent(appFilter)}` : ''}`)
export const getSessionGames = () => json<GamesResponse>('/sessions/games')
/** The FPS target's last 10 s of frame times and their pacing metrics (plan F2). */
export const getFrames = () => json<FramesResponse>('/frames')
export const getSession = (id: string) => json<GameSession>(`/sessions/${id}`)
export const deleteSession = (id: string) => json<void>(`/sessions/${id}`, { method: 'DELETE' })

// --- Forge Advisor (plan F3) ---
// Apply and dismiss answer with the game's new state; a refusal carries the daemon's own sentence
// (stale_suggestion when the advice no longer holds), which the card shows as-is.
async function advisor(path: string, init?: RequestInit): Promise<AdvisorView> {
  const res = await fetch(`${BASE}/advisor${path}`, init)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `${init?.method ?? 'GET'} /advisor${path} → ${res.status}`)
  }
  return res.json() as Promise<AdvisorView>
}
/** Suggestions for one game, or (no argument) for the game in front. */
export const getAdvisor = (game?: string) =>
  advisor(`/suggestions${game ? `?game=${encodeURIComponent(game)}` : ''}`)
/** Writes that one suggestion into the game's profile — nothing else. */
export const applySuggestion = (id: string) => advisor('/apply', post({ id }))
export const dismissSuggestion = (id: string) => advisor('/dismiss', post({ id }))
