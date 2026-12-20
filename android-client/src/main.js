import { Capacitor, registerPlugin } from '@capacitor/core'
﻿import './style.css'
import { startHomeAudio } from './home_audio.js'
import { renderYoutubeScreen } from './youtube_search.js'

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
  wakeRefresh = null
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
        <button id="wakeCountdown" data-route="alarm"><strong>Prochain réveil…</strong><small></small></button>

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
  homeCountdown()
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

let wakeRefresh = null
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) wakeRefresh?.()
})

function wakeCountdown(model) {
  if (!model.enabled || !model.next_id) return ''
  const mins = model.remaining_minutes
  if (!Number.isInteger(mins) || mins < 0) return ''
  if (mins === 0) return 'Réveil maintenant'
  if (mins < 60) return 'Prochain réveil dans ' + mins + ' min'
  return 'Prochain réveil dans ' + Math.floor(mins/60) + ' h ' + String(mins%60).padStart(2,'0')
}

function homeCountdown() {
  const box = document.querySelector('#wakeCountdown')
  let pending = false
  async function refresh() {
    if (!box?.isConnected || document.hidden || pending) return
    pending = true
    try {
      const model = await api('GET','/alarms')
      if (!box.isConnected) return
      const label = wakeCountdown(model)
      box.querySelector('strong').textContent = label || model.next_alarm
      box.querySelector('small').textContent = label ? model.next_alarm : ''
    } catch {
      if (box.isConnected) {
        box.querySelector('strong').textContent = 'Planning indisponible'
        box.querySelector('small').textContent = ''
      }
    } finally { pending = false }
  }
  wakeRefresh = refresh
  playerPoll = setInterval(refresh,15000)
  void refresh()
}

const weekNames = ['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche']

function repeatLabel(a, model) {
  const pattern = a.days.join('')
  if (!pattern) {
    if (!a.enabled) return 'Une seule fois'
    return 'Une fois · ' + (a.date === model.today ? 'Aujourd’hui' : 'Demain')
  }
  if (pattern === '0123456') return 'Tous les jours'
  if (pattern === '01234') return 'Du lundi au vendredi'
  if (pattern === '56') return 'Week-end'
  return a.days.map(i => a.days.length === 1 ? weekNames[i] : weekNames[i].slice(0,3)).join(' · ')
}

async function renderAlarm(page = '') {
  loading('Réveils')
  const loadingNode = app.firstElementChild
  let model, sources
  try {
    model = await api('GET', '/alarms')
    sources = await loadSources()
  } catch (e) {
    if (loadingNode.isConnected) {
      app.innerHTML = '<main class="app-shell">' + header('Réveils') + errorCard(e.message) + '</main>'
      bindNavigation()
    }
    return
  }
  if (!loadingNode.isConnected) return
  const editing = page && page !== 'sound'
  const alarm = model.alarms.find(a => a.id === page)
  if (editing && page !== 'new' && !alarm) return navigate('alarm')
  const title = page === 'sound' ? 'Son des réveils' : editing ? (alarm ? 'Modifier' : 'Nouveau réveil') : 'Réveils'
  app.innerHTML = `<main class="app-shell wake">
    ${header(title, page ? 'alarm' : 'home')}
    <div id="wakeBody"></div>
    <div role="alert" id="wakeError"></div>
  </main>`
  const root = app.firstElementChild
  const $ = sel => root.querySelector(sel)
  const body = $('#wakeBody')
  const say = text => { $('#wakeError').textContent = text }
  const toggle = (id, on, label) => `<input type="checkbox" class="wake-switch" role="switch"
    aria-label="${esc(label)}" data-toggle="${esc(id)}" ${on ? 'checked' : ''}>`
  let busy = false
  async function commit(payload, sound = false) {
    if (busy) return
    busy = true
    say('')
    body.inert = true
    try {
      const updated = await api('PUT', sound ? '/alarms/sound' : '/alarms',
        sound ? payload : { ...payload, revision:model.revision })
      if (!root.isConnected) return
      if (page) navigate('alarm')
      else { model = updated; list() }
    } catch (err) {
      if (!root.isConnected) return
      if (!page) list()
      say(err.message)
    } finally { body.inert = false; busy = false }
  }

  function list() {
    const rows = [...model.alarms].sort((a,b) => a.time.localeCompare(b.time))
    body.innerHTML = `
      <section class="wake-overview">
        <div><small>${esc(wakeCountdown(model) || 'Prochain réveil')}</small><strong>${esc(model.next_alarm)}</strong></div>
        ${toggle('all',model.enabled,'Activer le planning des réveils')}
      </section>
      ${model.enabled ? '' : '<p class="wake-note">Aucune sonnerie tant que le planning est suspendu.</p>'}
      <div class="wake-tools"><button data-route="alarm/sound">Son commun ›</button>
        <button class="wake-add" data-route="alarm/new">＋ Ajouter</button></div>
      ${rows.map(a => {
        const name = sources.find(s=>s.value===a.mode)?.label || a.mode
        return `<div class="wake-row ${model.next_id===a.id?'soon':''} ${a.enabled && model.enabled?'':'dim'}">
          <button data-route="alarm/${esc(a.id)}">
            <strong>${esc(a.time)}</strong>
            <span>${esc(repeatLabel(a,model))}</span>
            <small>${esc(name)}</small>
          </button>
          ${toggle(a.id,a.enabled,'Réveil de '+a.time+' · '+repeatLabel(a,model))}
        </div>`
      }).join('') || '<p class="wake-note">Ajoute ton premier réveil.</p>'}`
    body.querySelectorAll('[data-route]').forEach(b=>b.onclick=()=>navigate(b.dataset.route))
    body.querySelectorAll('[data-toggle]').forEach(b=>b.onchange=()=>{
      const id=b.dataset.toggle
      void commit({op:id==='all'?'master':'toggle',id,enabled:b.checked})
    })
  }
  bindNavigation()
  if (!page) {
    list()
    let offline = false
    wakeRefresh = async () => {
      if (!root.isConnected || busy || document.hidden) return
      const previous = model
      try {
        const updated = await api('GET','/alarms')
        if (root.isConnected && !busy && model === previous &&
            (offline || updated.next_id !== model.next_id || updated.remaining_minutes !== model.remaining_minutes || updated.revision !== model.revision || updated.clock !== model.clock || updated.today !== model.today)) {
          offline = false
          model = updated
          list()
        }
      } catch { if (root.isConnected && !busy && model === previous) {
        offline = true
        $('.wake-overview small').textContent = 'Planning hors ligne'
      } }
    }
    playerPoll = setInterval(wakeRefresh,15000)
    return
  }
  const choose = (label,id,items,current) => `<label class="field-label" for="${id}">${label}</label>
    <select class="text-input" id="${id}">${optionHtml(items.map(([value,label])=>({value:String(value),label})),String(current))}</select>`
  if (page === 'sound') {
    const s = model.settings
    body.innerHTML = `<section class="detail-card">
      <small>Pour tous les réveils</small>
      <label class="toggle-row">Volume final <output id="vol"></output></label>
      <input id="maxVol" type="range" min="1" max="100" aria-label="Volume final" value="${Number(s.max_volume)}">
      <label class="toggle-row">Montée progressive ${toggle('fade',s.fade_enabled,'Montée progressive')}</label>
      <div id="fadePanel">
        ${choose('Volume de départ','initial',[[10,'10 %'],[20,'20 %'],[30,'30 %']],s.initial_volume)}
        ${choose('Durée','duration',[[60,'1 min'],[120,'2 min'],[300,'5 min']],s.fade_duration)}
        ${choose('Courbe','curve',[['linear','Linéaire'],['ease_in','Départ doux'],['ease_out','Fin douce'],['ease_in_out','Départ et fin doux']],s.fade_curve)}
      </div>
    </section><button class="large-button wake-save">Enregistrer</button>`
    const fade = $('[data-toggle]')
    const draw = () => {
      $('#fadePanel').hidden = !fade.checked
      $('#vol').textContent = $('#maxVol').value + ' %'
    }
    fade.onchange = $('#maxVol').oninput = draw
    draw()
    $('.wake-save').onclick = () => commit({fade_enabled:fade.checked, max_volume:+$('#maxVol').value,
      initial_volume:+$('#initial').value, fade_duration:+$('#duration').value, fade_curve:$('#curve').value},true)
    return
  }
  const a = alarm || {time:'07:30',enabled:true,days:[],mode:sources.find(s=>s.value==='random')?.value || sources[0]?.value}
  const days = new Set(a.days)
  let weekly = days.size>0
  body.innerHTML = `<section class="detail-card wake-edit">
    <input id="wakeTime" type="time" aria-label="Heure du réveil" value="${esc(a.time)}">
    <label class="toggle-row">Activé ${toggle('enabled',a.enabled,'Activer ce réveil')}</label>
    <div class="wake-tabs"><button id="once">Une fois</button><button id="weekly">Récurrent</button></div>
    <p class="wake-note" id="onceNote"></p>
    <div id="weekPanel">
      <div class="wake-days">${weekNames.map((name,i)=>`<button data-day="${i}" aria-label="${name}">${name.slice(0,2)}</button>`).join('')}</div>
      <div class="wake-presets"><button data-days="01234">Semaine</button><button data-days="56">Week-end</button><button data-days="0123456">Tous</button></div>
    </div>
    <label class="field-label" for="wakeSource">Source</label>
    <select id="wakeSource" class="text-input">
      ${sources.some(s=>s.value===a.mode)?'':'<option value="">Choisir une source</option>'}
      ${optionHtml(sources,a.mode)}
    </select>
  </section>
  ${model.enabled?'':'<p class="wake-note">Le planning général est suspendu.</p>'}
  <button class="large-button wake-save">Enregistrer</button>
  ${alarm?'<button class="large-button wake-remove">Supprimer ce réveil</button>':''}`
  function draw() {
    $('#once').setAttribute('aria-pressed',String(!weekly))
    $('#weekly').setAttribute('aria-pressed',String(weekly))
    $('#weekPanel').hidden = !weekly
    $('#onceNote').hidden = weekly
    $('#onceNote').textContent = !$('[data-toggle]').checked ? 'Se programmera à l’activation.' :
      ($('#wakeTime').value > model.clock ? 'Aujourd’hui' : 'Demain') + ' · Se désactive après la sonnerie.'
    body.querySelectorAll('[data-day]').forEach(b=>b.setAttribute('aria-pressed',String(days.has(+b.dataset.day))))
  }
  $('#once').onclick=()=>{weekly=false;draw()}
  $('#weekly').onclick=()=>{weekly=true;draw()}
  $('#wakeTime').oninput=$('[data-toggle]').onchange=draw
  body.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{
    const day=+b.dataset.day
    if(days.has(day)) days.delete(day)
    else days.add(day)
    draw()
  })
  body.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{
    days.clear()
    for(const d of b.dataset.days) days.add(+d)
    draw()
  })
  draw()
  $('.wake-save').onclick=()=>{
    if(weekly && !days.size) return say('Choisis au moins un jour.')
    void commit({op:'save',id:a.id || null,enabled:$('[data-toggle]').checked,time:$('#wakeTime').value,
      mode:$('#wakeSource').value,repeat:weekly?'weekly':'once',days:weekly?[...days]:[]})
  }
  if (alarm) $('.wake-remove').onclick=()=>{
    if(window.confirm('Supprimer le réveil de '+a.time+' ?')) void commit({op:'delete',id:a.id})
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
    const status = document.querySelector('#sleepTime')
      .closest('section').querySelector('.big-status')

    status.insertAdjacentHTML('beforebegin',
      '<label class="wake toggle-row">Programmation<input id="sleepOn" class="wake-switch" role="switch" type="checkbox"></label>')

    const sw = document.querySelector('#sleepOn')
    const save = document.querySelector('#saveSleep')

    sw.checked = sleep.enabled

    sw.onchange = async () => {
      const wanted = sw.checked
      sw.disabled = save.disabled = true

      try {
        const data = await api('PUT','/sleep',{enabled:wanted})
        if(data.enabled !== wanted) throw Error('Etat non confirme')
        status.textContent = data.time_until
      } catch(e) {
        sw.checked = !wanted
        alert(e.message)
      } finally { sw.disabled = save.disabled = false }
    }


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

          sw.checked = result.enabled
          status.textContent = result.time_until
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

let playerRequest = 0
async function refreshPlayer() {
  const media = document.querySelector('#mediaTitle')
  if (!media) return
  const request = ++playerRequest
  try {
    const state = await api('GET', '/player/status')
    if (!media.isConnected || request !== playerRequest) return
    connected = true

    const runtime = state.runtime || {}

    const status =
      document.querySelector('#playerStatus')

    if (!status) return

    status.textContent =
      STATUS_LABELS[state.status] ||
      state.status ||
      '—'

    showPlayerMedia(media, state)

    const details = []

    if (
      state.mode !== 'radio' && runtime.playlist_index != null &&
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
    if (!media.isConnected || request !== playerRequest) return
    if (media.dataset.station) showPlayerMedia(media, {})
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

function bindRadioControls(screen) {
  const buttons = screen.querySelectorAll('[data-station]')
  const feedback = screen.querySelector('#radioMessage')
  let current = null
  let pending = null
  let failed = null
  let timer
  let revision = 0

  function paint() {
    for (const button of buttons) {
      const id = button.dataset.station
      const state = pending ? (pending.id === id ? 'loading' : 'idle')
        : current?.id === id ? current.state : failed === id ? 'failed' : 'idle'
      button.disabled = Boolean(pending)
      if (button.dataset.state === state) continue
      button.dataset.state = state
      button.setAttribute('aria-busy', String(state === 'loading'))
      const action = { loading: 'Chargement', playing: 'Mettre en pause',
        paused: 'Reprendre', idle: 'Écouter', failed: 'Réessayer' }[state]
      button.setAttribute('aria-label', action + ' — ' + button.querySelector('.radio-name').textContent)
      button.querySelector('.youtube-badge').textContent = {
        loading: 'Chargement…', playing: 'En lecture', paused: 'En pause',
        failed: 'Réessayer', idle: '',
      }[state]
    }
  }

  async function readStation() {
    const { mode, station_id, runtime } = await api('GET', '/player/status')
    if (mode !== 'radio' || !station_id || !runtime?.running || runtime.youtube_id) return null
    if (!runtime.paused && !Number.isFinite(runtime.position_seconds)) return null
    return { id: station_id, state: runtime.paused ? 'paused' : 'playing' }
  }

  function schedule(ms) {
    clearTimeout(timer)
    if (screen.isConnected) timer = setTimeout(sync, ms)
  }

  async function sync() {
    if (!screen.isConnected) return
    if (document.hidden) return schedule(1200)
    const version = revision
    let station
    try {
      station = await readStation()
    } catch {
      station = undefined
    }
    if (!screen.isConnected || version !== revision) return
    current = station ?? null
    if (pending && current?.id === pending.id && current.state === pending.goal) {
      pending = null
      feedback.textContent = ''
    }
    if (pending && Date.now() >= pending.until) {
      failed = pending.id === current?.id ? null : pending.id
      pending = null
      feedback.textContent = 'Commande non confirmée. Vérifie la lecture.'
    }
    if (!pending) {
      if (current?.id === failed) {
        failed = null
        feedback.textContent = ''
      }
      if (station === undefined && !failed) feedback.textContent = 'État du lecteur indisponible.'
      if (station !== undefined && feedback.textContent === 'État du lecteur indisponible.') feedback.textContent = ''
    }
    paint()
    schedule(pending ? 300 : 1800)
  }

  for (const button of buttons) {
    button.addEventListener('click', async () => {
      if (pending || !screen.isConnected) return
      const id = button.dataset.station
      const toggle = current?.id === id
      const goal = toggle && current.state === 'playing' ? 'paused' : 'playing'
      revision++
      clearTimeout(timer)
      failed = null
      feedback.textContent = ''
      pending = { id, goal, until: Date.now() + 15000 }
      paint()
      try {
        if (toggle) {
          const fresh = await readStation()
          if (!screen.isConnected) return
          if (fresh?.id !== id) throw new Error('La source a changé. Réessaie.')
          if (fresh.state !== goal) await api('POST', '/player/pause')
        } else {
          await api('POST', '/player/radio', { station_id: id })
        }
      } catch (error) {
        pending = null
        failed = toggle ? null : id
        current = null
        feedback.textContent = error.message || 'Radio indisponible.'
        paint()
      }
      schedule(220)
    })
  }
  schedule(0)
}

const liveStations = new Map([['nova', 'Radio Nova'], ['nova_la_nuit', 'Nova La Nuit'],
  ['pulsar', 'Radio Pulsar'], ['tsf_jazz', 'TSF Jazz'], ['fip', 'FIP'], ['franceculture', 'France Culture'], ['nts_1', 'NTS 1'], ['nts_2', 'NTS 2']])
const liveRequests = new Map()

function liveText(value) {
  return typeof value === 'string' && !/^[-–—\s]*$/.test(value) ? value.trim() : ''
}

async function fetchLive(id) {
  try {
    const data = await api('GET', '/radios/' + id + '/now')
    const meta = data?.metadata
    if (!meta || meta.ok === false || (data.station_id && data.station_id !== id)
      || (meta.station_id && meta.station_id !== id)) return 'Direct indisponible'
    const title = liveText(meta.title)
    const artist = liveText(meta.artist)
    if (!['franceculture', 'nts_1', 'nts_2'].includes(id)) return [artist, title].filter(Boolean).join(' — ') || 'Titre non communiqué'
    return title ? 'Émission · ' + title : 'Émission non communiquée'
  } catch {
    return 'Direct indisponible'
  }
}

function watchLive(node, id) {
  if (node.dataset.liveStation === id) return
  const token = Symbol()
  node.liveToken = token
  node.dataset.liveStation = id
  node.textContent = 'Chargement du direct…'
  const active = () => node.isConnected && node.liveToken === token
  async function update() {
    if (!active()) return
    if (document.hidden) {
      setTimeout(update, 1500)
      return
    }
    let entry = liveRequests.get(id)
    if (!entry || entry.expires <= Date.now()) {
      entry = { expires: Date.now() + 15000, request: fetchLive(id) }
      liveRequests.set(id, entry)
    }
    const text = await entry.request
    if (!active()) return
    if (node.textContent !== text) node.textContent = text
    node.closest('button')?.setAttribute('aria-description', text)
    setTimeout(update, Math.max(1000, entry.expires - Date.now() + 1000))
  }
  void update()
}

function bindRadioLive(screen) {
  for (const button of screen.querySelectorAll('[data-station]')) {
    const id = button.dataset.station
    if (!liveStations.has(id)) continue
    const delay = ['nova', 'nova_la_nuit', 'pulsar', 'tsf_jazz'].indexOf(id)
    const start = () => {
      if (button.isConnected !== false) watchLive(button.querySelector('.radio-live'), id)
    }
    if (delay < 0) start()
    else setTimeout(start, 350 + delay * 500)
  }
}

function showPlayerMedia(node, state) {
  const runtime = state.runtime || {}
  const id = state.station_id
  if (state.mode === 'radio' && runtime.running && !runtime.youtube_id && liveStations.has(id)) {
    if (node.dataset.station === id) return
    node.dataset.station = id
    const station = document.createElement('span')
    station.className = 'player-live-station'
    station.textContent = liveStations.get(id) + ' · En direct'
    const title = document.createElement('span')
    title.className = 'player-live-title'
    title.setAttribute('aria-live', 'polite')
    node.replaceChildren(station, title)
    watchLive(title, id)
  } else {
    delete node.dataset.station
    node.textContent = runtime.media_title || 'Aucun média'
  }
}

async function renderRadios() {
  loading('Radios', 'player')

  const page = app.firstElementChild
  try {
    const data = await api('GET', '/radios')
    if (app.firstElementChild !== page) return
    const stations = data.stations || {}

    const cards = Object
      .entries(stations)
      .map(([id, station]) => `
        <button
          class="media-list-item radio-result"
          data-station="${esc(id)}"
        >
          <span class="media-list-icon">📻</span>

          <span class="media-list-main">
            <span class="radio-name">${esc(station.label || id)}</span>
            <span class="radio-live">${liveStations.has(id) ? 'Chargement du direct…' : ''}</span>
            <span class="youtube-badge"></span>
          </span>

          <span class="youtube-control" aria-hidden="true"></span>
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
          id="radioMessage" role="status"
          class="connection-message failure"
        ></div>
      </main>
    `

    bindNavigation()

    const screen = app.querySelector(".app-shell")
    bindRadioLive(screen)
    bindRadioControls(screen)
  } catch (error) {
    if (app.firstElementChild !== page) return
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

// PLAYER_YOUTUBE001_C
function renderYoutube() {
  renderYoutubeScreen(app, header('YouTube', 'player'), api)
  bindNavigation()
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

  if (route.startsWith('alarm/')) return renderAlarm(route.slice(6))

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
