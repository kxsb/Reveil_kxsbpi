// HOME_AUDIO_V2_001
// Portage de la waveform de V2 sur l'accueil Android.

import { apiRequest } from './api.js'

export function startHomeAudio() {
  const root = document.querySelector('.home-screen')
  if (!root) return () => {}

  let alive = true
  let activeCard = null
  let animationFrame = null
  let statusBusy = false
  let waveBusy = false

  const wave = {
    phase: 0,
    level: 0,
    target: 0,
  }

  const routes = ['alarm', 'sleep', 'player']

  function setActiveCard(card) {
    if (activeCard === card) return

    activeCard = card

    for (const route of routes) {
      const element = root.querySelector(
        `.home-card[data-route="${route}"]`
      )

      element?.classList.toggle(
        'is-playing',
        element === activeCard,
      )
    }

    if (activeCard) {
      wave.target = 0.12
      startAnimation()
    } else {
      wave.target = 0
      wave.level = 0

      if (animationFrame !== null) {
        cancelAnimationFrame(animationFrame)
        animationFrame = null
      }
    }
  }

  function drawWave() {
    const canvas = activeCard?.querySelector(
      '.home-audio-wave'
    )

    if (!canvas) return

    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const dpr = Math.min(
      2,
      window.devicePixelRatio || 1,
    )

    const width = Math.round(rect.width * dpr)
    const height = Math.round(rect.height * dpr)

    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, width, height)

    const center = height / 2
    const amplitude = height * (
      0.12 + wave.level * 0.32
    )

    const points = 72

    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    ctx.beginPath()

    for (let i = 0; i <= points; i++) {
      const t = i / points
      const x = width * t
      const envelope = Math.sin(Math.PI * t)

      const signal =
        Math.sin(t * Math.PI * 2 + wave.phase) +
        Math.sin(t * Math.PI * 5 - wave.phase * .63) * .38 +
        Math.sin(t * Math.PI * 9 + wave.phase * 1.37) * .16

      const y = center + signal * amplitude * envelope

      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }

    ctx.lineWidth = 1.8 * dpr
    ctx.strokeStyle = 'rgba(246,243,247,.90)'
    ctx.stroke()

    ctx.beginPath()

    for (let i = 0; i <= points; i++) {
      const t = i / points
      const envelope = Math.sin(Math.PI * t)

      const y = center +
        Math.sin(t * Math.PI * 3 - wave.phase * .72) *
        amplitude * .42 * envelope

      if (i === 0) ctx.moveTo(width * t, y)
      else ctx.lineTo(width * t, y)
    }

    ctx.lineWidth = 1.2 * dpr
    ctx.strokeStyle = 'rgba(246,243,247,.28)'
    ctx.stroke()
  }

  function animate() {
    animationFrame = null

    if (!alive || !activeCard || document.hidden) return

    wave.phase += .045 + wave.level * .035
    wave.level += (wave.target - wave.level) * .075

    drawWave()

    animationFrame = requestAnimationFrame(animate)
  }

  function startAnimation() {
    if (
      animationFrame === null &&
      alive &&
      activeCard &&
      !document.hidden
    ) {
      animationFrame = requestAnimationFrame(animate)
    }
  }

  async function pollStatus() {
    if (!alive || statusBusy || document.hidden) return

    statusBusy = true

    try {
      const response = await apiRequest(
        'GET',
        '/player/status',
      )

      if (!alive) return

      const state = response.data || {}
      const runtime = state.runtime || {}

      const audible =
        runtime.running &&
        runtime.ready &&
        !runtime.paused &&
        ['playing', 'fading'].includes(state.status)

      if (!audible) {
        setActiveCard(null)
        return
      }

      const route =
        state.context === 'alarm'
          ? 'alarm'
          : state.context === 'sleep'
            ? 'sleep'
            : 'player'

      setActiveCard(
        root.querySelector(
          `.home-card[data-route="${route}"]`
        )
      )
    } catch {
      if (alive) setActiveCard(null)
    } finally {
      statusBusy = false
    }
  }

  async function pollLevel() {
    if (!alive || !activeCard || waveBusy || document.hidden) {
      return
    }

    waveBusy = true

    try {
      const response = await apiRequest(
        'GET',
        '/player/waveform',
      )

      if (!alive || !activeCard) return

      const data = response.data || {}

      if (data.active) {
        const level = Math.sqrt(
          Math.max(0, Math.min(1, Number(data.level) || 0))
        )

        wave.target = Math.max(.08, level)
      } else {
        // Certaines sources ne fournissent pas de niveau
        // exploitable, mais MPV joue quand même.
        wave.target = .12
      }
    } catch {
      if (alive && activeCard) wave.target = .12
    } finally {
      waveBusy = false
    }
  }

  function onVisibilityChange() {
    if (!document.hidden) {
      pollStatus()
      pollLevel()
      startAnimation()
    }
  }

  document.addEventListener(
    'visibilitychange',
    onVisibilityChange,
  )

  const statusTimer = setInterval(pollStatus, 2000)
  const levelTimer = setInterval(pollLevel, 900)

  pollStatus()

  return () => {
    alive = false

    clearInterval(statusTimer)
    clearInterval(levelTimer)

    document.removeEventListener(
      'visibilitychange',
      onVisibilityChange,
    )

    if (animationFrame !== null) {
      cancelAnimationFrame(animationFrame)
    }

    activeCard = null
  }
}
