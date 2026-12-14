import { useCallback, useEffect, useState } from 'react'
import { ALL_IDS } from '../sections'
import { valid } from '../next/Studio'

function base() {
  const hash = location.hash.slice(1)
  return ALL_IDS.includes(hash) && !valid(hash) ? hash : 'dashboard'
}

function read() {
  const feature = new URLSearchParams(location.search).get('forge')
  return valid(feature) ? feature : base()
}

// Keep legacy tool links and the previous console route in a single history entry.
export function useHashRoute() {
  const [route, set] = useState(read)
  const navigate = useCallback((value: string) => {
    const id = value === '' ? base() : value
    if (!ALL_IDS.includes(id)) return
    const url = new URL(location.href)
    if (valid(id)) url.searchParams.set('forge', id)
    else {
      url.searchParams.delete('forge')
      url.hash = id
    }
    if (url.href !== location.href) history.pushState({ forgeNav: true }, '', url)
    set(read())
  }, [])
  useEffect(() => {
    const sync = () => set(read())
    const jump = (e: Event) => navigate((e as CustomEvent).detail)
    window.addEventListener('forge-next', jump)
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('forge-next', jump)
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [navigate])
  return [route, navigate] as const
}
