// GPD Forge — Phantom Liquid artwork. GPL-3.0-or-later.
import { useId } from 'react'
import './crystal.css'

type CrystalProps = { name: string; size?: number; className?: string }
type CutGlass = { body: string; detail?: string; light?: string }

// Each glyph has one glass silhouette, recessed details and an optional polished edge.
// Strokes keep the same optical weight across the 32-unit grid.
const glass: Record<string, CutGlass> = {
  home: {
    body: 'M2 15L15 3Q16 2 17 3L30 15L27 18L26 17V28H19V19H13V28H6V17L5 18Z',
    light: 'M5 15L16 5L24 12M8 17V25',
  },
  motion: {
    body: 'M3 21H9V28H3ZM13 14H19V28H13ZM23 6H29V28H23Z',
    light: 'M5 23H7M15 16H17M25 8H27',
  },
  shield: {
    body: 'M16 2Q21 5 28 6V14Q28 24 16 30Q4 24 4 14V6Q11 5 16 2Z',
    detail: 'M10 15L14 19L22 11',
    light: 'M7 16V8L16 5L22 7',
  },
  cpu: {
    body: 'M9 6H23Q26 6 26 9V23Q26 26 23 26H9Q6 26 6 23V9Q6 6 9 6Z',
    detail: 'M10 2V6M16 2V6M22 2V6M10 26V30M16 26V30M22 26V30M2 10H6M2 16H6M2 22H6M26 10H30M26 16H30M26 22H30M11 11H21V21H11Z',
    light: 'M8 18V10Q8 8 10 8H21M13 13H19',
  },
  gpu: {
    body: 'M7 7H25Q28 7 28 10V22Q28 25 25 25H7Q4 25 4 22V10Q4 7 7 7Z',
    detail: 'M1 11H4M1 16H4M1 21H4M28 11H31M28 16H31M28 21H31M10 3V7M16 3V7M22 3V7M10 25V29M16 25V29M22 25V29M9 11H23V21H9Z',
    light: 'M7 18V10H22M11 13H20',
  },
  console: {
    body: 'M8 7H24Q29 7 30 13L31 22Q31 27 27 27L23 24H9L5 27Q1 27 1 22L2 13Q3 7 8 7Z',
    detail: 'M10 10H22V21H10ZM4 15H8M6 13V17M25 14H25.1M28 17H28.1',
    light: 'M3 20L4 12Q5 9 8 9M12 12H20',
  },
  bolt: {
    body: 'M16 2H26L18 13H27L8 30L13 19H5Z',
    light: 'M9 16L17 4H22M15 16H21',
  },
  leaf: {
    body: 'M7 25C0 10 12 6 28 3C28 23 21 29 7 25Z',
    detail: 'M4 29Q10 17 21 12',
    light: 'M7 19Q8 10 24 6',
  },
  moon: {
    body: 'M18 3A13 13 0 1 0 29 21A12 12 0 0 1 18 3Z',
    light: 'M6 19Q4 11 13 6',
  },
  balance: {
    body: 'M2 19H13C12 27 3 27 2 19ZM19 19H30C29 27 20 27 19 19ZM13 6A3 3 0 1 0 19 6A3 3 0 1 0 13 6Z',
    detail: 'M2 19L7.5 8L13 19M19 19L24.5 8L30 19M5 8L13 6M19 6L27 8M16 9V29M10 29H22',
  },
  rocket: {
    body: 'M8 19Q13 4 29 3Q28 19 13 24ZM11 13Q5 13 2 20L8 19ZM19 21Q19 27 12 30L13 24ZM4 28L6 22L10 26Z',
    detail: 'M17 12A3 3 0 1 0 23 12A3 3 0 1 0 17 12Z',
    light: 'M11 18Q15 8 26 5',
  },
  battery: {
    body: 'M6 8H23Q26 8 26 11V21Q26 24 23 24H6Q2 24 2 20V12Q2 8 6 8ZM26 13H30V19H26Z',
    detail: 'M10 13L7 19M16 13L13 19M22 13L19 19',
    light: 'M4 17V13Q4 10 7 10H23',
  },
  plug: {
    body: 'M5 11H27V14Q27 25 16 25Q5 25 5 14ZM9 11V4A1.5 1.5 0 0 1 12 4V11ZM20 11V4A1.5 1.5 0 0 1 23 4V11Z',
    detail: 'M16 25V30',
    light: 'M8 16V13H24M9 19L11 21',
  },
  sliders: {
    body: 'M6 6A4 4 0 1 0 14 6A4 4 0 1 0 6 6ZM18 16A4 4 0 1 0 26 16A4 4 0 1 0 18 16ZM9 26A4 4 0 1 0 17 26A4 4 0 1 0 9 26Z',
    detail: 'M2 6H6M14 6H30M2 16H18M26 16H30M2 26H9M17 26H30',
    light: 'M8 6L10 4M20 16L22 14M11 26L13 24',
  },
  games: {
    body: 'M9 7H23Q27 7 28 13L30 22Q30 29 24 25L20 21H12L8 25Q2 29 2 22L4 13Q5 7 9 7Z',
    detail: 'M7 14H13M10 11V17M20 16H20.5M23 13H23.5',
    light: 'M5 17Q5 9 10 9H23',
  },
  chart: {
    body: 'M3 20H9V28H3ZM13 16H19V28H13ZM23 11H29V28H23Z',
    detail: 'M3 15L11 10L16 11L27 3M20 3H27V8',
    light: 'M5 22V26M15 18V24M25 13V23',
  },
  settings: {
    body: 'M13 2H19L20 6L23 7L27 6L30 11L27 14V18L30 21L27 26L23 25L20 26L19 30H13L12 26L9 25L5 26L2 21L5 18V14L2 11L5 6L9 7L12 6ZM10 16A6 6 0 1 0 22 16A6 6 0 1 0 10 16Z',
    light: 'M8 14Q10 8 16 8M17 24Q22 24 24 18',
  },
  temp: {
    body: 'M9 17V6A4 4 0 0 1 17 6V17A7 7 0 1 1 9 17Z',
    detail: 'M13 11V22M11 23A2 2 0 1 0 15 23A2 2 0 1 0 11 23ZM22 6H27M22 12H25M22 18H27',
    light: 'M11 15V6M8 23Q8 20 10 19',
  },
  speed: {
    body: 'M2 25V20A14 14 0 0 1 30 20V25ZM13 21A3 3 0 1 0 19 21A3 3 0 1 0 13 21Z',
    detail: 'M18 19L25 13M16 7V10M6 13L9 15M2 20H6M26 20H30',
    light: 'M9 11Q11 9 13 9M19 9L22 10',
  },
  display: {
    body: 'M5 5H27Q30 5 30 8V20Q30 23 27 23H5Q2 23 2 20V8Q2 5 5 5Z',
    detail: 'M16 23V28M10 28H22M3 18H29',
    light: 'M5 14V8H23M7 21H17',
  },
  hardware: {
    body: 'M6 4H26L30 19V25Q30 28 27 28H5Q2 28 2 25V19Z',
    detail: 'M2 19H30M7 24H15M24 24H25',
    light: 'M6 16L8 7H23',
  },
  sessions: {
    body: 'M5 16A12 12 0 1 0 29 16A12 12 0 1 0 5 16Z',
    detail: 'M17 9V16L22 19M2 8L4 15L10 11',
    light: 'M11 9Q14 5 21 7',
  },
  system: {
    body: 'M3 7L14 5V15H3ZM18 4L29 2V15H18ZM3 19H14V28L3 26ZM18 19H29V30L18 28Z',
    light: 'M5 12V9L11 8M20 12V6L26 5',
  },
  alerts: {
    body: 'M4 23Q7 19 7 14Q7 5 16 5Q25 5 25 14Q25 19 28 23ZM12 23H20A4 5 0 0 1 12 23Z',
    detail: 'M16 2V5',
    light: 'M9 17Q9 8 15 8M9 20H23',
  },
  profiles: {
    body: 'M2 10L16 3L30 10L16 17Z',
    detail: 'M2 16L16 23L30 16M2 22L16 29L30 22',
    light: 'M8 10L16 6L24 10',
  },
}

const aliases: Record<string, string> = { dashboard: 'sliders', monitor: 'chart', power: 'bolt' }

function Rotor({ id, large }: { id: string; large: boolean }) {
  return (
    <>
      <g className="crystal-rotor" fill={large ? `url(#${id}-blade)` : undefined}>
        {Array.from({ length: 7 }, (_, index) => (
          <g key={index} transform={`rotate(${index * 360 / 7} 16 16)`}>
            <path d="M13 14Q13 8 6.8 5.1Q11 1.3 16 2Q20 4 17 13Z" />
            {large && <>
              <path d="M8 5.1Q14 7 15 12L13 14Q13 8 8 5.1Z" fill="#1630b4" opacity=".62" stroke="none" />
              <path d="M8 5Q14 1.6 16 2.6Q19 4 16.7 11" stroke="#f7fcff" strokeWidth=".37" fill="none" />
              <path d="M9 5Q14 4 16 9Q17 6 15 3Z" fill="#fff" opacity=".28" stroke="none" />
              <path d="M9 5.8Q13 7.8 13.4 12" stroke="#bcfff6" strokeWidth=".3" fill="none" />
            </>}
          </g>
        ))}
      </g>
      <circle cx="16" cy="16" r="4.7" />
      <circle cx="16" cy="16" r="4" stroke="#f0ffff" strokeWidth=".4" fill={`url(#${id}-hub)`} />
    </>
  )
}

export function CrystalIcon({ name, size = 24, className = '' }: CrystalProps) {
  const id = useId()
  const glyph = glass[aliases[name] ?? name] ?? glass.sliders
  const large = size >= 44
  return (
    <svg className={`crystal-icon ${className}`} viewBox="0 0 32 32" width={size} height={size}
      aria-hidden="true" focusable="false" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth={large ? 0.65 : 1.8} stroke="#173491" fill={`url(#${id}-pane)`}>
      <defs>
        <linearGradient id={`${id}-pane`} x1="0%" x2="86%" y1="14%" y2="100%">
          <stop stopColor="#2040bd" />
          <stop offset=".16" stopColor="#799aff" />
          <stop offset=".32" stopColor="#effbff" />
          <stop offset=".56" stopColor="#93b1ff" />
          <stop offset=".76" stopColor="#375de6" />
          <stop offset=".92" stopColor="#8ffff0" />
          <stop offset="1" stopColor="#dde8ff" />
        </linearGradient>
        {name === 'fan' && large && <linearGradient id={`${id}-blade`} x1="86%" y1="85%" x2="50%" y2="0%">
          <stop stopColor="#123298" />
          <stop offset=".21" stopColor="#3658d2" />
          <stop offset=".44" stopColor="#8ba6ff" />
          <stop offset=".65" stopColor="#f0faff" />
          <stop offset=".84" stopColor="#81e5f9" />
          <stop offset="1" stopColor="#5777ea" />
        </linearGradient>}
        {name === 'fan' && <linearGradient id={`${id}-hub`} x1="10%" y1="70%" x2="90%" y2="25%">
          <stop stopColor="#3b56b8" />
          <stop offset=".4" stopColor="#d2dfff" />
          <stop offset=".56" stopColor="#fff" />
          <stop offset=".86" stopColor="#6d82d3" />
          <stop offset="1" stopColor="#a9cdff" />
        </linearGradient>}
      </defs>
      {name === 'fan' ? <Rotor id={id} large={large} /> : <>
        <path d={glyph.body} fillRule="evenodd" />
        {glyph.light && <path d={glyph.light} stroke="white" fill="none" strokeWidth="1.2" />}
        {glyph.detail && <path d={glyph.detail} fill="none" strokeWidth={large ? 1.6 : 2.45} />}
      </>}
    </svg>
  )
}
