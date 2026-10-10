import { Capacitor, registerPlugin } from '@capacitor/core'
﻿import './style.css'
import { startHomeAudio } from './home_audio.js'

import {
  apiRequest,
  getServer,
  setServer,
} from './api.js'

const app = document.querySelector('#app')

let connected = false
let playerPoll = null
let stopHomeAudio = null

const STATUS_LABELS = {
  stopped: 'Arrêté',
  starting: 'Démarrage…',
  playing: 'Lecture',
  paused: 'Pause',
  fading: 'Fondu',
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

async function api(method, path, data) {
  const response = await apiRequest(method, path, data)
  return response.data ?? {}
}

function clearPoll() {
  if (playerPoll) {
    clearInterval(playerPoll)
    playerPoll = null
  }

  if (stopHomeAudio) {
    stopHomeAudio()
    stopHomeAudio = null
  }
}

async function checkConnection() {
  try {
    await api('GET', '/health')
    connected = true
  } catch {
    connected = false
  }

  return connected
}

function navigate(route) {
  clearPoll()
  window.location.hash = route
}

function bindNavigation() {
  document
    .querySelectorAll('[data-route]')
    .forEach(element => {
      element.addEventListener('click', () => {
        navigate(element.dataset.route)
      })
    })
}

function header(title, back = 'home') {
  return `
    <header class="screen-header">
      <button
        class="back-button"
        data-route="${esc(back)}"
        aria-label="Retour"
      >
        ‹
      </button>

      <div class="screen-title">
        ${esc(title)}
      </div>

      <div class="lan-pill ${connected ? 'online' : 'offline'}">
        ${connected ? 'LAN' : 'OFF'}
      </div>
    </header>
  `
}

function loading(title, back = 'home') {
  app.innerHTML = `
    <main class="app-shell">
      ${header(title, back)}

      <section class="detail-card">
        <div class="loading-text">
          Chargement…
        </div>
      </section>
    </main>
  `

  bindNavigation()
}

function errorCard(message) {
  return `
    <div class="error-box">
      ${esc(message)}
    </div>
  `
}

/* ================================================================
   ACCUEIL
   ================================================================ */

function renderHome() {
  clearPoll()

  app.innerHTML = `
    <main class="app-shell home-screen">
      <div class="home-top">
        <div></div>

        <div class="lan-pill ${connected ? 'online' : 'offline'}">
          ${connected ? 'LAN' : 'OFF'}
        </div>
      </div>

      <section class="home-menu">
        <button class="home-card" data-route="alarm">
          <div class="home-icon">
            <span class="home-icon-symbol">⏰</span>
            <canvas class="home-audio-wave" aria-hidden="true"></canvas>
          </div>
          <div class="home-label">Réveil</div>
        </button>

        <button class="home-card" data-route="sleep">
          <div class="home-icon">
            <span class="home-icon-symbol">🌙</span>
            <canvas class="home-audio-wave" aria-hidden="true"></canvas>
          </div>
          <div class="home-label">Anti-veille</div>
        </button>

        <button class="home-card disabled" disabled>
          <div class="home-icon dimmed">💡</div>
          <div class="home-label dimmed">Lumière</div>
        </button>

        <button
          class="home-card player-highlight"
          data-route="player"
        >
          <div class="home-icon waveform-icon">
            <span class="home-icon-symbol">〰</span>
            <canvas class="home-audio-wave" aria-hidden="true"></canvas>
          </div>
          <div class="home-label">Lecteur</div>
        </button>

        <button class="home-card" data-route="config">
          <div class="home-icon">⚙️</div>
          <div class="home-label">Config Pi</div>
        </button>
      </section>

      <footer class="home-footer">
        tu peux toujours rêver
      </footer>
    </main>
  `

  bindNavigation()
  stopHomeAudio = startHomeAudio()
}

/* ================================================================
   SOURCES
   ================================================================ */

async function loadSources(current = '') {
  const [radioData, playlistData] = await Promise.all([
    api('GET', '/radios'),
    api('GET', '/playlists'),
  ])

  const stations = radioData.stations || {}
  const playlists = playlistData.playlists || []

  const options = []

  for (const [id, station] of Object.entries(stations)) {
    options.push({
      value: `radio:${id}`,
      label: `Radio · ${station.label || id}`,
    })
  }

  for (const playlist of playlists) {
    if (playlist.id === 'reveil') {
      options.push({
        value: 'random',
        label: `${playlist.label} · aléatoire`,
      })

      options.push({
        value: 'playlist',
        label: `${playlist.label} · dans l'ordre`,
      })
    } else {
      options.push({
        value: `random:${playlist.id}`,
        label: `${playlist.label} · aléatoire`,
      })

      options.push({
        value: `playlist:${playlist.id}`,
        label: `${playlist.label} · dans l'ordre`,
      })
    }
  }

  if (
    current &&
    !options.some(option => option.value === current)
  ) {
    options.unshift({
      value: current,
      label: current,
    })
  }

  return options
}

function optionHtml(options, current) {
  return options
    .map(option => `
      <option
        value="${esc(option.value)}"
        ${option.value === current ? 'selected' : ''}
      >
        ${esc(option.label)}
      </option>
    `)
    .join('')
}

/* ================================================================
   REVEIL
   ================================================================ */

async function renderAlarm() {
  loading('Réveil')

  try {
    const alarm = await api('GET', '/alarm')
    const sources = await loadSources(alarm.mode)

    const settings = {
      fade_enabled:
        alarm.settings?.fade_enabled !== false,

      initial_volume:
        Number(alarm.settings?.initial_volume ?? 10),

      max_volume:
        Number(alarm.settings?.max_volume ?? 80),

      fade_duration:
        Number(alarm.settings?.fade_duration ?? 120),

      fade_curve:
        alarm.settings?.fade_curve || 'linear',
    }

    const active = (current, value) =>
      String(current) === String(value)
        ? 'active'
        : ''

    app.innerHTML = `
      <main class="app-shell">
        ${header('Réveil')}

        <section class="detail-card">
          <div class="detail-eyebrow">
            Prochain réveil
          </div>

          <div class="big-status">
            ${esc(alarm.next_alarm)}
          </div>

          <label
            class="field-label"
            for="alarmTime"
          >
            Heure
          </label>

          <input
            id="alarmTime"
            class="text-input time-input"
            type="time"
            value="${esc(alarm.time || '07:30')}"
          >

          <label
            class="field-label"
            for="alarmSource"
          >
            Source
          </label>

          <select
            id="alarmSource"
            class="text-input select-input"
          >
            ${optionHtml(sources, alarm.mode)}
          </select>
        </section>

        <section class="detail-card alarm-advanced-card">
          <div class="detail-eyebrow">
            Montée progressive
          </div>

          <label class="toggle-row">
            <span>
              Fondu automatique
              <small class="alarm-setting-caption">
                Le volume manuel interrompt la courbe
              </small>
            </span>

            <input
              id="alarmFadeEnabled"
              type="checkbox"
              ${settings.fade_enabled ? 'checked' : ''}
            >
          </label>

          <div id="alarmFadeOptions">
            <label class="field-label">
              Durée de montée
            </label>

            <div
              class="alarm-choice-grid"
              data-alarm-setting="fadeDuration"
            >
              <button
                type="button"
                class="alarm-choice ${active(settings.fade_duration, 60)}"
                data-value="60"
              >
                1 min
              </button>

              <button
                type="button"
                class="alarm-choice ${active(settings.fade_duration, 120)}"
                data-value="120"
              >
                2 min
              </button>

              <button
                type="button"
                class="alarm-choice ${active(settings.fade_duration, 300)}"
                data-value="300"
              >
                5 min
              </button>
            </div>

            <label class="field-label">
              Volume de départ
            </label>

            <div
              class="alarm-choice-grid"
              data-alarm-setting="initialVolume"
            >
              <button
                type="button"
                class="alarm-choice ${active(settings.initial_volume, 10)}"
                data-value="10"
              >
                10 %
              </button>

              <button
                type="button"
                class="alarm-choice ${active(settings.initial_volume, 20)}"
                data-value="20"
              >
                20 %
              </button>

              <button
                type="button"
                class="alarm-choice ${active(settings.initial_volume, 30)}"
                data-value="30"
              >
                30 %
              </button>
            </div>

            <label class="field-label">
              Courbe de montée
            </label>

            <div
              class="alarm-curve-grid"
              data-alarm-setting="fadeCurve"
            >
              <button
                type="button"
                class="alarm-choice alarm-curve-choice ${active(settings.fade_curve, 'linear')}"
                data-value="linear"
              >
                <svg viewBox="0 0 100 60">
                  <path d="M10 50 L90 10"></path>
                </svg>
                <span>Linéaire</span>
              </button>

              <button
                type="button"
                class="alarm-choice alarm-curve-choice ${active(settings.fade_curve, 'ease_in')}"
                data-value="ease_in"
              >
                <svg viewBox="0 0 100 60">
                  <path d="M10 50 C45 50 70 40 90 10"></path>
                </svg>
                <span>Départ doux</span>
              </button>

              <button
                type="button"
                class="alarm-choice alarm-curve-choice ${active(settings.fade_curve, 'ease_out')}"
                data-value="ease_out"
              >
                <svg viewBox="0 0 100 60">
                  <path d="M10 50 C25 20 55 10 90 10"></path>
                </svg>
                <span>Arrivée douce</span>
              </button>

              <button
                type="button"
                class="alarm-choice alarm-curve-choice ${active(settings.fade_curve, 'ease_in_out')}"
                data-value="ease_in_out"
              >
                <svg viewBox="0 0 100 60">
                  <path d="M10 50 C30 50 35 10 90 10"></path>
                </svg>
                <span>Progressive</span>
              </button>
            </div>

            <div class="alarm-target-volume">
              Volume cible : ${settings.max_volume} %
            </div>
          </div>
        </section>

        <button
          id="saveAlarm"
          class="large-button"
        >
          Enregistrer le réveil
        </button>

        <div
          id="alarmMessage"
          class="connection-message"
        ></div>
      </main>
    `

    bindNavigation()

    const fadeCheckbox =
      document.querySelector('#alarmFadeEnabled')

    const fadeOptions =
      document.querySelector('#alarmFadeOptions')

    const updateFadeVisibility = () => {
      fadeOptions.hidden = !fadeCheckbox.checked
    }

    updateFadeVisibility()

    fadeCheckbox.addEventListener(
      'change',
      updateFadeVisibility,
    )

    document
      .querySelectorAll('[data-alarm-setting]')
      .forEach(group => {
        group.addEventListener('click', event => {
          const button =
            event.target.closest(
              'button[data-value]',
            )

          if (!button || !group.contains(button)) {
            return
          }

          group
            .querySelectorAll('button[data-value]')
            .forEach(item => {
              item.classList.remove('active')
            })

          button.classList.add('active')
        })
      })

    const selectedValue = setting =>
      document.querySelector(
        `[data-alarm-setting="${setting}"] ` +
        'button.active',
      )?.dataset.value

    document
      .querySelector('#saveAlarm')
      .addEventListener('click', async () => {
        const message =
          document.querySelector('#alarmMessage')

        message.textContent = 'Enregistrement…'

        try {
          const result = await api(
            'PUT',
            '/alarm',
            {
              time:
                document
                  .querySelector('#alarmTime')
                  .value,

              mode:
                document
                  .querySelector('#alarmSource')
                  .value,

              settings: {
                fade_enabled:
                  fadeCheckbox.checked,

                fade_duration:
                  Number(
                    selectedValue('fadeDuration')
                    || 120,
                  ),

                initial_volume:
                  Number(
                    selectedValue('initialVolume')
                    || 10,
                  ),

                fade_curve:
                  selectedValue('fadeCurve')
                  || 'linear',
              },
            },
          )

          message.className =
            'connection-message success'

          message.textContent =
            `Enregistré · ${result.next_alarm}`

        } catch (error) {
          message.className =
            'connection-message failure'

          message.textContent = error.message
        }
      })

  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Réveil')}
        ${errorCard(error.message)}
      </main>
    `

    bindNavigation()
  }
}

/* ================================================================
   ANTI-VEILLE
   ================================================================ */

async function renderSleep() {
  loading('Anti-veille')

  try {
    const sleep = await api('GET', '/sleep')
    const sources = await loadSources(sleep.sleep_source)

    app.innerHTML = `
      <main class="app-shell">
        ${header('Anti-veille')}

        <section class="detail-card">
          <div class="detail-eyebrow">
            Prochaine extinction
          </div>

          <div class="big-status">
            ${esc(sleep.time_until)}
          </div>

          <label class="field-label" for="sleepTime">
            Heure
          </label>

          <input
            id="sleepTime"
            class="text-input time-input"
            type="time"
            value="${esc(sleep.sleep_time)}"
          >

          <label class="field-label" for="sleepSource">
            Source
          </label>

          <select
            id="sleepSource"
            class="text-input select-input"
          >
            ${optionHtml(sources, sleep.sleep_source)}
          </select>

          <div class="field-label">
            Durée
          </div>

          <div class="choice-row" id="durationChoices">
            ${[
              ['900', '15 min'],
              ['2100', '35 min'],
              ['3000', '50 min'],
            ].map(([value, label]) => `
              <button
                class="choice-button
                ${sleep.duration === value ? 'selected' : ''}"
                data-duration="${value}"
              >
                ${label}
              </button>
            `).join('')}
          </div>

          <label class="toggle-row">
            <span>Fondu progressif</span>

            <input
              id="fadeEnabled"
              type="checkbox"
              ${sleep.fade_enabled === '1' ? 'checked' : ''}
            >
          </label>

          <label class="field-label" for="sleepCurve">
            Courbe du fondu
          </label>

          <select
            id="sleepCurve"
            class="text-input select-input"
          >
            <option value="linear"
              ${sleep.curve === 'linear' ? 'selected' : ''}>
              Linéaire
            </option>

            <option value="ease_in"
              ${sleep.curve === 'ease_in' ? 'selected' : ''}>
              Douce au début
            </option>

            <option value="ease_out"
              ${sleep.curve === 'ease_out' ? 'selected' : ''}>
              Douce à la fin
            </option>

            <option value="ease_in_out"
              ${sleep.curve === 'ease_in_out' ? 'selected' : ''}>
              Douce début et fin
            </option>
          </select>

          <button
            id="saveSleep"
            class="large-button"
          >
            Enregistrer l'anti-veille
          </button>

          <div
            id="sleepMessage"
            class="connection-message"
          ></div>
        </section>
      </main>
    `

    bindNavigation()

    let duration = sleep.duration

    document
      .querySelectorAll('[data-duration]')
      .forEach(button => {
        button.addEventListener('click', () => {
          duration = button.dataset.duration

          document
            .querySelectorAll('[data-duration]')
            .forEach(item => {
              item.classList.toggle(
                'selected',
                item === button,
              )
            })
        })
      })

    document
      .querySelector('#saveSleep')
      .addEventListener('click', async () => {
        const message =
          document.querySelector('#sleepMessage')

        message.textContent = 'Enregistrement…'

        try {
          const result = await api(
            'PUT',
            '/sleep',
            {
              time:
                document.querySelector('#sleepTime').value,

              source:
                document.querySelector('#sleepSource').value,

              fade_enabled:
                document.querySelector('#fadeEnabled').checked
                  ? '1'
                  : '0',

              duration,

              curve:
                document.querySelector('#sleepCurve').value,
            },
          )

          message.className =
            'connection-message success'

          message.textContent =
            `Enregistré · ${result.time_until}`
        } catch (error) {
          message.className =
            'connection-message failure'

          message.textContent = error.message
        }
      })
  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Anti-veille')}
        ${errorCard(error.message)}
      </main>
    `

    bindNavigation()
  }
}

/* ================================================================
   LECTEUR
   ================================================================ */

function playerMenu() {
  return `
    <section class="section-menu">
      <button class="section-button" data-route="radios">
        <span class="section-icon">📻</span>
        <span>Radios</span>
        <span class="chevron">›</span>
      </button>

      <button class="section-button" data-route="playlists">
        <span class="section-icon">🎵</span>
        <span>Playlists</span>
        <span class="chevron">›</span>
      </button>

      <button class="section-button" data-route="youtube">
        <span class="section-icon">▶</span>
        <span>YouTube</span>
        <span class="chevron">›</span>
      </button>
    </section>
  `
}

async function refreshPlayer() {
  try {
    const state = await api('GET', '/player/status')
    connected = true

    const runtime = state.runtime || {}

    const status =
      document.querySelector('#playerStatus')

    if (!status) return

    status.textContent =
      STATUS_LABELS[state.status] ||
      state.status ||
      '—'

    document.querySelector('#mediaTitle').textContent =
      runtime.media_title || 'Aucun média'

    const details = []

    if (
      runtime.playlist_index != null &&
      runtime.playlist_count
    ) {
      details.push(
        `${runtime.playlist_index}/${runtime.playlist_count}`,
      )
    }

    if (runtime.volume != null) {
      details.push(
        `Volume ${Math.round(runtime.volume)}%`,
      )
    }

    document.querySelector('#mediaMeta').textContent =
      details.join(' · ')

    const progress =
      runtime.duration_seconds > 0
        ? Math.min(
            100,
            Math.max(
              0,
              runtime.position_seconds /
                runtime.duration_seconds *
                100,
            ),
          )
        : 0

    document.querySelector('#playerProgress').style.width =
      `${progress}%`
  } catch {
    const status =
      document.querySelector('#playerStatus')

    if (status) {
      status.textContent = 'Hors ligne'
    }
  }
}

async function playerCommand(path, data) {
  await api('POST', path, data)

  await new Promise(resolve =>
    setTimeout(resolve, 300),
  )

  await refreshPlayer()
}

function renderPlayer() {
  clearPoll()

  app.innerHTML = `
    <main class="app-shell">
      ${header('Lecteur')}

      <section class="detail-card">
        <div class="detail-eyebrow">
          Lecture en cours
        </div>

        <div
          id="playerStatus"
          class="player-status"
        >
          Chargement…
        </div>

        <div
          id="mediaTitle"
          class="media-title"
        >
          —
        </div>

        <div
          id="mediaMeta"
          class="media-meta"
        ></div>

        <div class="progress-track">
          <div
            id="playerProgress"
            class="progress-value"
          ></div>
        </div>
      </section>

      <section class="transport-card">
        <button
          class="transport-button"
          data-command="/player/previous"
        >
          ⏮
        </button>

        <button
          class="transport-button primary"
          data-command="/player/pause"
        >
          ⏯
        </button>

        <button
          class="transport-button"
          data-command="/player/next"
        >
          ⏭
        </button>

        <button
          class="transport-button danger-small"
          data-command="/player/stop"
        >
          ■
        </button>
      </section>

      ${playerMenu()}

      <div
        id="playerError"
        class="connection-message failure"
      ></div>
    </main>
  `

  bindNavigation()

  document
    .querySelectorAll('[data-command]')
    .forEach(button => {
      button.addEventListener('click', async () => {
        try {
          await playerCommand(
            button.dataset.command,
          )
        } catch (error) {
          document.querySelector(
            '#playerError',
          ).textContent = error.message
        }
      })
    })

  refreshPlayer()

  playerPoll = setInterval(
    refreshPlayer,
    1500,
  )
}

/* ================================================================
   RADIOS
   ================================================================ */

async function renderRadios() {
  loading('Radios', 'player')

  try {
    const data = await api('GET', '/radios')
    const stations = data.stations || {}

    const cards = Object
      .entries(stations)
      .map(([id, station]) => `
        <button
          class="media-list-item"
          data-station="${esc(id)}"
        >
          <span class="media-list-icon">📻</span>

          <span class="media-list-main">
            ${esc(station.label || id)}
          </span>

          <span class="play-glyph">▶</span>
        </button>
      `)
      .join('')

    app.innerHTML = `
      <main class="app-shell">
        ${header('Radios', 'player')}

        <section class="media-list">
          ${cards || '<div class="empty-state">Aucune radio.</div>'}
        </section>

        <div
          id="radioMessage"
          class="connection-message"
        ></div>
      </main>
    `

    bindNavigation()

    document
      .querySelectorAll('[data-station]')
      .forEach(button => {
        button.addEventListener('click', async () => {
          const message =
            document.querySelector('#radioMessage')

          message.textContent = 'Lancement…'

          try {
            await api(
              'POST',
              '/player/radio',
              {
                station_id:
                  button.dataset.station,
              },
            )

            message.className =
              'connection-message success'

            message.textContent =
              'Radio lancée.'
          } catch (error) {
            message.className =
              'connection-message failure'

            message.textContent =
              error.message
          }
        })
      })
  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Radios', 'player')}
        ${errorCard(error.message)}
      </main>
    `

    bindNavigation()
  }
}

/* ================================================================
   PLAYLISTS
   ================================================================ */

async function renderPlaylists() {
  loading('Playlists', 'player')

  try {
    const data = await api('GET', '/playlists')
    const playlists = data.playlists || []

    app.innerHTML = `
      <main class="app-shell">
        ${header('Playlists', 'player')}

        <section class="media-list">
          ${playlists.map(playlist => `
            <div class="playlist-card">
              <div
                class="playlist-name"
              >
                ${esc(playlist.label)}
              </div>

              <div class="playlist-actions">
                <button
                  class="mini-button"
                  data-random="${esc(playlist.id)}"
                >
                  Aléatoire
                </button>

                <button
                  class="mini-button"
                  data-play="${esc(playlist.id)}"
                >
                  Lire
                </button>

                <button
                  class="mini-button secondary"
                  data-route="tracks:${encodeURIComponent(playlist.id)}"
                >
                  Morceaux
                </button>
              </div>
            </div>
          `).join('')}
        </section>

        <div
          id="playlistMessage"
          class="connection-message"
        ></div>
      </main>
    `

    bindNavigation()

    document
      .querySelectorAll('[data-random]')
      .forEach(button => {
        button.addEventListener('click', () => {
          launchPlaylist(
            button.dataset.random,
            'random',
          )
        })
      })

    document
      .querySelectorAll('[data-play]')
      .forEach(button => {
        button.addEventListener('click', () => {
          launchPlaylist(
            button.dataset.play,
            'playlist',
          )
        })
      })
  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Playlists', 'player')}
        ${errorCard(error.message)}
      </main>
    `

    bindNavigation()
  }
}

async function launchPlaylist(
  playlistId,
  mode,
  startFile,
) {
  const message =
    document.querySelector('#playlistMessage') ||
    document.querySelector('#trackMessage')

  if (message) {
    message.textContent = 'Lancement…'
  }

  try {
    await api(
      'POST',
      '/player/playlist',
      {
        playlist_id: playlistId,
        mode,
        ...(startFile
          ? { start_file: startFile }
          : {}),
      },
    )

    if (message) {
      message.className =
        'connection-message success'

      message.textContent =
        'Lecture lancée.'
    }
  } catch (error) {
    if (message) {
      message.className =
        'connection-message failure'

      message.textContent =
        error.message
    }
  }
}

async function renderTracks(playlistId) {
  loading('Morceaux', 'playlists')

  try {
    const data = await api(
      'GET',
      `/playlists/${encodeURIComponent(playlistId)}/files`,
    )

    const files = data.files || []

    app.innerHTML = `
      <main class="app-shell">
        ${header('Morceaux', 'playlists')}

        <section class="media-list">
          ${files.map(file => `
            <button
              class="track-item"
              data-file="${esc(file.path)}"
            >
              <span class="track-label">
                ${esc(file.label)}
              </span>

              <span class="track-size">
                ${esc(file.size_label)}
              </span>

              <span class="play-glyph">
                ▶
              </span>
            </button>
          `).join('') ||
          '<div class="empty-state">Aucun morceau.</div>'}
        </section>

        <div
          id="trackMessage"
          class="connection-message"
        ></div>
      </main>
    `

    bindNavigation()

    document
      .querySelectorAll('[data-file]')
      .forEach(button => {
        button.addEventListener('click', () => {
          launchPlaylist(
            playlistId,
            'playlist',
            button.dataset.file,
          )
        })
      })
  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Morceaux', 'playlists')}
        ${errorCard(error.message)}
      </main>
    `

    bindNavigation()
  }
}

/* ================================================================
   YOUTUBE
   ================================================================ */

function renderYoutube() {
  app.innerHTML = `
    <main class="app-shell">
      ${header('YouTube', 'player')}

      <section class="detail-card">
        <div class="detail-eyebrow">
          Lecture directe
        </div>

        <label class="field-label" for="youtubeUrl">
          Lien YouTube
        </label>

        <input
          id="youtubeUrl"
          class="text-input"
          type="url"
          placeholder="https://youtu.be/..."
        >

        <button
          id="youtubePlay"
          class="large-button"
        >
          Lire
        </button>

        <div
          id="youtubeMessage"
          class="connection-message"
        ></div>
      </section>
    </main>
  `

  bindNavigation()

  document
    .querySelector('#youtubePlay')
    .addEventListener('click', async () => {
      const url =
        document.querySelector('#youtubeUrl')
          .value
          .trim()

      const message =
        document.querySelector('#youtubeMessage')

      message.textContent = 'Lancement…'

      try {
        await api(
          'POST',
          '/player/youtube',
          { url },
        )

        message.className =
          'connection-message success'

        message.textContent =
          'Lecture YouTube lancée.'
      } catch (error) {
        message.className =
          'connection-message failure'

        message.textContent =
          error.message
      }
    })
}

/* ================================================================
   CONFIG PI / SYSTEME
   ================================================================ */

async function renderConfig() {
  loading('Config Pi')

  let system = null

  try {
    system = await api('GET', '/system')
  } catch {
    // La configuration serveur doit rester accessible.
  }

  const wifi = system?.wifi || {}
  const cpu = system?.cpu || {}
  const ram = system?.ram || {}
  const storage = system?.storage || {}

  app.innerHTML = `
    <main class="app-shell">
      ${header('Config Pi')}

      <section class="detail-card">
        <div class="detail-eyebrow">
          Serveur
        </div>

        <label class="field-label" for="serverInput">
          Adresse
        </label>

        <input
          id="serverInput"
          class="text-input"
          value="${esc(getServer())}"
          spellcheck="false"
        >

        <button
          id="saveServer"
          class="large-button"
        >
          Enregistrer et tester
        </button>

        <div
          id="serverMessage"
          class="connection-message"
        ></div>
      </section>

      <section class="section-menu">
        <button
          class="section-button"
          data-route="config-playlists"
        >
          <span class="section-icon">♫</span>
          <span>Playlists YouTube</span>
          <span class="chevron">›</span>
        </button>
      </section>

      ${
        system
          ? `
            <section class="system-grid">
              <div class="system-card">
                <div class="system-label">Wi-Fi</div>
                <div class="system-value">
                  ${esc(wifi.ssid || '—')}
                </div>
                <div class="system-sub">
                  ${esc(wifi.quality || '—')}
                  ${wifi.signal_dbm != null
                    ? ` · ${wifi.signal_dbm} dBm`
                    : ''}
                </div>
              </div>

              <div class="system-card">
                <div class="system-label">CPU</div>
                <div class="system-value">
                  ${cpu.percent ?? '—'} %
                </div>
                <div class="system-sub">
                  ${cpu.temperature ?? '—'} °C
                </div>
              </div>

              <div class="system-card">
                <div class="system-label">RAM</div>
                <div class="system-value">
                  ${ram.percent ?? '—'} %
                </div>
                <div class="system-sub">
                  ${esc(ram.used_label || '—')}
                  / ${esc(ram.total_label || '—')}
                </div>
              </div>

              <div class="system-card">
                <div class="system-label">
                  Stockage
                </div>

                <div class="system-value">
                  ${storage.percent ?? '—'} %
                </div>

                <div class="system-sub">
                  ${esc(storage.free_label || '—')}
                  libres
                </div>
              </div>
            </section>
          `
          : ''
      }
    </main>
  `

  bindNavigation()

  document
    .querySelector('#saveServer')
    .addEventListener('click', async () => {
      const input =
        document.querySelector('#serverInput')

      const message =
        document.querySelector('#serverMessage')

      setServer(input.value)
      input.value = getServer()

      message.textContent = 'Connexion…'

      const ok = await checkConnection()

      message.className =
        `connection-message ${
          ok ? 'success' : 'failure'
        }`

      message.textContent =
        ok
          ? 'Serveur connecté.'
          : 'Serveur indisponible.'
    })
}


/* ================================================================
   ANDROID_PLAYLIST_ADMIN_001
   ================================================================ */

async function renderPlaylistAdmin() {
  loading('Playlists YouTube', 'config')

  try {
    const result = await api('GET', '/playlists/manage')
    const playlists = result.playlists || []

    app.innerHTML = `
      <main class="app-shell">
        ${header('Playlists YouTube', 'config')}

        <section class="detail-card">
          <div class="detail-eyebrow">Synchronisation</div>
          <div class="playlist-admin-help">
            Gérez les playlists du Raspberry Pi et leurs
            préférences de mise à jour.
            La synchronisation V2 est disponible pour toutes les playlists.
          </div>
        </section>

        <section class="playlist-admin-list">
          ${playlists.map(item => `
            <div class="playlist-admin-card">
              <div class="playlist-admin-top">
                <div class="playlist-admin-info">
                  <div class="playlist-name">
                    ${esc(item.label)}
                  </div>
                  <div class="playlist-admin-meta">
                    ${esc(item.id)} ·
                    ${Number(item.local_count || 0)} morceaux locaux
                  </div>
                </div>

                <button
                  class="mini-button secondary"
                  data-route="config-playlist:${encodeURIComponent(item.id)}"
                >
                  Modifier
                </button>
              </div>

              <label class="toggle-row">
                <span>
                  Synchronisation auto
                  <small class="playlist-admin-caption">
                    Préférence enregistrée
                  </small>
                </span>
                <input
                  type="checkbox"
                  data-auto-id="${esc(item.id)}"
                  ${item.auto_sync ? 'checked' : ''}
                >
              </label>

              <div class="playlist-sync-row">
                
                  <button
                    type="button"
                    class="mini-button"
                    data-sync-id="${esc(item.id)}"
                  >
                    Synchroniser
                  </button>

                  <span
                    class="playlist-sync-status"
                    data-sync-status="${esc(item.id)}"
                  >
                    Chargement...
                  </span>
                
              </div>
            </div>
          `).join('')}
        </section>

        <button
          class="large-button playlist-admin-add"
          data-route="config-playlist:new"
        >
          + Ajouter une playlist
        </button>

        <div
          id="playlistAdminMessage"
          class="connection-message"
          role="status"
        ></div>

        <p class="playlist-admin-help">
          Les mises à jour automatiques ont lieu chaque jour à 12 h si elles sont activées. Les playlists en cours de lecture ne sont pas remplacées.
        </p>
      </main>
    `

    bindNavigation()

    document
      .querySelectorAll('[data-auto-id]')
      .forEach(checkbox => {
        checkbox.addEventListener('change', async () => {
          const item = playlists.find(
            entry => entry.id === checkbox.dataset.autoId
          )

          if (!item) return

          const enabled = checkbox.checked
          const message =
            document.querySelector('#playlistAdminMessage')

          checkbox.disabled = true
          message.textContent = 'Enregistrement…'

          try {
            await api(
              'PUT',
              `/playlists/manage/${encodeURIComponent(item.id)}`,
              { auto_sync: enabled },
            )

            item.auto_sync = enabled
            message.className = 'connection-message success'
            message.textContent =
              `Préférence enregistrée : ${item.label}`
          } catch (error) {
            checkbox.checked = !enabled
            message.className = 'connection-message failure'
            message.textContent = error.message
          } finally {
            checkbox.disabled = false
          }
        })
      })


    // ANDROID_PLAYLIST_REVEIL_004
    // ANDROID_PLAYLIST_SYNC_003

    const syncButtons = Array.from(
      document.querySelectorAll('[data-sync-id]')
    )

    const currentScreen = () =>
      window.location.hash === '#config-playlists' &&
      syncButtons.every(button => button.isConnected)

    const launching = new Set()

    const syncLabel = id =>
      document.querySelector(
        `[data-sync-status="${id}"]`
      )

    const refreshSync = async () => {
      if (!currentScreen()) return

      await Promise.all(syncButtons.map(async button => {
        const id = button.dataset.syncId
        const label = syncLabel(id)

        if (!label) return

        try {
          const state = await api(
            'GET',
            `/playlists/manage/${encodeURIComponent(id)}/sync/status`,
          )

          if (!currentScreen()) return

          const names = {
            idle: 'En attente',
            running: 'En cours',
            success: 'Termin\u00e9e',
            error: 'Erreur',
            legacy: 'Cron historique',
          }

          const status =
            names[state.status] || state.status || 'Inconnu'

          const detail = state.error || state.phase || ''

          label.textContent = detail
            ? `${status} - ${detail}`
            : status

          button.disabled =
            launching.has(id) || state.status === 'running'

        } catch (error) {
          if (!currentScreen()) return

          label.textContent =
            `Statut indisponible : ${error.message}`

          button.disabled = launching.has(id)
        }
      }))
    }

    for (const button of syncButtons) {
      button.addEventListener('click', async () => {
        const id = button.dataset.syncId
        const label = syncLabel(id)

        if (
          !label ||
          !currentScreen() ||
          launching.has(id) ||
          button.disabled
        ) return

        launching.add(id)
        button.disabled = true
        label.textContent = 'Lancement...'

        try {
          await api(
            'POST',
            `/playlists/manage/${encodeURIComponent(id)}/sync`,
          )

          if (currentScreen()) {
            label.textContent = 'Synchronisation lancee'
          }

        } catch (error) {
          if (currentScreen()) {
            label.textContent = error.message
          }

        } finally {
          launching.delete(id)

          if (currentScreen()) {
            setTimeout(refreshSync, 1000)
          }
        }
      })
    }

    const pollSync = async () => {
      if (!currentScreen()) return

      await refreshSync()

      if (currentScreen()) {
        setTimeout(pollSync, 3000)
      }
    }

    void pollSync()

  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Playlists YouTube', 'config')}
        ${errorCard(error.message)}
      </main>
    `
    bindNavigation()
  }
}

async function renderPlaylistAdminForm(playlistId) {
  const creating = playlistId === 'new'

  loading(
    creating ? 'Ajouter une playlist' : 'Modifier la playlist',
    'config-playlists',
  )

  try {
    let current = {
      id: '',
      label: '',
      url: '',
      auto_sync: false,
    }

    if (!creating) {
      const result = await api('GET', '/playlists/manage')
      const found = (result.playlists || [])
        .find(item => item.id === playlistId)

      if (!found) {
        throw new Error('Playlist inconnue')
      }

      current = found
    }

    app.innerHTML = `
      <main class="app-shell">
        ${header(
          creating ? 'Ajouter une playlist' : 'Modifier',
          'config-playlists',
        )}

        <form id="playlistAdminForm" class="detail-card">
          <div class="detail-eyebrow">
            ${creating ? 'Nouvelle playlist' : esc(current.id)}
          </div>

          ${creating ? `
            <label class="field-label" for="playlistEditId">
              Identifiant
            </label>
            <input
              id="playlistEditId"
              class="text-input"
              placeholder="ma_playlist"
              required
              maxlength="40"
              pattern="[a-z0-9_-]{2,40}"
              autocomplete="off"
              spellcheck="false"
            >
            <div class="playlist-admin-caption">
              Lettres minuscules, chiffres, tirets ou underscores.
            </div>
          ` : ''}

          <label class="field-label" for="playlistEditLabel">
            Nom affiché
          </label>
          <input
            id="playlistEditLabel"
            class="text-input"
            value="${esc(current.label)}"
            required
            maxlength="100"
          >

          <label class="field-label" for="playlistEditUrl">
            URL de la playlist YouTube
          </label>
          <input
            id="playlistEditUrl"
            class="text-input"
            type="url"
            value="${esc(current.url)}"
            placeholder="https://www.youtube.com/playlist?list=..."
            required
            spellcheck="false"
          >

          <label class="toggle-row">
            <span>
              Synchronisation automatique
              <small class="playlist-admin-caption">
                Préférence pour le futur planificateur
              </small>
            </span>
            <input
              id="playlistEditAuto"
              type="checkbox"
              ${current.auto_sync ? 'checked' : ''}
            >
          </label>

          <button
            id="playlistEditSave"
            type="submit"
            class="large-button"
          >
            ${creating ? 'Créer la playlist' : 'Enregistrer'}
          </button>

          <div
            id="playlistEditMessage"
            class="connection-message"
            role="status"
          ></div>
        </form>
      </main>
    `

    bindNavigation()

    document
      .querySelector('#playlistAdminForm')
      .addEventListener('submit', async event => {
        event.preventDefault()

        const button =
          document.querySelector('#playlistEditSave')
        const message =
          document.querySelector('#playlistEditMessage')

        const payload = {
          label: document
            .querySelector('#playlistEditLabel').value.trim(),
          url: document
            .querySelector('#playlistEditUrl').value.trim(),
          auto_sync: document
            .querySelector('#playlistEditAuto').checked,
        }

        if (creating) {
          payload.id = document
            .querySelector('#playlistEditId').value.trim()
        }

        button.disabled = true
        message.textContent = 'Enregistrement…'

        try {
          await api(
            creating ? 'POST' : 'PUT',
            creating
              ? '/playlists/manage'
              : `/playlists/manage/${encodeURIComponent(playlistId)}`,
            payload,
          )

          navigate('config-playlists')
        } catch (error) {
          message.className = 'connection-message failure'
          message.textContent = error.message
          button.disabled = false
        }
      })
  } catch (error) {
    app.innerHTML = `
      <main class="app-shell">
        ${header('Playlists YouTube', 'config-playlists')}
        ${errorCard(error.message)}
      </main>
    `
    bindNavigation()
  }
}

/* ================================================================
   ROUTER
   ================================================================ */

async function renderRoute() {
  clearPoll()

  const route =
    window.location.hash.replace('#', '') ||
    'home'

  if (route.startsWith('tracks:')) {
    const id =
      decodeURIComponent(
        route.slice('tracks:'.length),
      )

    await renderTracks(id)
    return
  }

  if (route.startsWith('config-playlist:')) {
    await renderPlaylistAdminForm(
      decodeURIComponent(route.slice('config-playlist:'.length))
    )
    return
  }

  switch (route) {
    case 'alarm':
      await renderAlarm()
      break

    case 'sleep':
      await renderSleep()
      break

    case 'player':
      renderPlayer()
      break

    case 'radios':
      await renderRadios()
      break

    case 'playlists':
      await renderPlaylists()
      break

    case 'youtube':
      renderYoutube()
      break

    case 'config':
      await renderConfig()
      break

    case 'config-playlists':
      await renderPlaylistAdmin()
      break

    default:
      renderHome()
  }
}

window.addEventListener(
  'hashchange',
  renderRoute,
)

await checkConnection()
await renderRoute()


// ANDROID_SHARE_001
// Reception du menu Partager Android.

const MaisonShare = registerPlugin('MaisonShare')
const handledShares = new Set()

function extractSharedYouTubeUrl(text) {
  const candidates =
    String(text || '').match(/https?:\/\/[^\s<>"']+/gi) || []

  for (const candidate of candidates) {
    try {
      const cleaned = candidate.replace(/[),.;!?]+$/, '')
      const parsed = new URL(cleaned)

      const host = parsed.hostname.toLowerCase()
      const path = parsed.pathname

      let videoId = null

      if (host === 'youtu.be') {
        videoId = path.split('/')[1]
      } else if (
        [
          'youtube.com',
          'www.youtube.com',
          'm.youtube.com',
          'music.youtube.com',
        ].includes(host)
      ) {
        if (path === '/watch') {
          videoId = parsed.searchParams.get('v')
        } else {
          const match = path.match(
            /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/
          )
          if (match) videoId = match[1]
        }
      }

      if (/^[A-Za-z0-9_-]{11}$/.test(videoId || '')) {
        return `https://www.youtube.com/watch?v=${videoId}`
      }
    } catch {
      // Essayer le lien suivant.
    }
  }

  return null
}

async function handleNativeYouTubeShare(payload) {
  const id = String(payload?.id || '')

  if (!id || handledShares.has(id)) return

  handledShares.add(id)

  const url = extractSharedYouTubeUrl(payload.text)

  if (!url) {
    window.alert(
      'Aucun lien video YouTube reconnu dans le partage.'
    )
    return
  }

  try {
    await api('POST', '/player/youtube', { url })
    navigate('player')
  } catch (error) {
    window.alert(
      'Envoi au Raspberry Pi impossible : ' +
      (error?.message || String(error))
    )
  }
}

async function setupNativeYouTubeShare() {
  if (!Capacitor.isNativePlatform()) return

  try {
    await MaisonShare.addListener(
      'shareReceived',
      data => {
        void handleNativeYouTubeShare(data)
      },
    )

    const pending = await MaisonShare.consumePendingShare()

    if (pending?.text) {
      void handleNativeYouTubeShare(pending)
    }
  } catch (error) {
    console.error('MaisonShare indisponible', error)
  }
}

void setupNativeYouTubeShare()



/* ================================================================
   ANDROID006_VOLUME_NATIVE
   ================================================================ */

let hardwareVolumeQueue = Promise.resolve()
let hardwareVolumeToastTimer = null

function showHardwareVolumeToast(text, isError = false) {
  let toast = document.querySelector('#hardwareVolumeToast')

  if (!toast) {
    toast = document.createElement('div')
    toast.id = 'hardwareVolumeToast'
    toast.className = 'hardware-volume-toast'
    document.body.appendChild(toast)
  }

  toast.textContent = text
  toast.classList.toggle('error', isError)
  toast.classList.add('visible')

  if (hardwareVolumeToastTimer) {
    clearTimeout(hardwareVolumeToastTimer)
  }

  hardwareVolumeToastTimer = setTimeout(() => {
    toast.classList.remove('visible')
  }, 900)
}

window.addEventListener('maisonVolumeKey', event => {
  const delta =
    event.direction === 'up'
      ? 5
      : event.direction === 'down'
        ? -5
        : 0

  if (!delta) {
    return
  }

  hardwareVolumeQueue = hardwareVolumeQueue
    .then(async () => {
      const response = await api(
        'POST',
        '/player/volume',
        { delta },
      )

      const volume =
        response?.volume ??
        response?.data?.volume

      if (typeof volume === 'number') {
        showHardwareVolumeToast(
          `Volume ${Math.round(volume)} %`,
        )
      } else {
        showHardwareVolumeToast(
          'Volume modifie',
        )
      }
    })
    .catch(error => {
      showHardwareVolumeToast(
        error?.message || 'Lecteur indisponible',
        true,
      )
    })
})
