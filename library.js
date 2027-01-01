/* ═════════════════════════════════════════════════════════
   VARISPEED — biblioteca visual de mídias
   Metadados ficam no localStorage e os bytes de áudio no IndexedDB. Na
   inicialização, apenas entradas que ainda possuem uma fonte válida voltam
   à lista. O grafo projeta somente categorias, nunca arquivos individuais.
   ═════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const KEY = 'varispeed.library.v1';
  const CATEGORY_KEY = 'varispeed.library.categories.v1';
  const TUTORIAL_KEY = 'varispeed.library.tutorial.v1';
  const DB_NAME = 'varispeed.media.v1';
  const DB_STORE = 'audio';
  const LIMIT = 200;
  const CATEGORY_LIMIT = 64;
  const ROOT_ID = 'category:library';
  const FAVORITES_ID = 'category:favorites';
  const model = window.LibraryModel;
  const SELECTED_NODE_ZOOM = 1.35;
  /* modal.js pode não carregar (por exemplo, um servidor aberto antes de o
     arquivo existir). Sem ele os botões continuam funcionando: o modal só
     aparece e some, e a confirmação usa a janela do navegador. */
  /* fallback-start */
  const MODAL_FALLBACK = {
    show: (layer) => { layer.hidden = false; return Promise.resolve(); },
    hide: (layer) => { layer.hidden = true; return Promise.resolve(); },
    isOpen: (layer) => Boolean(layer) && !layer.hidden,
    confirm: ({ title = '', message = '' } = {}) => Promise.resolve(window.confirm([title, message].filter(Boolean).join('\n\n'))),
  };
  /* fallback-end */
  const modal = () => window.Modal || MODAL_FALLBACK;
  const TUTORIAL_EXIT_MS = 420;
  const TUTORIAL_STEPS = Object.freeze([
    {
      kicker: 'Onde ficam',
      title: 'Suas músicas ficam neste computador.',
      body: 'O mapa mostra as categorias. Cada categoria abre uma lista com as músicas e os ajustes de velocidade salvos.',
      signal: 'Mapa, categorias e músicas',
    },
    {
      kicker: 'O mapa',
      title: 'Cada ponto é uma categoria.',
      body: 'Clique em um ponto para ver as músicas dele. Biblioteca reúne todas as músicas, e Favoritas mostra as marcadas com estrela.',
      signal: 'Categoria → lista de músicas',
    },
    {
      kicker: 'Categorias',
      title: 'Crie categorias para organizar.',
      body: 'Use Nova categoria e escolha a categoria de cada música no painel de detalhes. Nenhum arquivo é duplicado.',
      signal: 'Nova categoria → detalhes da música',
    },
    {
      kicker: 'Ouvir',
      title: 'Ouça daqui ou abra no editor.',
      body: 'A capa da música toca sem sair da Biblioteca, e a próxima da lista vem em seguida. Enter ou Abrir no editor leva a música para lá.',
      signal: 'Capa → ouvir, Enter → editor',
    },
  ]);
  const cache = new Map();
  const durable = new Set();
  let items = [];
  let categories = [];
  let activeId = '';
  const SORT_KEY = 'tempo.librarySort';
  let playbackPlaying = false;
  let selectedId = '';
  let browseCategoryId = '';
  let listEnterKey = '';
  let opening = false, openingStays = false;
  let engine = null;
  let resizeTimer = 0;
  let focusFrame = 0;
  let focusSettleFrame = 0;
  let fitFrame = 0;
  let showFrame = 0;
  let viewToken = 0;
  let options = {};
  let mounted = false;
  let dbPromise = null;
  let readyPromise = Promise.resolve();
  let categoryDialogId = '';
  let categoryDialogAssignId = '';
  let categoryDialogReturnFocus = null;
  let tutorialStep = 0;
  let tutorialToken = 0;
  let tutorialTimer = 0;
  let tutorialCloseTimer = 0;
  let tutorialClosing = false;
  let tutorialDismissed = false;

  const $ = (id) => document.getElementById(id);
  const el = {};
  const compactList = window.matchMedia('(max-width: 720px)');
  const now = () => Date.now();
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `media-${now()}-${Math.random().toString(36).slice(2)}`);
  const categoryUid = () => `category:custom:${uid()}`;
  const text = (value, fallback = '') => String(value == null ? fallback : value).trim();
  const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

  function openMediaDb() {
    if (!window.indexedDB) return Promise.reject(new Error('IndexedDB indisponível'));
    if (dbPromise) return dbPromise;
    // Uma falha não fica guardada: a próxima operação tenta abrir de novo.
    const opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        request.result.onclose = () => { dbPromise = null; };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error || new Error('Não foi possível abrir o armazenamento de áudio'));
      request.onblocked = () => reject(new Error('Armazenamento de áudio bloqueado'));
    });
    dbPromise = opening;
    opening.catch(() => { if (dbPromise === opening) dbPromise = null; });
    return opening;
  }

  /* Áudio de uma música que não estava em memória: outra aba salvou, ou o
     armazenamento falhou na abertura do app. */
  async function loadMedia(id) {
    try {
      const db = await openMediaDb();
      const record = await new Promise((resolve, reject) => {
        const request = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!(record?.blob instanceof Blob)) return null;
      cache.set(id, record.blob);
      durable.add(id);
      return record.blob;
    } catch (_) { return null; }
  }

  async function storedMedia() {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const request = tx.objectStore(DB_STORE).getAll();
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
      request.onerror = () => reject(request.error || new Error('Não foi possível ler os áudios'));
    });
  }

  /* Pede ao navegador para não apagar os áudios quando o disco encher. */
  let storageAsked = false;
  function keepStorage() {
    if (storageAsked) return;
    storageAsked = true;
    navigator.storage?.persist?.().catch(() => {});
  }

  async function storeMedia(item, blob) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put({
        id: item.id,
        blob,
        name: text(blob.name, item.fileName),
        type: text(blob.type),
        size: blob.size,
        lastModified: finite(blob.lastModified),
        savedAt: now(),
        // Cópia dos dados da música: se a lista do localStorage se perder,
        // o hydrate recupera a música a partir daqui em vez de apagar o áudio.
        item: { ...item },
      });
      tx.oncomplete = () => { keepStorage(); resolve(); };
      tx.onerror = () => reject(tx.error || new Error('Não foi possível armazenar o áudio'));
      tx.onabort = () => reject(tx.error || new Error('Armazenamento do áudio interrompido'));
    });
  }

  async function deleteStoredMedia(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean))];
    if (!list.length) return;
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      list.forEach((id) => store.delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Não foi possível remover o áudio armazenado'));
      tx.onabort = () => reject(tx.error || new Error('Remoção do áudio interrompida'));
    });
  }

  function read() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.slice(0, LIMIT).map(normalize).filter((item) => item.id && item.title);
    } catch (_) { return []; }
  }

  function normalizeCategory(data = {}) {
    const rawName = Array.from(text(data.name, 'Nova categoria')).slice(0, 40).join('');
    return {
      id: text(data.id).startsWith('category:custom:') ? text(data.id) : categoryUid(),
      name: rawName || 'Nova categoria',
      createdAt: finite(data.createdAt, now()),
      updatedAt: finite(data.updatedAt, finite(data.createdAt, now())),
    };
  }

  function readCategories() {
    try {
      const raw = JSON.parse(localStorage.getItem(CATEGORY_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      const names = new Set();
      return raw.slice(0, CATEGORY_LIMIT).map(normalizeCategory).filter((category) => {
        const key = category.name.toLocaleLowerCase('pt-BR');
        if (!category.id || !category.name || names.has(key)) return false;
        names.add(key);
        return true;
      });
    } catch (_) { return []; }
  }

  /* Músicas que esta aba tirou da lista de propósito (remover, limite, sem
     áudio). Só elas podem sumir da lista salva; as que outra aba salvou e
     esta não conhece são mantidas ao gravar. */
  const removedIds = new Set();
  let storageWarned = false;

  function warnStorage(textValue) {
    if (storageWarned) return;
    storageWarned = true;
    document.dispatchEvent(new CustomEvent('varispeed:status', { detail: { text: textValue } }));
  }

  function write() {
    let ok = true;
    try {
      const known = new Set(items.map((item) => item.id));
      // Outra aba pode ter salvo músicas que esta ainda não conhece.
      const foreign = read().filter((item) => !known.has(item.id) && !removedIds.has(item.id));
      localStorage.setItem(KEY, JSON.stringify([...items, ...foreign].slice(0, LIMIT)));
    } catch (_) { ok = false; }
    try { localStorage.setItem(CATEGORY_KEY, JSON.stringify(categories.slice(0, CATEGORY_LIMIT))); }
    catch (_) { ok = false; }
    // A lista continua em memória e o áudio continua no IndexedDB, de onde
    // a música é recuperada na próxima abertura.
    if (!ok) warnStorage('Não foi possível salvar a lista da Biblioteca neste navegador. As músicas voltam na próxima abertura.');
    return ok;
  }

  /* Outra aba gravou: esta passa a partir da lista nova. Sem isso, a próxima
     gravação daqui apagaria as favoritas e as categorias mudadas lá. */
  function syncFromStorage() {
    categories = readCategories();
    items = read().filter((item) => !removedIds.has(item.id));
    const ids = new Set(items.map((item) => item.id));
    [...cache.keys()].filter((id) => !ids.has(id)).forEach((id) => { cache.delete(id); durable.delete(id); });
    if (!ids.has(activeId)) activeId = '';
    if (!ids.has(selectedId)) selectedId = '';
    if (browseCategoryId && !categoryForId(browseCategoryId)) browseCategoryId = ROOT_ID;
    refresh();
    notifyChange();
  }

  function normalize(data = {}) {
    return {
      id: text(data.id) || uid(),
      title: text(data.title || data.fileName, 'Áudio sem título'),
      fileName: text(data.fileName || data.title, 'audio'),
      sourceType: data.sourceType === 'remote' ? 'remote' : 'local',
      sourceUrl: text(data.sourceUrl),
      sourceAuthRequired: data.sourceAuthRequired === true,
      sourceLabel: text(data.sourceLabel, data.sourceType === 'remote' ? 'LINK' : 'ARQUIVO LOCAL'),
      byline: text(data.byline),
      thumbnail: text(data.thumbnail),
      favorite: data.favorite === true,
      categoryId: text(data.categoryId),
      size: Math.max(0, finite(data.size)),
      lastModified: Math.max(0, finite(data.lastModified)),
      duration: Math.max(0, finite(data.duration)),
      sampleRate: Math.max(0, finite(data.sampleRate)),
      channels: Math.max(0, finite(data.channels)),
      rate: finite(data.rate, 100),
      reverb: Math.min(100, Math.max(0, finite(data.reverb))),
      bass: Math.min(100, Math.max(0, finite(data.bass))),
      spin: Math.min(100, Math.max(0, finite(data.spin))),
      position: Math.max(0, finite(data.position)),
      createdAt: finite(data.createdAt, now()),
      lastOpenedAt: finite(data.lastOpenedAt, now()),
    };
  }

  function sameMedia(a, b) {
    if (b.id && a.id === b.id) return true;
    if (b.sourceType === 'remote' && b.sourceUrl) return a.sourceType === 'remote' && a.sourceUrl === b.sourceUrl;
    const modified = Math.max(0, finite(b.lastModified));
    return a.sourceType === 'local' && b.sourceType !== 'remote' && modified > 0 &&
      a.fileName === text(b.fileName || b.title) && a.size === Math.max(0, finite(b.size)) &&
      a.lastModified === modified;
  }

  const sameBlob = (a, b) => a === b || Boolean(a && b && a.lastModified > 0
    && a.name === b.name && a.size === b.size && a.lastModified === b.lastModified);

  async function record(data = {}, blob = null) {
    await readyPromise;
    const found = items.findIndex((item) => sameMedia(item, data));
    const previous = found >= 0 ? items[found] : null;
    if (!previous && items.length >= LIMIT) {
      document.dispatchEvent(new CustomEvent('varispeed:status', {
        detail: { text: `Limite de ${LIMIT} músicas alcançado. Remova uma da Biblioteca para salvar outra` },
      }));
      return null;
    }
    const item = normalize({
      ...previous,
      ...data,
      lastModified: finite(data.lastModified, finite(blob && blob.lastModified, finite(previous && previous.lastModified))),
      id: previous ? previous.id : (data.id || uid()),
      createdAt: previous ? previous.createdAt : now(),
      lastOpenedAt: now(),
    });

    if (found >= 0) items.splice(found, 1);
    items.unshift(item);
    activeId = item.id;
    // Tocar daqui uma música já guardada não troca a categoria nem a seleção.
    if (!previous && mounted && !el.view.hidden) {
      selectedId = item.id;
      browseCategoryId = item.categoryId || ROOT_ID;
    }
    // O mesmo áudio que já está guardado não precisa ser gravado de novo.
    const stored = durable.has(item.id) && sameBlob(cache.get(item.id), blob);
    if (blob instanceof Blob && !stored) cache.set(item.id, blob);
    write();
    refresh();
    notifyChange();

    if (blob instanceof Blob && !stored) {
      try {
        await storeMedia(item, blob);
        durable.add(item.id);
        /* O arquivo escolhido só pode ser lido enquanto não sai do lugar nem
           muda no disco. Daqui em diante vale a cópia guardada. */
        await loadMedia(item.id);
        refreshDetails();
      } catch (_) {
        durable.delete(item.id);
        document.dispatchEvent(new CustomEvent('varispeed:status', {
          detail: { text: `Não foi possível guardar o áudio de ${item.title}. Ele fica na Biblioteca só até fechar o app.` },
        }));
      }
    }

    return item;
  }

  async function hydrate(savedItems) {
    cache.clear();
    durable.clear();
    let records = [];
    try { records = await storedMedia(); }
    catch (_) {
      /* Não deu para ler, o que é diferente de não haver áudio. A lista fica
         como está, sem gravar nada; abrir uma música tenta ler de novo. */
      items = savedItems;
      refresh();
      notifyChange();
      if (savedItems.length) warnStorage('Não foi possível ler os áudios da Biblioteca agora. Recarregue a página para tentar de novo.');
      return;
    }

    records.forEach((record) => {
      if (!record || !record.id || !(record.blob instanceof Blob)) return;
      cache.set(record.id, record.blob);
      durable.add(record.id);
    });

    const categoryIds = new Set(categories.map((category) => category.id));
    const playable = (item) => cache.has(item.id) || (item.sourceType === 'remote' && item.sourceUrl);
    const lost = savedItems.filter((item) => !playable(item));
    lost.forEach((item) => removedIds.add(item.id));
    if (lost.length) warnStorage(lost.length === 1
      ? `${lost[0].title} saiu da Biblioteca: o áudio não chegou a ser guardado. Importe de novo`
      : `${lost.length} músicas saíram da Biblioteca: o áudio não chegou a ser guardado. Importe de novo`);
    const kept = savedItems.filter(playable);
    /* Áudio guardado sem música na lista: a lista do localStorage se perdeu
       (cota cheia, outra aba gravou por cima). Nunca apagar: a música volta
       com os dados guardados junto do áudio, ou só com o nome do arquivo. */
    const keptIds = new Set(kept.map((item) => item.id));
    const recovered = records
      .filter((record) => record && record.id && record.blob instanceof Blob && !keptIds.has(record.id))
      .map((record) => normalize({
        ...(record.item && typeof record.item === 'object' ? record.item : {}),
        id: record.id,
        fileName: text(record.item?.fileName, text(record.name, 'audio')),
        title: text(record.item?.title, text(record.name, 'Áudio recuperado').replace(/\.[a-z0-9]{2,5}$/i, '')),
        size: finite(record.size),
        lastModified: finite(record.lastModified),
      }));
    items = [...kept, ...recovered]
      .slice(0, LIMIT)
      .map((item) => categoryIds.has(item.categoryId) ? item : normalize({ ...item, categoryId: '', id: item.id }));
    write();
    refresh();
    notifyChange();
  }

  function updateActive(patch = {}) {
    if (!activeId) return null;
    const index = items.findIndex((item) => item.id === activeId);
    if (index < 0) return null;
    items[index] = normalize({ ...items[index], ...patch, id: activeId });
    write();
    refreshBrowser();
    refreshDetails();
    return items[index];
  }

  function captureActive() {
    if (!activeId || typeof options.captureState !== 'function') return;
    const snapshot = options.captureState() || {};
    updateActive(snapshot);
  }

  function formatTime(seconds) {
    const s = Math.max(0, finite(seconds));
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  function musicCountLabel(count) {
    return `${count} ${count === 1 ? 'música' : 'músicas'}`;
  }

  function categoryForId(id) {
    if (id === ROOT_ID) return { id, name: 'Biblioteca', fixed: true, kind: 'principal' };
    if (id === FAVORITES_ID) return { id, name: 'Favoritas', fixed: true, kind: 'especial' };
    return categories.find((category) => category.id === id) || null;
  }

  function categoryItemCount(id, source = items) {
    return source.filter((item) => model.belongs(item, id)).length;
  }

  function graphData() {
    return model.graph(items, categories, el.search?.value);
  }

  const foundInAll = () => model.tracks(items, categories, { categoryId: ROOT_ID, query: el.search.value }).length;

  function currentTracks() {
    return model.tracks(items, categories, {
      categoryId: browseCategoryId || ROOT_ID, query: el.search.value, sort: el.sort.value,
    });
  }

  function openCategory(id, { focus = true } = {}) {
    if (!categoryForId(id)) return;
    cancelBrowserLeave(); // reaberta no meio da saída: fica aberta
    if (browseCategoryId !== id) selectedId = '';
    browseCategoryId = id;
    refresh();
    engine?.resize();
    focusNodeInVisibleViewport(id);
    if (focus) (el.tracks.querySelector('[tabindex="0"]') || el.browserTitle).focus({ preventScroll: true });
  }

  /* Voltar ao mapa: a lista sai deslizando de leve para a direita e some
     (styles.css, .is-leaving); só depois o mapa ocupa o espaço. */
  /* Troca de música com o resumo aberto: o painel fica parado e só o
     conteúdo entra de novo (letras em onda e o fundo borrado da capa). A capa
     sai do desfoque sozinha, porque perde has-image ao trocar de imagem.
     Na primeira abertura, sair de hidden já faz a entrada completa. */
  let shownDetailId = '';
  function replayDetailsEntrance() {
    if (!el.details.getAnimations) return;
    el.details.getAnimations({ subtree: true })
      .filter((animation) => String(animation.animationName || '').startsWith('cine-')
        && animation.effect?.target !== el.details)
      .forEach((animation) => { animation.cancel(); animation.play(); });
    refocusArtwork();
  }

  /* A capa sai do desfoque pela transição de has-image. Com a imagem em
     cache, o load chega antes de o navegador desenhar o estado borrado e a
     transição nunca começa; o reflow garante que o borrado seja desenhado. */
  function refocusArtwork() {
    const art = el.detailArtwork;
    if (!art.classList.contains('has-image')) return;
    art.classList.remove('has-image');
    void art.offsetWidth;
    art.classList.add('has-image');
  }

  /* Onda da lista: só as músicas que estão na tela entram, a partir da
     primeira visível. Contar pelo índice animava as primeiras da lista
     mesmo roladas para fora da tela e deixava as visíveis paradas. */
  const WAVE_MAX_ROWS = 14;
  function waveVisibleTracks(fresh) {
    const box = el.tracks.getBoundingClientRect();
    if (!box.height) return;
    let order = 0;
    for (const row of el.tracks.children) {
      const r = row.getBoundingClientRect();
      if (r.bottom <= box.top || r.top >= box.bottom) continue;
      if (order >= WAVE_MAX_ROWS) break;
      if (!fresh.has(row)) continue;
      row.classList.add('is-entering');
      row.style.setProperty('--i', String(order));
      order += 1;
    }
  }

  let browserLeaveTimer = 0;
  function cancelBrowserLeave() {
    clearTimeout(browserLeaveTimer);
    browserLeaveTimer = 0;
    el.browser.classList.remove('is-leaving');
  }

  function closeBrowser() {
    if (browserLeaveTimer) return;
    const finish = () => {
      cancelBrowserLeave();
      browseCategoryId = '';
      selectedId = '';
      // reabrir a mesma categoria refaz a lista e repete a onda
      listEnterKey = '';
      rowCache.clear();
      refresh();
      engine?.resize();
      scheduleGraphFit();
      if (!el.view.hidden) el.categoryNav.focus({ preventScroll: true });
    };
    if (el.browser.hidden || window.Motion?.reduced?.()) { finish(); return; }
    el.browser.classList.add('is-leaving');
    // Durante a saída a lista não aceita nem mouse nem teclado; refresh()
    // devolve o inert certo ao terminar ou ao reabrir no meio.
    el.browser.inert = true;
    browserLeaveTimer = setTimeout(finish, 260); // --dur-cine-exit
  }

  /* Leva até a música carregada, esteja ela na lista aberta ou não. */
  function reveal() {
    if (!items.some((item) => item.id === activeId)) return;
    if (!browseCategoryId || !currentTracks().some((item) => item.id === activeId)) {
      el.search.value = '';
      openCategory(ROOT_ID, { focus: false });
    }
    if (!compactList.matches) selectTrack(activeId);
    const row = [...el.tracks.children].find((entry) => entry.dataset.id === activeId);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
  }

  function selectTrack(id, { focus = false } = {}) {
    // Ouvindo daqui, dá para olhar outras músicas enquanto uma abre.
    if ((opening && !openingStays) || !currentTracks().some((item) => item.id === id)) return;
    selectedId = id;
    refreshBrowser();
    refreshDetails();
    if (compactList.matches) { el.detailClose.focus({ preventScroll: true }); return; }
    if (focus) {
      const row = [...el.tracks.children].find((entry) => entry.dataset.id === id);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest' });
    }
  }

  const rowCache = new Map(); // id da música: { key, row }
  function buildTrackRow(item) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'library__track';
    row.dataset.id = item.id;
    row.setAttribute('role', 'option');
    const part = (className, value) => {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = value;
      return span;
    };
    const art = part('library__track-art', '');
    art.setAttribute('aria-hidden', 'true');
    art.innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#ui-icon-waveform"/></svg>';
    if (item.thumbnail) {
      const img = document.createElement('img');
      img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
      img.src = item.thumbnail;
      img.addEventListener('error', () => img.remove(), { once: true });
      art.append(img);
    }
    /* Estado da música no editor sobre a capa: barras tocando, pausa parada. */
    const indicator = part('library__track-indicator', '');
    indicator.setAttribute('aria-hidden', 'true');
    indicator.innerHTML = '<span class="library__track-eq"><i></i><i></i><i></i></span><span class="library__track-paused"><svg class="ui-icon" viewBox="0 0 24 24" focusable="false"><use href="#ui-icon-pause"/></svg></span>';
    const listen = part('library__track-listen', '');
    listen.innerHTML = '<svg class="ui-icon ui-icon--solid" viewBox="0 0 24 24" focusable="false"><use href="#ui-icon-play"/></svg>';
    art.append(indicator, listen);
    const wash = part('library__track-wash', '');
    wash.setAttribute('aria-hidden', 'true');
    if (item.thumbnail) {
      const washImg = document.createElement('img');
      washImg.alt = ''; washImg.loading = 'lazy'; washImg.decoding = 'async'; washImg.referrerPolicy = 'no-referrer';
      washImg.src = item.thumbnail;
      washImg.addEventListener('error', () => wash.remove(), { once: true });
      /* Segunda cópia, mais borrada e clara, faz o brilho que vaza da capa. */
      const bloomImg = washImg.cloneNode();
      bloomImg.className = 'library__track-bloom';
      wash.append(washImg, bloomImg);
    } else {
      wash.hidden = true;
    }
    const info = part('library__track-info', '');
    info.append(part('library__track-title', item.title), part('library__track-byline', item.byline || item.sourceLabel));
    const status = part('library__track-state mono', '');
    /* Velocidade salva e duração nessa velocidade, em colunas alinhadas. */
    const rateLabel = `${window.VarispeedCore.rateText(item.rate, 'pct')}%`;
    const meta = part('library__track-meta mono', '');
    meta.append(part('library__track-rate', rateLabel),
      part('library__track-duration', item.rate > 0 ? formatTime(item.duration / (item.rate / 100)) : '—'));
    meta.title = `Velocidade salva: ${rateLabel}. Duração nessa velocidade (original ${formatTime(item.duration)})`;
    row.append(wash, art, info, status, meta);
    row.title = `${item.title}. Clique para ver os detalhes, na capa para ouvir. Enter ou clique duplo abre no editor`;
    row.addEventListener('click', (event) => {
      // A capa toca a música aqui mesmo; o resto da linha mostra os detalhes.
      if (!event.detail || !event.target.closest('.library__track-art')) { selectTrack(item.id); return; }
      // No celular o detalhe cobriria a lista, então a música só toca.
      if (!compactList.matches) selectTrack(item.id);
      openSelected({ stay: true, id: item.id });
    });
    row.addEventListener('dblclick', () => { selectTrack(item.id); openSelected(); });
    return row;
  }

  function refreshBrowser() {
    if (!mounted) return;
    const category = categoryForId(browseCategoryId);
    el.browser.hidden = !category;
    el.view.classList.toggle('is-browsing', Boolean(category));
    el.total.textContent = `${musicCountLabel(items.length).toLocaleLowerCase('pt-BR')}${categories.length ? ` em ${categories.length} ${categories.length === 1 ? 'categoria' : 'categorias'}` : ''}`;
    // Native select keeps every category reachable by keyboard and on narrow screens.
    const groups = [categoryForId(ROOT_ID), categoryForId(FAVORITES_ID), ...categories];
    const navKey = JSON.stringify(groups.map((entry) => [entry.id, entry.name]));
    if (el.categoryNav.dataset.key !== navKey) {
      el.categoryNav.replaceChildren(new Option('Mapa de categorias', ''));
      groups.forEach((entry) => el.categoryNav.add(new Option(entry.name, entry.id)));
      el.categoryNav.dataset.key = navKey;
    }
    el.categoryNav.value = browseCategoryId;
    el.categoryActions.hidden = !category || category.fixed;
    if (!category) return;
    const rows = currentTracks();
    if (selectedId && !rows.some((item) => item.id === selectedId)) selectedId = '';
    el.browserTitle.textContent = category.name;
    const total = categoryItemCount(category.id);
    el.browserCount.textContent = text(el.search.value)
      ? `${rows.length} de ${musicCountLabel(total)}`
      : musicCountLabel(total);
    el.listEmpty.hidden = rows.length > 0;
    const searching = Boolean(text(el.search.value));
    el.listEmptyTitle.textContent = searching ? 'Nenhuma música encontrada.' : 'Nenhuma música nesta categoria.';
    el.listEmptyHint.textContent = searching ? 'Tente outro termo.'
      : category.id === FAVORITES_ID ? 'Marque a estrela nos detalhes de uma música para ela aparecer aqui.'
        : category.id === ROOT_ID ? 'Abra um áudio no editor e use Salvar na Biblioteca.'
          : 'Abra os detalhes de uma música em Biblioteca e escolha esta categoria.';
    const elsewhere = searching && category.id !== ROOT_ID && !rows.length ? foundInAll() : 0;
    el.listEmptyAction.textContent = elsewhere ? `Ver ${elsewhere} em toda a Biblioteca` : searching ? 'Limpar busca' : category.id === ROOT_ID ? 'Ir ao editor' : 'Ver todas as músicas';
    /* Abrir outra categoria faz a lista entrar em onda. Na busca só entram em
       onda as músicas que ainda não estavam na tela. Favoritar ou ordenar move
       as linhas que já existem, sem recarregar as capas. */
    if (category.id !== listEnterKey) { rowCache.clear(); listEnterKey = category.id; }
    const fresh = new Set();
    const next = rows.map((item) => {
      const key = JSON.stringify([item.title, item.byline, item.sourceLabel, item.thumbnail, item.duration, item.rate]);
      let known = rowCache.get(item.id);
      if (known?.key !== key) {
        const row = buildTrackRow(item);
        // Mudou só um dado da música: a linha nova toma o lugar sem se mexer.
        if (!known) fresh.add(row);
        known = { key, row };
        rowCache.set(item.id, known);
      } else if (!known.row.isConnected) fresh.add(known.row);
      return known.row;
    });
    const current = el.tracks.children;
    if (next.length !== current.length || next.some((row, index) => row !== current[index])) {
      const focusedId = el.tracks.contains(document.activeElement) ? document.activeElement.dataset.id : '';
      const scrollTop = el.tracks.scrollTop;
      el.tracks.replaceChildren(...next);
      el.tracks.scrollTop = scrollTop;
      if (fresh.size) waveVisibleTracks(fresh);
      if (focusedId) next.find((row) => row.dataset.id === focusedId)?.focus({ preventScroll: true });
    }
    [...el.tracks.children].forEach((row, index) => {
      const item = rows[index];
      const selected = item.id === selectedId;
      const active = item.id === activeId;
      row.setAttribute('aria-selected', String(selected));
      row.tabIndex = selected || (!selectedId && index === 0) ? 0 : -1;
      row.classList.toggle('is-active', active);
      row.classList.toggle('is-playing', active && playbackPlaying);
      const status = row.querySelector('.library__track-state');
      status.textContent = active ? playbackPlaying ? 'TOCANDO' : 'PAUSADO' : '';
      if (item.favorite) {
        const star = document.querySelector('#libraryFavorite .ui-icon').cloneNode(true);
        star.classList.add('ui-icon--small');
        const label = document.createElement('span');
        label.className = 'sr-only'; label.textContent = 'Favorita';
        status.append(star, label);
      }
    });
  }

  function onTrackKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = currentTracks();
    const index = rows.findIndex((item) => item.id === event.target.dataset.id);
    if (index < 0) return;
    const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (delta || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, index + delta));
      // Em tela estreita os detalhes cobrem a lista: a seta só anda, Enter escolhe.
      if (compactList.matches) {
        [...el.tracks.children].forEach((row, at) => { row.tabIndex = at === next ? 0 : -1; });
        focusRowAt(next);
        el.tracks.children[next].scrollIntoView({ block: 'nearest' });
      } else selectTrack(rows[next].id, { focus: true });
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      selectTrack(rows[index].id); openSelected();
    } else if (event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (rows[index].id === activeId) options.onTogglePlay?.();
      else openSelected({ stay: true, id: rows[index].id });
    }
  }

  function graphViewportInsets() {
    if (!el.graph) return { left: 0, top: 0, right: 0, bottom: 0 };
    const host = el.graph.getBoundingClientRect();
    const insets = { left: 0, top: 0, right: 0, bottom: 0 };
    const blocks = el.view.querySelectorAll('[data-graph-viewport-block]:not([hidden])');

    blocks.forEach((block) => {
      const rect = block.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      let side = block.dataset.graphViewportBlock || 'right';
      if (side === 'auto') side = window.matchMedia?.('(max-width: 720px)').matches ? 'bottom' : 'right';
      const gap = 16;
      if (side === 'left') insets.left = Math.max(insets.left, rect.right - host.left + gap);
      if (side === 'right') insets.right = Math.max(insets.right, host.right - rect.left + gap);
      if (side === 'top') insets.top = Math.max(insets.top, rect.bottom - host.top + gap);
      if (side === 'bottom') insets.bottom = Math.max(insets.bottom, host.bottom - rect.top + gap);
    });

    return insets;
  }

  function cancelGraphCameraTasks() {
    cancelAnimationFrame(focusFrame);
    cancelAnimationFrame(focusSettleFrame);
    cancelAnimationFrame(fitFrame);
    focusFrame = 0;
    focusSettleFrame = 0;
    fitFrame = 0;
  }

  function scheduleGraphFit() {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      if (!engine || el.view.hidden) return;
      engine.fitGraph();
    });
  }

  function focusNodeInVisibleViewport(nodeId) {
    if (!engine || !nodeId || !engine.getNode(nodeId)) return;
    cancelAnimationFrame(focusFrame);
    cancelAnimationFrame(focusSettleFrame);
    focusFrame = requestAnimationFrame(() => {
      focusFrame = 0;
      focusSettleFrame = requestAnimationFrame(() => {
        focusSettleFrame = 0;
        if (!engine || el.view.hidden || browseCategoryId !== nodeId || !engine.getNode(nodeId)) return;
        const currentScale = engine.getCamera().scale;
        engine.focusNode(nodeId, {
          followViewport: true,
          followDuration: Infinity,
          scale: Math.max(currentScale, SELECTED_NODE_ZOOM),
        });
      });
    });
  }

  function ensureEngine() {
    if (engine || !window.GraphEngine || el.view.hidden) return;
    engine = new window.GraphEngine({
      host: el.graph,
      showControls: false,
      initialZoom: 1.05,
      minZoom: 0.32,
      minFitZoom: 0.32,
      fitPadding: 20,
      cameraFollowMs: 900,
      compactBreakpoint: 0,
      categorySpawnRadius: 0.46,
      nodeSpawnRadius: 0.28,
      nodeRingGap: 0.13,
      initialRingCapacity: 12,
      spawnJitter: 14,
      nodeLabelMaxWidth: 156,
      reduceMotion: () => window.Motion?.reduced?.() ?? window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      getNodeRole: (node) => node.role || 'track',
      getNodeRadius: (node) => {
        const root = node.role === 'root';
        if (node.covers?.length) return root ? 28 : 22;
        return root ? 14.5 : 8.6;
      },
      renderNodeIcon: renderCoverMosaic,
      getNodeLabel: (node) => node.label,
      getNodeCountLabel: (node) => node.countLabel,
      getNodeTitle: (node) => node.isCategory
        ? `${node.title} (${node.countLabel.toLocaleLowerCase('pt-BR')})`
        : `${node.title} (${node.sourceLabel})`,
      isNodePlaying: (node) => playbackPlaying && items.some((item) => item.id === activeId && model.belongs(item, node.id)),
      isNodeLoaded: (node) => Boolean(activeId) && items.some((item) => item.id === activeId && model.belongs(item, node.id)),
      getViewportInsets: graphViewportInsets,
      onResize: () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (!engine || el.view.hidden) return;
          if (browseCategoryId && engine.getNode(browseCategoryId)) focusNodeInVisibleViewport(browseCategoryId);
          else scheduleGraphFit();
        }, 90);
      },
      shouldNodeOpenOnClick: () => true,
      onNodeClick: (node) => {
        openCategory(node.id);
      },
    });

  }

  /* Mosaico de capas no nó da categoria: 1 capa inteira, 2 em metades, 3 em
     metade e dois quartos, 4 em quadrantes. Frações do raio, recortadas pelo
     círculo; o fundo do nó aparece como fresta entre elas. */
  const COVER_TILES = [
    [],
    [[-1, -1, 2, 2]],
    [[-1, -1, 1, 2], [0, -1, 1, 2]],
    [[-1, -1, 1, 2], [0, -1, 1, 1], [0, 0, 1, 1]],
    [[-1, -1, 1, 1], [0, -1, 1, 1], [-1, 0, 1, 1], [0, 0, 1, 1]],
  ];
  let coverClipSequence = 0;
  function renderCoverMosaic({ node, group, dot, engine: graph }) {
    const covers = node.covers || [];
    if (!covers.length) return;
    const NS = 'http://www.w3.org/2000/svg';
    const r = Number(dot.getAttribute('r'));
    const gap = 1;
    const clipId = `graph-cover-${graph.instanceId}-${++coverClipSequence}`;
    const clip = document.createElementNS(NS, 'clipPath');
    clip.setAttribute('id', clipId);
    const disc = document.createElementNS(NS, 'circle');
    disc.setAttribute('r', String(r - 0.5));
    clip.appendChild(disc);
    graph.defs.appendChild(clip);
    const mosaic = document.createElementNS(NS, 'g');
    mosaic.classList.add('graph-cover');
    mosaic.setAttribute('clip-path', `url(#${clipId})`);
    COVER_TILES[covers.length].forEach(([x, y, w, h], index) => {
      const image = document.createElementNS(NS, 'image');
      image.setAttribute('x', String(x * r + gap / 2));
      image.setAttribute('y', String(y * r + gap / 2));
      image.setAttribute('width', String(w * r - gap));
      image.setAttribute('height', String(h * r - gap));
      image.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      image.setAttribute('href', covers[index]);
      image.addEventListener('error', () => image.remove(), { once: true });
      mosaic.appendChild(image);
    });
    const ring = document.createElementNS(NS, 'circle');
    ring.classList.add('graph-cover__ring');
    ring.setAttribute('r', String(r));
    dot.after(mosaic, ring);
  }

  function refreshGraph({ fit = false, reset = false } = {}) {
    if (!engine) return;
    const data = graphData();
    engine.setData(data);
    if (reset) engine.resetLayout();
    if (browseCategoryId && data.nodes.some((node) => node.id === browseCategoryId)) {
      engine.setSelected(browseCategoryId);
    } else {
      engine.clearSelection();
    }
    if (fit && data.nodes.length) scheduleGraphFit();
  }

  function populateCategorySelect(item) {
    el.categorySelect.replaceChildren();
    const rootOption = document.createElement('option');
    rootOption.value = '';
    rootOption.textContent = 'Biblioteca';
    el.categorySelect.appendChild(rootOption);
    categories.forEach((category) => {
      const option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.name;
      el.categorySelect.appendChild(option);
    });
    el.categorySelect.value = categories.some((category) => category.id === item.categoryId)
      ? item.categoryId
      : '';
  }

  function closeCategoryDialog({ restoreFocus = true } = {}) {
    if (!modal().isOpen(el.categoryDialogLayer)) return;
    modal().hide(el.categoryDialogLayer);
    categoryDialogId = '';
    categoryDialogAssignId = '';
    el.categoryError.hidden = true;
    el.categoryError.textContent = '';
    el.categoryName.removeAttribute('aria-invalid');
    if (restoreFocus && categoryDialogReturnFocus?.isConnected) {
      categoryDialogReturnFocus.focus({ preventScroll: true, focusVisible: false });
    }
    categoryDialogReturnFocus = null;
  }

  function openCategoryDialog({ categoryId = '', assignId = '' } = {}) {
    if (!categoryId && categories.length >= CATEGORY_LIMIT) {
      document.dispatchEvent(new CustomEvent('varispeed:status', {
        detail: { text: `Limite de ${CATEGORY_LIMIT} categorias alcançado` },
      }));
      return;
    }
    const category = categories.find((entry) => entry.id === categoryId) || null;
    categoryDialogId = category?.id || '';
    categoryDialogAssignId = category ? '' : assignId;
    categoryDialogReturnFocus = document.activeElement;
    el.categoryDialogTitle.textContent = category ? 'Renomear categoria' : 'Nova categoria';
    el.categoryName.value = category?.name || '';
    el.categoryError.hidden = true;
    el.categoryError.textContent = '';
    el.categoryName.removeAttribute('aria-invalid');
    modal().show(el.categoryDialogLayer);
    requestAnimationFrame(() => {
      el.categoryName.focus({ preventScroll: true });
      el.categoryName.select();
    });
  }

  function validCategoryName(value) {
    const name = Array.from(text(value).replace(/\s+/g, ' ')).slice(0, 40).join('');
    if (!name) return { error: 'Digite um nome para a categoria.' };
    const key = name.toLocaleLowerCase('pt-BR');
    if (key === 'biblioteca' || key === 'favoritas') {
      return { error: 'Esse nome pertence a uma categoria fixa.' };
    }
    if (categories.some((category) => category.id !== categoryDialogId && category.name.toLocaleLowerCase('pt-BR') === key)) {
      return { error: 'Já existe uma categoria com esse nome.' };
    }
    return { name };
  }

  function saveCategory(event) {
    event.preventDefault();
    const result = validCategoryName(el.categoryName.value);
    if (result.error) {
      el.categoryName.setAttribute('aria-invalid', 'true');
      el.categoryError.textContent = result.error;
      el.categoryError.hidden = false;
      el.categoryName.focus({ preventScroll: true });
      return;
    }

    let category = categories.find((entry) => entry.id === categoryDialogId) || null;
    const renamed = Boolean(category);
    if (category) {
      category = normalizeCategory({ ...category, name: result.name, updatedAt: now() });
      categories = categories.map((entry) => entry.id === category.id ? category : entry);
    } else {
      category = normalizeCategory({ id: categoryUid(), name: result.name, createdAt: now(), updatedAt: now() });
      categories = [...categories, category].slice(0, CATEGORY_LIMIT);
    }

    const assignIndex = items.findIndex((item) => item.id === categoryDialogAssignId);
    if (assignIndex >= 0) {
      items[assignIndex] = normalize({ ...items[assignIndex], categoryId: category.id, id: items[assignIndex].id });
      selectedId = items[assignIndex].id;
    } else {
      selectedId = '';
    }

    browseCategoryId = category.id;

    write();
    closeCategoryDialog({ restoreFocus: false });
    refresh({ fit: !renamed });
    if (assignIndex >= 0) notifyChange();
    engine?.resize();
    focusNodeInVisibleViewport(browseCategoryId);
    (assignIndex >= 0 ? el.categorySelect : el.browserTitle).focus({ preventScroll: true });
    document.dispatchEvent(new CustomEvent('varispeed:status', {
      detail: { text: renamed ? `Categoria renomeada: ${category.name}` : `Categoria criada: ${category.name}` },
    }));
  }

  function assignSelectedCategory() {
    const index = items.findIndex((item) => item.id === selectedId);
    if (index < 0) return;
    const categoryId = categories.some((category) => category.id === el.categorySelect.value)
      ? el.categorySelect.value
      : '';
    if (items[index].categoryId === categoryId) return;
    items[index] = normalize({ ...items[index], categoryId, id: items[index].id });
    const item = items[index];
    write();
    // Quem organiza várias músicas continua na lista em que está.
    if (!currentTracks().some((entry) => entry.id === item.id)) {
      browseCategoryId = categoryId || ROOT_ID;
      focusNodeInVisibleViewport(browseCategoryId);
    }
    refresh();
    notifyChange();
    const category = categories.find((entry) => entry.id === categoryId);
    document.dispatchEvent(new CustomEvent('varispeed:status', {
      detail: { text: category ? `Movida para ${category.name}: ${item.title}` : `Movida para Biblioteca: ${item.title}` },
    }));
  }

  function refreshDetails() {
    if (!mounted) return;
    const item = items.find((entry) => entry.id === selectedId);
    el.details.hidden = !item;
    el.browser.inert = compactList.matches && Boolean(item);
    if (engine && !el.view.hidden) {
      if (item || (compactList.matches && browseCategoryId)) engine.pause();
      else engine.resume();
    }
    el.view.classList.toggle('has-track', Boolean(item));
    if (!item || !item.thumbnail) {
      el.detailWash.hidden = true;
      el.detailWashImage.dataset.src = '';
      el.detailWashImage.removeAttribute('src');
      el.detailWashBloom.removeAttribute('src');
    } else if (el.detailWashImage.dataset.src !== item.thumbnail) {
      el.detailWash.hidden = true;
      el.detailWashImage.dataset.src = item.thumbnail;
      el.detailWashImage.src = item.thumbnail;
      el.detailWashBloom.src = item.thumbnail;
    }
    if (!item) { shownDetailId = ''; return; }
    if (item.id !== shownDetailId) {
      // Trocar de música com o resumo já aberto repete a entrada dele. Ao
      // abrir pela primeira vez, sair de hidden já faz a animação sozinho.
      if (shownDetailId) replayDetailsEntrance();
      shownDetailId = item.id;
    }
    el.detailArtwork.hidden = !item || !item.thumbnail;
    el.detailRows.hidden = !item;
    el.organization.hidden = !item;
    el.musicActions.hidden = !item;

    el.detailTitle.textContent = item.title;
    el.detailTitle.title = item.title;
    el.detailSource.textContent = item.sourceLabel;
    const rateLabel = `${window.VarispeedCore.rateText(item.rate, 'pct')}%`;
    el.detailRate.textContent = rateLabel;
    el.detailDuration.textContent = formatTime(item.duration);
    const effects = [['reverb', 'Reverb'], ['bass', 'Graves'], ['spin', '8D']].filter(([key]) => item[key] > 0);
    el.detailEffects.textContent = effects.map(([key, name]) => `${name} ${item[key]}%`).join(', ');
    el.detailEffects.parentElement.hidden = !effects.length;
    el.detailOutputLabel.textContent = `Duração a ${rateLabel}`;
    el.detailOutputDuration.textContent = item.rate > 0 ? formatTime(item.duration / (item.rate / 100)) : '—';
    el.detailChannels.textContent = item.channels === 1 ? 'Mono' : item.channels > 1 ? 'Estéreo' : 'Áudio';
    el.detailOrigin.textContent = item.sourceType === 'remote' ? item.sourceLabel : 'Arquivo local';
    populateCategorySelect(item);
    el.detailByline.hidden = !item.byline;
    el.detailByline.textContent = item.byline || '';
    el.detailArtwork.hidden = !item.thumbnail;
    if (item.thumbnail) {
      el.detailArtworkImage.alt = `Capa de ${item.title}`;
      if (el.detailArtworkImage.dataset.src !== item.thumbnail) {
        el.detailArtwork.classList.remove('has-image');
        void el.detailArtwork.offsetWidth; // desenha o borrado antes do load (imagem em cache)
        el.detailArtworkImage.dataset.src = item.thumbnail;
        el.detailArtworkImage.src = item.thumbnail;
      }
    } else {
      el.detailArtworkImage.alt = '';
      el.detailArtworkImage.dataset.src = '';
      el.detailArtworkImage.removeAttribute('src');
      el.detailArtwork.classList.remove('has-image');
    }
    el.openLabel.textContent = item.sourceType === 'local' && !cache.has(item.id)
      ? 'Localizar e abrir'
      : item.id === activeId
        ? 'Voltar à música'
        : 'Abrir no editor';
    syncListen();
    el.favorite.setAttribute('aria-pressed', String(item.favorite));
    el.favorite.setAttribute('aria-label', item.favorite ? 'Remover das Favoritas' : 'Adicionar às Favoritas');
    el.favorite.title = item.favorite ? 'Remover das Favoritas' : 'Adicionar às Favoritas';
    el.favoriteLabel.textContent = item.favorite ? 'Favorita' : 'Favoritar';
  }

  function syncListen() {
    const sounding = Boolean(selectedId) && selectedId === activeId && playbackPlaying;
    el.listenLabel.textContent = sounding ? 'Pausar' : 'Ouvir aqui';
    el.listenIcon.setAttribute('href', sounding ? '#ui-icon-pause' : '#ui-icon-play');
  }

  function refresh({ fit = false, reset = false } = {}) {
    if (!mounted) return;
    const data = graphData();
    el.trigger.hidden = !el.view.hidden;
    // Sem músicas nem categorias criadas, o mapa seria só os dois pontos fixos.
    const bare = items.length === 0 && categories.length === 0;
    el.view.classList.toggle('is-bare', bare);
    el.empty.hidden = !bare || Boolean(browseCategoryId);
    if (engine) refreshGraph({ fit, reset });
    refreshBrowser();
    refreshDetails();
  }

  function notifyChange() {
    options.onChange?.(items.map((item) => ({ ...item })));
  }

  function tutorialWasSeen() {
    if (window.Settings?.get?.('library.alwaysShowGuide') === true) return false;
    if (tutorialDismissed) return true;
    try { return localStorage.getItem(TUTORIAL_KEY) === '1'; }
    catch (_) { return false; }
  }

  function rememberTutorial() {
    tutorialDismissed = true;
    try { localStorage.setItem(TUTORIAL_KEY, '1'); }
    catch (_) { /* a sessão atual ainda não repete o tutorial */ }
  }

  function renderTutorialStep(nextStep, { immediate = false } = {}) {
    tutorialStep = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, nextStep));
    const step = TUTORIAL_STEPS[tutorialStep];
    const token = ++tutorialToken;
    clearTimeout(tutorialTimer);
    el.tutorial.dataset.step = String(tutorialStep);
    el.tutorial.dataset.reduced = String(window.Motion?.reduced?.() === true);
    el.tutorialProgressCount.textContent = `${String(tutorialStep + 1).padStart(2, '0')} / ${String(TUTORIAL_STEPS.length).padStart(2, '0')}`;
    el.tutorialProgress.setAttribute('aria-label', `Etapa ${tutorialStep + 1} de ${TUTORIAL_STEPS.length}`);
    el.tutorialBack.hidden = tutorialStep === 0;
    el.tutorialNextLabel.textContent = tutorialStep === TUTORIAL_STEPS.length - 1
      ? 'Abrir a Biblioteca'
      : 'Continuar';

    const apply = () => {
      if (token !== tutorialToken || el.tutorial.hidden) return;
      el.tutorialKicker.textContent = step.kicker;
      el.tutorialTitle.setAttribute('aria-label', step.title);
      if (window.Motion?.status) {
        window.Motion.status(el.tutorialTitle, step.title, { persist: true, wrapWords: true });
      }
      else el.tutorialTitle.textContent = step.title;
      el.tutorialBody.textContent = step.body;
      el.tutorialSignal.textContent = step.signal;
      el.tutorialContent.classList.remove('is-changing');
    };

    if (immediate || window.Motion?.reduced?.()) {
      apply();
      return;
    }
    el.tutorialContent.classList.add('is-changing');
    tutorialTimer = setTimeout(apply, 150);
  }

  function openTutorial() {
    if (tutorialWasSeen() || !el.tutorial.hidden) return false;
    clearTimeout(tutorialCloseTimer);
    tutorialCloseTimer = 0;
    tutorialClosing = false;
    el.tutorial.classList.remove('is-leaving');
    el.tutorial.hidden = false;
    el.view.dataset.tutorial = 'true';
    renderTutorialStep(0, { immediate: true });
    requestAnimationFrame(() => el.tutorialNext.focus({ preventScroll: true }));
    return true;
  }

  function closeTutorial({ remember = true, restoreFocus = true, animate = false } = {}) {
    if (el.tutorial.hidden) return;
    if (tutorialClosing && animate) return;
    if (remember) rememberTutorial();
    tutorialToken++;
    clearTimeout(tutorialTimer);
    tutorialTimer = 0;
    window.Motion?.cancel?.(el.tutorialTitle);
    el.tutorialContent.classList.remove('is-changing');

    const finish = () => {
      clearTimeout(tutorialCloseTimer);
      tutorialCloseTimer = 0;
      tutorialClosing = false;
      el.tutorial.classList.remove('is-leaving');
      el.tutorial.hidden = true;
      delete el.view.dataset.tutorial;
      if (restoreFocus) el.searchToggle?.focus({ preventScroll: true });
    };

    if (animate && !window.Motion?.reduced?.()) {
      tutorialClosing = true;
      el.tutorial.classList.add('is-leaving');
      tutorialCloseTimer = setTimeout(finish, TUTORIAL_EXIT_MS);
      return;
    }
    finish();
  }

  function nextTutorialStep() {
    if (tutorialStep >= TUTORIAL_STEPS.length - 1) {
      closeTutorial({ animate: true });
      return;
    }
    renderTutorialStep(tutorialStep + 1);
  }

  function previousTutorialStep() {
    if (tutorialStep > 0) renderTutorialStep(tutorialStep - 1);
  }

  function setSearchExpanded(expanded, { clear = false, restoreFocus = true } = {}) {
    if (clear && el.search.value) {
      el.search.value = '';
      refresh({ fit: true });
    }
    el.searchWrap.classList.toggle('is-expanded', expanded);
    el.searchToggle.setAttribute('aria-expanded', String(expanded));
    el.searchField.inert = !expanded;
    el.search.tabIndex = expanded ? 0 : -1;
    if (restoreFocus) (expanded ? el.search : el.searchToggle).focus({ preventScroll: true });
  }

  /* Troca de câmera entre editor e Biblioteca: a área que chega ganha
     .is-arriving (keyframes em styles.css) e perde a classe ao assentar. */
  function arrive(node) {
    if (!node) return;
    clearTimeout(node.arriveTimer);
    node.classList.remove('is-arriving');
    void node.offsetWidth; // reinicia a animação
    node.classList.add('is-arriving');
    node.arriveTimer = setTimeout(() => node.classList.remove('is-arriving'), 1200);
  }

  function show() {
    if (!mounted) return;
    const token = ++viewToken;
    cancelAnimationFrame(showFrame);
    cancelGraphCameraTasks();
    captureActive();
    options.onViewChange?.(true);
    const wasOpen = !el.view.hidden;
    el.view.hidden = false;
    el.editor.hidden = true;
    if (!wasOpen) arrive(el.view);
    el.trigger.hidden = true;
    el.trigger.setAttribute('aria-pressed', 'true');
    showFrame = requestAnimationFrame(() => {
      showFrame = 0;
      if (token !== viewToken || el.view.hidden) return;
      ensureEngine();
      engine?.resize();
      engine?.resume();
      refresh({ fit: true, reset: true });
      if (!openTutorial()) (el.searchWrap.classList.contains('is-expanded') ? el.search : el.searchToggle).focus({ preventScroll: true });
    });
  }

  function hide() {
    if (!mounted) return;
    viewToken++;
    cancelAnimationFrame(showFrame);
    showFrame = 0;
    clearTimeout(resizeTimer);
    cancelGraphCameraTasks();
    closeTutorial({ remember: false, restoreFocus: false });
    closeCategoryDialog({ restoreFocus: false });
    selectedId = '';
    if (engine) engine.clearSelection();
    const wasOpen = !el.view.hidden;
    // Escondida antes de atualizar: refreshDetails religaria o mapa.
    el.view.hidden = true;
    refreshDetails();
    engine?.pause();
    el.editor.hidden = false;
    // Só anima quando a Biblioteca estava aberta (hide() também é chamado à toa).
    if (wasOpen) arrive(el.editor);
    el.trigger.hidden = false;
    el.trigger.setAttribute('aria-pressed', 'false');
    options.onViewChange?.(false);
  }

  async function measurePerformance({ durationMs = 8000 } = {}) {
    if (!mounted) throw new Error('A Biblioteca ainda não está pronta.');
    if (el.view.hidden) show();

    await new Promise(resolve => requestAnimationFrame(resolve));
    await new Promise(resolve => requestAnimationFrame(resolve));
    ensureEngine();
    closeTutorial({ remember: false, restoreFocus: false });
    engine?.resize();
    engine?.resume();
    if (!engine?.startPerformanceCapture) {
      throw new Error('O diagnóstico do grafo não está disponível.');
    }

    return engine.startPerformanceCapture({ durationMs });
  }

  /* Fila de escuta: a lista que estava na tela quando a música foi escolhida.
     Fica guardada porque a ordem muda ao tocar ("Últimas abertas") e a pessoa
     pode abrir outra categoria sem interromper o que ouve. */
  let queue = [];
  let openingId = '', openingDropped = false;
  let pending = null; // pedido feito enquanto outra música abria
  function queueNow() {
    const alive = new Set(items.map((item) => item.id));
    const kept = queue.filter((id) => alive.has(id));
    if (kept.includes(activeId)) return kept;
    const shown = browseCategoryId ? currentTracks().map((item) => item.id) : [];
    return shown.includes(activeId) ? shown : model.tracks(items, categories, { sort: el.sort?.value }).map((item) => item.id);
  }
  async function playStep(by, { auto = false } = {}) {
    if (opening) { pending = () => playStep(by, { auto }); return false; }
    if (!activeId) return false;
    const ids = queueNow();
    const from = activeId;
    for (let at = ids.indexOf(from) + by; at >= 0 && at < ids.length; at += by) {
      // Sem o áudio guardado seria preciso baixar ou localizar o arquivo: pula.
      const ready = cache.has(ids[at]) || await loadMedia(ids[at]);
      if (opening || activeId !== from) return false;
      if (!ready) continue;
      queue = ids;
      await openSelected({ stay: true, id: ids[at], fromStart: true, queued: true });
      return true;
    }
    const text = by > 0 ? 'Fim da lista' : 'Esta é a primeira da lista';
    document.dispatchEvent(new CustomEvent('varispeed:status', { detail: { text: auto ? 'Fim da lista' : text } }));
    return false;
  }

  /* Com stay, a música toca e a Biblioteca continua aberta. */
  async function openSelected({ stay = false, id = selectedId, fromStart = false, queued = false, play = queued } = {}) {
    if (opening) {
      // Pedir o editor enquanto uma música abre daqui também espera a vez.
      if (!stay && !openingStays) return;
      if (!stay && id === openingId && !openingDropped) { pending = () => openSelected({ id, fromStart, queued, play }); return; }
      // Voltar à que já está abrindo só desfaz a troca, a menos que o download dela tenha sido cancelado.
      if (id === openingId && !openingDropped) { pending = null; return; }
      if (options.onInterrupt?.()) openingDropped = true;
      pending = () => openSelected({ stay, id, fromStart, queued, play });
      return;
    }
    if (!queued) queue = currentTracks().map((entry) => entry.id);
    const item = items.find((entry) => entry.id === id);
    if (!item || typeof options.onOpen !== 'function') return;

    if (!cache.has(item.id)) await loadMedia(item.id);
    if (item.sourceType === 'local' && !cache.has(item.id)) {
      el.relink.value = '';
      el.relink.dataset.itemId = item.id;
      el.relink.dataset.stay = String(stay);
      el.relink.click();
      return;
    }

    if (stay && item.id === activeId) { options.onTogglePlay?.(play); return; }

    const busyAt = performance.now();
    openingId = item.id;
    setOpenBusy(true, item.id === activeId ? 'Voltando…' : 'Abrindo…', stay);
    try {
      if (item.id === activeId) {
        await holdBusyState(busyAt);
        hide();
        return;
      }
      const opened = await options.onOpen({ item, blob: cache.get(item.id) || null, fromStart });
      if (!stay) await holdBusyState(busyAt); // ouvindo daqui, a música entra logo
      if (opened !== false) {
        if (items.some((entry) => entry.id === item.id)) activeId = item.id;
        items = items.map((entry) => entry.id === item.id ? { ...entry, lastOpenedAt: now() } : entry);
        write();
        if (stay) options.onTogglePlay?.(true);
        else hide();
      }
    } catch (_) {
      document.dispatchEvent(new CustomEvent('varispeed:status', { detail: { text: 'Não foi possível abrir esta música. Tente de novo.' } }));
    } finally {
      finishOpening();
    }
  }

  function finishOpening() {
    setOpenBusy(false);
    const next = pending;
    pending = null;
    next?.();
  }

  function setOpenBusy(on, label = '', stay = false) {
    opening = Boolean(on);
    openingStays = opening && stay;
    openingDropped = false;
    el.tracks.setAttribute('aria-busy', String(opening));
    // Desativar o botão em foco jogaria o teclado para fora do painel.
    for (const button of [el.open, el.listen]) {
      if (on) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
    const sweep = window.Settings?.get('motion.sweep') !== false && !window.Motion?.reduced?.();
    // Ouvindo daqui, nada sai da tela: o botão Abrir no editor fica como está.
    on = on && !stay;
    el.open.classList.toggle('is-busy', on && sweep);
    if (on) el.open.setAttribute('aria-busy', 'true');
    else el.open.removeAttribute('aria-busy');
    el.openLabel.classList.toggle('is-working', on);
    if (on && label) el.openLabel.textContent = label;
    if (!opening) refreshDetails();
  }

  function holdBusyState(startedAt, minimum = 460) {
    const remaining = Math.max(0, minimum - (performance.now() - startedAt));
    return remaining ? new Promise((resolve) => setTimeout(resolve, remaining)) : Promise.resolve();
  }

  async function onRelink(event) {
    const file = event.target.files && event.target.files[0];
    const stay = event.target.dataset.stay === 'true';
    const item = items.find((entry) => entry.id === event.target.dataset.itemId);
    event.target.value = '';
    if (!file || !item || typeof options.onOpen !== 'function') return;
    const sameFile = item.fileName === file.name && item.size === file.size &&
      (!item.lastModified || !file.lastModified || item.lastModified === file.lastModified);
    const openingItem = sameFile ? item : normalize({
      title: file.name.replace(/\.[^.]+$/, ''),
      fileName: file.name,
      sourceType: 'local',
      sourceLabel: 'ARQUIVO LOCAL',
      size: file.size,
      lastModified: file.lastModified,
      rate: item.rate,
      reverb: item.reverb,
      bass: item.bass,
      spin: item.spin,
      position: 0,
      favorite: item.favorite,
      categoryId: item.categoryId,
    });
    const busyAt = performance.now();
    openingId = item.id;
    setOpenBusy(true, 'Abrindo…');
    try {
      const opened = await options.onOpen({ item: openingItem, blob: file, relinked: true });
      await holdBusyState(busyAt);
      if (opened !== false) {
        if (!sameFile) {
          items = items.filter((entry) => entry.id !== item.id);
          removedIds.add(item.id);
          cache.delete(item.id);
          durable.delete(item.id);
          deleteStoredMedia(item.id).catch(() => {});
          write();
          refreshGraph({ fit: true });
          notifyChange();
        }
        // Um arquivo que já estava guardado mantém o próprio registro, e o app já o marcou.
        if (items.some((entry) => entry.id === openingItem.id)) activeId = openingItem.id;
        if (stay) { refresh(); options.onTogglePlay?.(true); } else hide();
      }
    } finally { finishOpening(); }
  }

  /* A linha saiu da lista: o foco vai para a que ficou no lugar dela ou, sem
     nenhuma, para o título. */
  function focusRowAt(at) {
    const rows = el.tracks.children;
    (rows[Math.min(at, rows.length - 1)] || el.browserTitle).focus({ preventScroll: true });
  }

  async function removeSelected() {
    const found = items.find((entry) => entry.id === selectedId);
    if (!found) return;
    const ok = await modal().confirm({
      eyebrow: 'Biblioteca',
      title: 'Remover música',
      message: `“${found.title}” sai da Biblioteca. O arquivo original no computador não é apagado.`,
      confirmLabel: 'Remover',
    });
    // A lista pode ter mudado enquanto o modal estava aberto.
    const item = ok && items.find((entry) => entry.id === found.id);
    if (!item) return;
    const at = currentTracks().findIndex((entry) => entry.id === item.id);
    items = items.filter((entry) => entry.id !== item.id);
    removedIds.add(item.id);
    cache.delete(item.id);
    durable.delete(item.id);
    deleteStoredMedia(item.id).catch(() => {});
    if (activeId === item.id) activeId = '';
    selectedId = '';
    write();
    refresh({ fit: true });
    notifyChange();
    focusRowAt(at);
    document.dispatchEvent(new CustomEvent('varispeed:status', {
      detail: { text: `Removida da Biblioteca: ${item.title}` },
    }));
  }

  async function removeSelectedCategory() {
    const found = categories.find((entry) => entry.id === browseCategoryId);
    if (!found) return;
    const count = categoryItemCount(found.id);
    const impact = count
      ? `${musicCountLabel(count)} ${count === 1 ? 'volta' : 'voltam'} para a Biblioteca. Nenhuma música é removida.`
      : 'A categoria está vazia.';
    const ok = await modal().confirm({
      eyebrow: 'Organização',
      title: `Excluir a categoria “${found.name}”`,
      message: impact,
      confirmLabel: 'Excluir',
    });
    const category = ok && categories.find((entry) => entry.id === found.id);
    if (!category) return;

    categories = categories.filter((entry) => entry.id !== category.id);
    items = items.map((item) => item.categoryId === category.id
      ? normalize({ ...item, categoryId: '', id: item.id })
      : item);
    selectedId = '';
    browseCategoryId = ROOT_ID;
    write();
    refresh({ fit: true });
    notifyChange();
    el.browserTitle.focus({ preventScroll: true });
    document.dispatchEvent(new CustomEvent('varispeed:status', {
      detail: { text: `Categoria excluída: ${category.name}` },
    }));
  }

  function toggleFavorite() {
    const index = items.findIndex((item) => item.id === selectedId);
    if (index < 0) return;
    const favorite = !items[index].favorite;
    const at = currentTracks().findIndex((entry) => entry.id === selectedId);
    items[index] = normalize({ ...items[index], favorite, id: items[index].id });
    const item = items[index];
    write();
    refresh();
    if (!selectedId) focusRowAt(at);
    notifyChange();
    document.dispatchEvent(new CustomEvent('varispeed:status', {
      detail: { text: favorite ? `Adicionada às Favoritas: ${item.title}` : `Removida das Favoritas: ${item.title}` },
    }));
  }

  function closeDetails() {
    const previous = selectedId;
    selectedId = '';
    refreshBrowser();
    refreshDetails();
    ([...el.tracks.children].find((row) => row.dataset.id === previous) || el.tracks.querySelector('[tabindex="0"]') || el.browserTitle).focus({ preventScroll: true });
  }

  function mount(opts = {}) {
    if (mounted) return;
    options = opts;
    Object.assign(el, {
      view: $('libraryView'), editor: $('editorMain'), trigger: $('btnLibrary'),
      browser: $('libraryBrowser'), browserTitle: $('libraryBrowserTitle'), browserCount: $('libraryBrowserCount'),
      browserClose: $('libraryBrowserClose'), tracks: $('libraryTracks'), sort: $('librarySort'),
      total: $('librarySummary'), categoryNav: $('libraryCategoryNav'),
      listEmpty: $('libraryListEmpty'), listEmptyTitle: $('libraryListEmptyTitle'),
      listEmptyHint: $('libraryListEmptyHint'), listEmptyAction: $('libraryListEmptyAction'),
      close: $('libraryClose'), graph: $('libraryGraph'), search: $('librarySearch'),
      searchWrap: $('librarySearchWrap'), searchToggle: $('librarySearchToggle'),
      searchField: $('librarySearchField'), searchClear: $('librarySearchClear'),
      empty: $('libraryEmpty'),
      details: $('libraryDetails'),
      detailTitle: $('libraryDetailTitle'), detailSource: $('libraryDetailSource'),
      detailDuration: $('libraryDetailDuration'), detailRate: $('libraryDetailRate'), detailEffects: $('libraryDetailEffects'),
      detailChannels: $('libraryDetailChannels'), detailOrigin: $('libraryDetailOrigin'),
      detailClose: $('libraryDetailClose'),
      detailByline: $('libraryDetailByline'), detailOutputLabel: $('libraryDetailOutputLabel'),
      detailOutputDuration: $('libraryDetailOutputDuration'), favoriteLabel: $('libraryFavoriteLabel'),
      detailArtwork: $('libraryDetailArtwork'), detailArtworkImage: $('libraryDetailArtworkImage'),
      detailWash: $('libraryDetailWash'), detailWashImage: $('libraryDetailWashImage'), detailWashBloom: $('libraryDetailWashBloom'),
      detailRows: $('libraryDetailRows'),
      organization: $('libraryOrganization'), categorySelect: $('libraryCategorySelect'),
      open: $('libraryOpen'), openLabel: $('libraryOpenLabel'),
      listen: $('libraryListen'), listenLabel: $('libraryListenLabel'), listenIcon: $('libraryListenIcon'),
      emptyImport: $('libraryEmptyImport'),
      favorite: $('libraryFavorite'),
      remove: $('libraryRemove'), relink: $('libraryRelink'),
      musicActions: $('libraryMusicActions'), categoryActions: $('libraryCategoryActions'),
      categoryCreate: $('libraryCategoryCreate'), categoryCreateInline: $('libraryCategoryCreateInline'),
      categoryRename: $('libraryCategoryRename'), categoryRemove: $('libraryCategoryRemove'),
      categoryDialogLayer: $('libraryCategoryDialogLayer'), categoryDialog: $('libraryCategoryDialog'),
      categoryDialogTitle: $('libraryCategoryDialogTitle'), categoryDialogClose: $('libraryCategoryDialogClose'),
      categoryCancel: $('libraryCategoryCancel'), categoryName: $('libraryCategoryName'),
      categoryError: $('libraryCategoryError'),
      tutorial: $('libraryTutorial'), tutorialContent: $('libraryTutorialContent'),
      tutorialKicker: $('libraryTutorialKicker'), tutorialTitle: $('libraryTutorialTitle'),
      tutorialBody: $('libraryTutorialBody'), tutorialSignal: $('libraryTutorialSignal'),
      tutorialProgress: $('libraryTutorialProgress'), tutorialProgressCount: $('libraryTutorialProgressCount'),
      tutorialSkip: $('libraryTutorialSkip'), tutorialBack: $('libraryTutorialBack'),
      tutorialNext: $('libraryTutorialNext'), tutorialNextLabel: $('libraryTutorialNextLabel'),
    });
    if (!el.view || !el.editor || !el.trigger || !el.graph || !window.GraphEngine) return;
    categories = readCategories();
    const savedItems = read();
    items = [];
    selectedId = '';
    el.trigger.addEventListener('click', show);
    el.close.addEventListener('click', hide);
    el.searchToggle.addEventListener('click', () => {
      const open = !el.searchWrap.classList.contains('is-expanded');
      setSearchExpanded(open, { clear: !open });
    });
    el.searchClear.addEventListener('click', () => setSearchExpanded(false, { clear: true }));
    el.searchWrap.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !el.searchWrap.classList.contains('is-expanded')) return;
      event.preventDefault(); event.stopPropagation();
      setSearchExpanded(false, { clear: true });
    });
    el.searchWrap.addEventListener('focusout', () => {
      requestAnimationFrame(() => {
        if (!el.searchWrap.contains(document.activeElement) && !el.search.value) {
          setSearchExpanded(false, { restoreFocus: false });
        }
      });
    });
    el.search.addEventListener('input', () => {
      if (text(el.search.value)) cancelBrowserLeave(); // buscar no meio da saída mantém a lista
      if (text(el.search.value) && !browseCategoryId) browseCategoryId = ROOT_ID;
      refresh({ fit: true });
    });
    el.categoryNav.addEventListener('change', () => el.categoryNav.value ? openCategory(el.categoryNav.value) : closeBrowser());
    el.browserClose.addEventListener('click', closeBrowser);
    try {
      const sort = localStorage.getItem(SORT_KEY);
      if ([...el.sort.options].some((option) => option.value === sort)) el.sort.value = sort;
    } catch (_) { /* sem persistência */ }
    el.sort.addEventListener('change', () => {
      try { localStorage.setItem(SORT_KEY, el.sort.value); } catch (_) { /* sem persistência */ }
      refreshBrowser(); refreshDetails();
    });
    // Da busca direto para a lista: seta para baixo entra nela, Enter toca a primeira.
    el.search.addEventListener('keydown', (event) => {
      const first = currentTracks()[0];
      if (!first || !browseCategoryId || !['ArrowDown', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      // Enter na busca sempre toca: não pausa a música que já é a primeira.
      if (event.key === 'Enter') { if (!event.repeat) openSelected({ stay: true, id: first.id, play: true }); }
      else el.tracks.firstElementChild?.focus();
    });
    el.tracks.addEventListener('keydown', onTrackKey);
    // A subida é a mais longa das duas animações: a onda da linha termina com ela.
    el.tracks.addEventListener('animationend', (event) => {
      if (event.animationName === 'cine-lift') event.target.classList.remove('is-entering');
    });
    compactList.addEventListener('change', () => {
      refreshDetails();
      if (compactList.matches && selectedId) el.detailClose.focus({ preventScroll: true });
      engine?.resize();
    });
    el.listEmptyAction.addEventListener('click', () => {
      if (text(el.search.value) && browseCategoryId !== ROOT_ID && foundInAll()) { openCategory(ROOT_ID); return; }
      if (text(el.search.value)) { el.search.value = ''; refresh({ fit: true }); setSearchExpanded(true); }
      else if (browseCategoryId === ROOT_ID) { hide(); el.trigger.focus({ preventScroll: true, focusVisible: false }); }
      else openCategory(ROOT_ID);
    });
    el.open.addEventListener('click', () => openSelected());
    el.listen.addEventListener('click', () => openSelected({ stay: true }));
    el.emptyImport.addEventListener('click', () => options.onImport?.());
    el.favorite.addEventListener('click', toggleFavorite);
    el.categorySelect.addEventListener('change', assignSelectedCategory);
    el.categoryCreate.addEventListener('click', () => openCategoryDialog());
    el.categoryCreateInline.addEventListener('click', () => openCategoryDialog({ assignId: selectedId }));
    el.categoryRename.addEventListener('click', () => openCategoryDialog({ categoryId: browseCategoryId }));
    el.categoryRemove.addEventListener('click', removeSelectedCategory);
    el.categoryDialog.addEventListener('submit', saveCategory);
    el.categoryName.addEventListener('input', () => {
      el.categoryName.removeAttribute('aria-invalid');
      el.categoryError.hidden = true;
      el.categoryError.textContent = '';
    });
    el.categoryDialogClose.addEventListener('click', () => closeCategoryDialog());
    el.categoryCancel.addEventListener('click', () => closeCategoryDialog());
    el.categoryDialogLayer.addEventListener('pointerdown', (event) => {
      if (event.target === el.categoryDialogLayer) closeCategoryDialog();
    });
    el.tutorialSkip.addEventListener('click', () => closeTutorial());
    el.tutorialBack.addEventListener('click', previousTutorialStep);
    el.tutorialNext.addEventListener('click', nextTutorialStep);
    el.detailArtworkImage.addEventListener('load', () => el.detailArtwork.classList.add('has-image'));
    el.detailArtworkImage.addEventListener('error', () => el.detailArtwork.classList.remove('has-image'));
    el.detailWashImage.addEventListener('load', () => { el.detailWash.hidden = !el.detailWashImage.dataset.src; });
    el.detailWashImage.addEventListener('error', () => { el.detailWash.hidden = true; });
    el.detailClose.addEventListener('click', closeDetails);
    el.remove.addEventListener('click', removeSelected);
    el.relink.addEventListener('change', onRelink);
    document.addEventListener('keydown', (event) => {
      if (el.view.hidden || window.Settings?.isOpen?.()) return;
      if (!el.tutorial.hidden) {
        if (event.key === 'Tab') {
          const focusable = [...el.tutorial.querySelectorAll('button:not([disabled]):not([hidden])')];
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const outside = !el.tutorial.contains(document.activeElement);
          if (first && last && (outside || (event.shiftKey ? document.activeElement === first : document.activeElement === last))) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus({ preventScroll: true });
          }
          return;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          nextTutorialStep();
          return;
        }
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          previousTutorialStep();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          closeTutorial();
        }
        return;
      }
      const categoryOpen = modal().isOpen(el.categoryDialogLayer);
      if (categoryOpen && event.key === 'Tab') {
        const focusable = [...el.categoryDialog.querySelectorAll('button:not([disabled]), input:not([disabled])')];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const outside = !el.categoryDialog.contains(document.activeElement);
        if (first && last && (outside || (event.shiftKey ? document.activeElement === first : document.activeElement === last))) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
        return;
      }
      if (!categoryOpen && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault(); setSearchExpanded(true); el.search.select(); return;
      }
      // app.js roda antes: se o Esc já fechou outra camada, esta fica como está.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (categoryOpen) {
        closeCategoryDialog();
        return;
      }
      if (selectedId) { closeDetails(); return; }
      if (browseCategoryId) { closeBrowser(); return; }
      hide();
      el.trigger.focus({ preventScroll: true, focusVisible: false });
    });
    mounted = true;
    refresh();
    readyPromise = hydrate(savedItems);
    window.addEventListener('storage', (event) => {
      if (event.key === KEY || event.key === CATEGORY_KEY) readyPromise.then(syncFromStorage);
    });
  }

  window.MediaLibrary = {
    mount, record, updateActive, show, hide, measurePerformance,
    refreshStyles() { engine?.refreshStyles(); },
    find(data = {}) {
      const item = items.find((entry) => sameMedia(entry, data));
      return item ? { ...item } : null;
    },
    /* O áudio desta música está guardado neste navegador. */
    isStored: (id) => durable.has(id),
    media: async (id) => cache.get(id) || loadMedia(id),
    setActive(id = '') {
      activeId = items.some((item) => item.id === id) ? id : '';
      engine?.refreshStyles();
      refreshBrowser();
      refreshDetails();
    },
    setPlaybackState(playing = false) {
      playbackPlaying = Boolean(playing);
      engine?.refreshStyles();
      refreshBrowser();
      if (mounted) syncListen();
    },
    reveal,
    playNext: (opts) => playStep(1, opts),
    playPrevious: () => playStep(-1),
    /* Há outra música para onde ir a partir da que está tocando. */
    get canStep() { return Boolean(activeId) && items.length > 1; },
    get ready() { return readyPromise; },
    get activeId() { return activeId; },
    get items() { return items.map((item) => ({ ...item })); },
    get categories() { return categories.map((category) => ({ ...category })); },
    get performance() { return engine?.getPerformanceSnapshot?.() || null; },
  };
})();
