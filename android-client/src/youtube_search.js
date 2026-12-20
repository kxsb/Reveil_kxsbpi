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
  let launching = false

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

  function setPlaybackBusy(value) {
    launching = value
    screen.querySelectorAll('[data-youtube-play]').forEach(button => {
      button.disabled = value
    })
  }

  async function play(url, label, status) {
    if (launching || !active()) return
    setPlaybackBusy(true)
    message(status, 'Lancement…')
    try {
      await api('POST', '/player/youtube', { url })
      if (active()) message(status, 'Lecture demandée' + (label ? ' : ' + label : '.'), 'success')
    } catch (error) {
      if (active()) message(status, error.message || 'Erreur de lecture', 'failure')
    } finally {
      if (active()) setPlaybackBusy(false)
    }
  }

  function renderResults(items) {
    results.replaceChildren()
    const seen = new Set()

    for (const item of items) {
      if (seen.size >= 5) break
      const id = item?.id
      const title = item?.title
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(id)
        || seen.has(id) || typeof title !== 'string' || !title.trim()) continue
      seen.add(id)

      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'youtube-result'
      button.dataset.youtubePlay = ''
      button.disabled = launching
      button.setAttribute('aria-label', 'Lire ' + title)

      const thumb = document.createElement('span')
      thumb.className = 'youtube-thumb'
      thumb.textContent = '▶'
      const image = document.createElement('img')
      image.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
      image.alt = ''
      image.loading = 'lazy'
      image.decoding = 'async'
      image.addEventListener('error', () => { image.hidden = true })
      thumb.append(image)

      const content = document.createElement('span')
      content.className = 'youtube-result-content'
      const name = document.createElement('span')
      name.className = 'youtube-result-title'
      name.textContent = title
      const meta = document.createElement('span')
      meta.className = 'youtube-result-meta'
      const channel = typeof item.channel === 'string' ? item.channel.trim() : ''
      meta.textContent = [channel, durationLabel(item.duration_seconds)].filter(Boolean).join(' · ')
      content.append(name, meta)

      const glyph = document.createElement('span')
      glyph.className = 'play-glyph'
      glyph.textContent = '▶'
      glyph.setAttribute('aria-hidden', 'true')
      button.append(thumb, content, glyph)

      button.addEventListener('click', () => play(
        `https://www.youtube.com/watch?v=${id}`, title, $('#youtubePlaybackMessage'),
      ))
      results.append(button)
    }
    return seen.size
  }

  searchForm.addEventListener('submit', async event => {
    event.preventDefault()
    if (searching || !active()) return
    const query = $('#youtubeQuery').value.trim()
    if (query.length < 2 || query.length > 120) {
      message(searchMessage, 'Saisis entre 2 et 120 caractères.', 'failure')
      return
    }
    searching = true
    searchButton.disabled = true
    results.replaceChildren()
    message(searchMessage, 'Recherche en cours…')

    try {
      const data = await api('GET', '/youtube/search?q=' + encodeURIComponent(query))
      if (!active()) return
      if (!Array.isArray(data.results)) throw new Error('Réponse de recherche invalide')
      const count = renderResults(data.results)
      message(searchMessage, count === 0
        ? 'Aucun résultat. Essaie des mots-clés plus courts.'
        : '')
    } catch (error) {
      if (active()) message(searchMessage, error.message || 'Recherche impossible', 'failure')
    } finally {
      searching = false
      if (active()) searchButton.disabled = false
    }
  })

  $('#youtubeDirectForm').addEventListener('submit', event => {
    event.preventDefault()
    const url = $('#youtubeUrl').value.trim()
    if (url) void play(url, '', $('#youtubeDirectMessage'))
  })
}
