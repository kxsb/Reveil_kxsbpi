/* PLAYER_YOUTUBE001_C */
export function renderYoutubeScreen(root, headerHtml, api) {
  root.innerHTML = `
    <main class="app-shell youtube-screen">
      ${headerHtml}
      <section class="detail-card youtube-search-card">
        <form id="youtubeSearchForm" class="youtube-search-form">
          <input id="youtubeQuery" class="text-input"
            type="search" aria-label="Recherche YouTube"
            placeholder="Artiste, titre, morceau…"
            minlength="2" maxlength="120" required
            enterkeyhint="search" autocomplete="off">
          <button id="youtubeSearchButton" class="large-button" type="submit">
            Chercher
          </button>
        </form>
        <div id="youtubeSearchMessage" class="connection-message"
          role="status" aria-live="polite"></div>
        <div id="youtubeResults" class="youtube-results"></div>
        <button id="youtubeMore" type="button" class="youtube-more" hidden>Afficher plus</button>
        <div id="youtubePlaybackMessage" class="connection-message"
          role="status" aria-live="polite"></div>
      </section>
      <details class="detail-card youtube-direct-card">
        <summary>Lire un lien YouTube</summary>
        <form id="youtubeDirectForm">
          <label class="field-label" for="youtubeUrl">Lien YouTube</label>
          <input id="youtubeUrl" class="text-input" type="url"
            placeholder="https://youtu.be/..." required>
          <button id="youtubePlay" data-youtube-play
            class="large-button" type="submit">Lire</button>
          <div id="youtubeDirectMessage" class="connection-message"
            role="status" aria-live="polite"></div>
        </form>
      </details>
    </main>
  `

  const screen = root.querySelector('.youtube-screen')
  const $ = selector => screen.querySelector(selector)
  const searchForm = $('#youtubeSearchForm')
  const searchButton = $('#youtubeSearchButton')
  const searchMessage = $('#youtubeSearchMessage')
  const results = $('#youtubeResults')
  let searching = false
  const more = $('#youtubeMore')
  const feedback = $('#youtubePlaybackMessage')
  const direct = $('#youtubePlay')
  const seen = new Set()
  const queue = []
  let query = ''
  let offset = null
  let current = null
  let pending = null
  let failedId = null
  let timer
  let revision = 0

  const active = () => screen.isConnected

  function message(node, text, kind = '') {
    node.className = 'connection-message' + (kind ? ' ' + kind : '')
    node.textContent = text
  }

  function durationLabel(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
    const seconds = Math.floor(value)
    const hours = Math.floor(seconds / 3600)
    const mm = Math.floor(seconds / 60) % 60
    const ss = String(seconds % 60).padStart(2, '0')
    return hours ? `${hours}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`
  }

  function paint() {
    direct.disabled = Boolean(pending)
    for (const button of results.children) {
      const id = button.dataset.id
      const state = pending?.id === id ? 'loading'
        : failedId === id ? 'failed' : current?.id === id ? current.state : 'idle'
      button.disabled = Boolean(pending) || state === 'loading'
      if (button.dataset.state === state) continue
      button.dataset.state = state
      const playing = state === 'playing'
      const paused = state === 'paused'
      const busy = state === 'loading'
      const label = busy ? 'Chargement' : playing ? 'Mettre en pause' : paused ? 'Reprendre' : 'Lire'
      button.setAttribute('aria-label', label + ' — ' + button.querySelector('.youtube-result-title').textContent)
      button.setAttribute('aria-busy', String(busy))
      button.querySelector('.youtube-badge').textContent =
        state === 'failed' ? 'Réessayer' : busy ? 'Chargement…' : playing ? 'En lecture' : paused ? 'En pause' : ''
    }
  }

  function schedule(delay) {
    clearTimeout(timer)
    if (active()) timer = setTimeout(sync, delay)
  }

  async function sync() {
    if (!active()) return
    if (document.hidden) return schedule(1200)
    const version = revision
    let failed = false
    try {
      const { runtime } = await api('GET', '/player/status')
      if (!active() || revision !== version) return
      const id = runtime?.running && runtime.youtube_id
      const state = runtime?.paused ? 'paused'
        : Number.isFinite(runtime?.position_seconds) ? 'playing' : 'loading'
      current = id ? { id, state } : null
      if (id && id === failedId && state !== 'loading') failedId = null
      if (pending && id === pending.id && state !== 'loading') {
        pending = null
        message(feedback, '')
      }
    } catch {
      if (!active() || revision !== version) return
      failed = true
      current = null
    }
    if (pending && Date.now() >= pending.until) {
      failedId = pending.id
      pending = null
      current = null
      message(feedback, 'Lecture non confirmée. Réessaie.', 'failure')
    } else if (failed && !pending) {
      message(feedback, 'État du lecteur indisponible.', 'failure')
    } else if (!failed && feedback.textContent === 'État du lecteur indisponible.') {
      message(feedback, '')
    }
    paint()
    schedule(pending ? 260 : 1800)
  }

  async function play(url, id, status) {
    if (pending || !active()) return
    revision++
    clearTimeout(timer)
    const toggle = id && current?.id === id && current.state !== 'loading'
    failedId = null
    pending = { id, until: Date.now() + 20000 }
    message(feedback, '')
    if (!id) message(status, 'Lancement…')
    paint()
    try {
      if (toggle) {
        const paused = current.state === 'playing'
        await Promise.all([
          api('POST', '/player/youtube/pause', { id, paused }),
          new Promise(resolve => setTimeout(resolve, 220)),
        ])
        current = { id, state: paused ? 'paused' : 'playing' }
        pending = null
      } else {
        await api('POST', '/player/youtube', { url })
        current = null
        if (!id) {
          pending = null
          message(status, 'Lecture demandée.', 'success')
        }
      }
    } catch (error) {
      failedId = id
      pending = null
      current = null
      message(status, error.message || 'Erreur de lecture', 'failure')
    } finally {
      if (active()) {
        paint()
        schedule(150)
      }
    }
  }

  function appendResults() {
    for (const item of queue.splice(0, 5)) {
      const { id, title } = item
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'youtube-result'
      button.dataset.id = id

      const thumb = document.createElement('span')
      thumb.className = 'youtube-thumb'
      const control = document.createElement('span')
      control.className = 'youtube-control'
      control.setAttribute('aria-hidden', 'true')
      const image = document.createElement('img')
      image.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
      image.alt = ''
      image.loading = 'lazy'
      image.decoding = 'async'
      image.addEventListener('error', () => { image.hidden = true })
      thumb.append(image, control)

      const content = document.createElement('span')
      content.className = 'youtube-result-content'
      const name = document.createElement('span')
      name.className = 'youtube-result-title'
      name.textContent = title
      const meta = document.createElement('span')
      meta.className = 'youtube-result-meta'
      const channel = typeof item.channel === 'string' ? item.channel.trim() : ''
      meta.textContent = [channel, durationLabel(item.duration_seconds)].filter(Boolean).join(' · ')
      const badge = document.createElement('span')
      badge.className = 'youtube-badge'
      content.append(name, meta, badge)
      button.append(thumb, content)
      button.addEventListener('click', () => play(
        `https://www.youtube.com/watch?v=${id}`, id, feedback,
      ))
      results.append(button)
    }
    paint()
  }

  async function loadMore() {
    if (searching || !active()) return
    searching = true
    searchButton.disabled = more.disabled = true
    more.textContent = 'Chargement…'
    message(searchMessage, results.children.length ? '' : 'Recherche en cours…')
    try {
      if (queue.length < 5 && offset !== null) {
        const data = await api('GET', '/youtube/search?q=' + encodeURIComponent(query) + '&offset=' + offset)
        if (!active()) return
        if (!Array.isArray(data.results)) throw new Error('Réponse de recherche invalide')
        offset = Number.isInteger(data.next_offset) && data.next_offset > offset ? data.next_offset : null
        for (const item of data.results) {
          if (typeof item?.id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(item.id)
            || seen.has(item.id) || typeof item.title !== 'string' || !item.title.trim()) continue
          seen.add(item.id)
          queue.push(item)
        }
      }
      appendResults()
      message(searchMessage, seen.size || offset !== null ? '' : 'Aucun résultat. Essaie des mots-clés plus courts.')
    } catch (error) {
      if (active()) message(searchMessage, error.message || 'Recherche impossible', 'failure')
    } finally {
      searching = false
      searchButton.disabled = more.disabled = false
      more.hidden = !queue.length && offset === null
      more.textContent = 'Afficher plus'
    }
  }

  more.addEventListener('click', loadMore)
  searchForm.addEventListener('submit', event => {
    event.preventDefault()
    if (searching || !active()) return
    const text = $('#youtubeQuery').value.trim()
    if (text.length < 2 || text.length > 120) {
      message(searchMessage, 'Saisis entre 2 et 120 caractères.', 'failure')
      return
    }
    query = text
    failedId = null
    seen.clear()
    queue.length = 0
    offset = 0
    more.hidden = true
    results.replaceChildren()
    message(feedback, '')
    void loadMore()
    if (!pending) schedule(0)
  })

  $('#youtubeDirectForm').addEventListener('submit', event => {
    event.preventDefault()
    const url = $('#youtubeUrl').value.trim()
    if (url) void play(url, '', $('#youtubeDirectMessage'))
  })
}
