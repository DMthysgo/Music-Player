// ---------- IndexedDB ----------
const DB_NAME = "MusicDB";
const DB_VERSION = 1;
let db;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      db = e.target.result;
      if (!db.objectStoreNames.contains("tracks")) {
        const store = db.createObjectStore("tracks", { keyPath: "id" });
        store.createIndex("album", "album", { unique: false });
      }
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}
function idFor(fileName, album) {
  return `${album}/${fileName}`;
}
function putTrack(trackRecord) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("tracks", "readwrite");
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e.target.error);
    tx.objectStore("tracks").put(trackRecord);
  });
}
function getAllTracks() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("tracks", "readonly");
    const req = tx.objectStore("tracks").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = (e) => reject(e.target.error);
  });
}
function clearDB() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("tracks", "readwrite");
    const req = tx.objectStore("tracks").clear();
    req.onsuccess = () => resolve(true);
    req.onerror = (e) => reject(e.target.error);
  });
}

// ---------- LocalStorage ----------
const LS_KEY = "musicPlayerPrefs_v9";
const ORDER_KEY = "musicPlayerOrder_v4";
const RANKING_KEY = "musicPlayerTaikoRanking_v3";
const IGNORE_KEY = "musicPlayerIgnore_v2";
const prefs = {
  repeatMode: "none",
  volume: 0.3,
  speed: 1,
  albumsCollapsed: {},
  compact: false,
  taiko: { skin: "default", difficulty: "normal", sfx: "low" },
};
function savePrefs() {
  localStorage.setItem(LS_KEY, JSON.stringify(prefs));
}
function loadPrefs() {
  try {
    Object.assign(prefs, JSON.parse(localStorage.getItem(LS_KEY) || "{}"));
  } catch {}
}
function saveOrder(order) {
  localStorage.setItem(ORDER_KEY, JSON.stringify(order));
}
function loadOrder() {
  try {
    return JSON.parse(localStorage.getItem(ORDER_KEY) || "{}");
  } catch {
    return {};
  }
}
function loadRanking() {
  try {
    return JSON.parse(
      localStorage.getItem(RANKING_KEY) || '{"general":[],"byTrack":{}}'
    );
  } catch {
    return { general: [], byTrack: {} };
  }
}
function saveRanking(r) {
  localStorage.setItem(RANKING_KEY, JSON.stringify(r));
}
function loadIgnore() {
  try {
    return JSON.parse(localStorage.getItem(IGNORE_KEY) || '{"tracks":{}}');
  } catch {
    return { tracks: {} };
  }
}
function saveIgnore(m) {
  localStorage.setItem(IGNORE_KEY, JSON.stringify(m));
}

// ---------- Estado ----------
const state = {
  albums: [],
  flatQueue: [],
  currentIndex: -1,
  bpm: null,
  keyName: null,
  order: loadOrder(),
  ranking: loadRanking(),
  ignore: loadIgnore(),
  editingRef: null,
  sidebarCollapsedAll: false,
  contextTarget: null,
};

// ---------- UI refs ----------
const audio = document.getElementById("audio");
const dirPicker = document.getElementById("dirPicker");
const albumsEl = document.getElementById("albums");
const npTitle = document.getElementById("npTitle");
const npMeta = document.getElementById("npMeta");
const npStats = document.getElementById("npStats");
const coverImg = document.getElementById("coverImg");

const seek = document.getElementById("seek");
const currentTimeEl = document.getElementById("currentTime");
const durationEl = document.getElementById("duration");

const playPauseBtn = document.getElementById("playPauseBtn");
const prevBtn = document.getElementById("prevBtn");
const nextBtn = document.getElementById("nextBtn");

const loopBtn = document.getElementById("loopBtn");

const volumeIndicator = document.getElementById("volumeIndicator");
const volumeSlider = document.getElementById("volumeSlider");
const volume = document.getElementById("volume");
const playbackRate = document.getElementById("playbackRate");

const spectrogramCanvas = document.getElementById("spectrogram");
const sctx = spectrogramCanvas.getContext("2d");

const clockEl = document.getElementById("clock");
const etaEl = document.getElementById("eta");

const helpBtn = document.getElementById("helpBtn");
const helpModal = document.getElementById("helpModal");
const helpClose = document.getElementById("helpClose");

const compactBtn = document.getElementById("compactBtn");
const toggleSidebarBtn = document.getElementById("toggleSidebarBtn");
const clearLibrary = document.getElementById("clearLibrary");

const editModal = document.getElementById("editModal");
const editClose = document.getElementById("editClose");
const editName = document.getElementById("editName");
const editArtist = document.getElementById("editArtist");
const editAlbum = document.getElementById("editAlbum");
const editSave = document.getElementById("editSave");
const editCancel = document.getElementById("editCancel");

const taikoSettingsBtn = document.getElementById("taikoSettingsBtn");
const taikoSettingsModal = document.getElementById("taikoSettingsModal");
const taikoSettingsClose = document.getElementById("taikoSettingsClose");
const taikoSkin = document.getElementById("taikoSkin");
const taikoDifficulty = document.getElementById("taikoDifficulty");
const taikoSfx = document.getElementById("taikoSfx");
const taikoSettingsSave = document.getElementById("taikoSettingsSave");
const taikoSettingsReset = document.getElementById("taikoSettingsReset");

const taikoRankingBtn = document.getElementById("taikoRankingBtn");
const taikoRankingModal = document.getElementById("taikoRankingModal");
const taikoRankingClose = document.getElementById("taikoRankingClose");
const rankingGeneral = document.getElementById("rankingGeneral");
const rankingByTrack = document.getElementById("rankingByTrack");

const contextMenu = document.getElementById("contextMenu");

// ---------- Web Audio ----------
let audioCtx, sourceNode, analyser, gainNode;
function initAudioGraph() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  sourceNode = audioCtx.createMediaElementSource(audio);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.8;

  gainNode = audioCtx.createGain();
  gainNode.gain.value = prefs.volume;

  sourceNode.connect(analyser);
  analyser.connect(gainNode);
  gainNode.connect(audioCtx.destination);

  resizeSpectrogram();
  requestAnimationFrame(drawCircularSpectrum);
  setInterval(analyzeTempoAndKey, 1000);
  initGame();
}
function resumeAudioCtx() {
  if (!audioCtx) return;
  if (audioCtx.state === "suspended") audioCtx.resume();
}
function resizeSpectrogram() {
  const rect = spectrogramCanvas.getBoundingClientRect();
  spectrogramCanvas.width = rect.width;
  spectrogramCanvas.height = rect.height;
}
window.addEventListener("resize", resizeSpectrogram);

// ---------- Espectrograma ----------
function drawCircularSpectrum() {
  if (!analyser) {
    requestAnimationFrame(drawCircularSpectrum);
    return;
  }
  const width = spectrogramCanvas.width;
  const height = spectrogramCanvas.height;
  const cx = width / 2,
    cy = height / 2;
  const radius = Math.min(width, height) * 0.35;

  const bufferLen = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLen);
  analyser.getByteFrequencyData(dataArray);

  const bpm = state.bpm || 100;
  const hueBase = state.keyName && state.keyName.includes("m") ? 210 : 280;
  const pulse = 0.6 + 0.4 * Math.sin((performance.now() / 1000) * (bpm / 30));

  function intensity(v) {
    const n = v / 255;
    const g = 1.6 + (pulse - 0.6) * 0.8;
    return Math.pow(n, g);
  }

  sctx.clearRect(0, 0, width, height);

  const halfBins = Math.floor(bufferLen / 2);
  const bars = 90;
  const step = Math.max(1, Math.floor(halfBins / bars));
  const lineW = 2 + Math.min(3, Math.floor(bpm / 60));
  sctx.lineCap = "round";

  for (let i = 0; i < bars; i++) {
    const val = intensity(dataArray[i * step]);
    const innerLen = radius * (0.1 + val * 0.55);
    const outerLen = radius * (0.1 + val * 0.55);

    const angleA = Math.PI * (i / bars);
    const angleB = angleA + Math.PI;

    const hue = hueBase - Math.floor(val * 160);
    const light = 35 + Math.floor(val * 50);
    sctx.strokeStyle = `hsl(${hue}, ${Math.floor(70 + val * 30)}%, ${light}%)`;
    sctx.lineWidth = lineW;

    sctx.beginPath();
    sctx.moveTo(
      cx + Math.cos(angleA) * (radius - innerLen),
      cy + Math.sin(angleA) * (radius - innerLen)
    );
    sctx.lineTo(
      cx + Math.cos(angleA) * (radius + outerLen),
      cy + Math.sin(angleA) * (radius + outerLen)
    );
    sctx.stroke();

    sctx.beginPath();
    sctx.moveTo(
      cx + Math.cos(angleB) * (radius - innerLen),
      cy + Math.sin(angleB) * (radius - innerLen)
    );
    sctx.lineTo(
      cx + Math.cos(angleB) * (radius + outerLen),
      cy + Math.sin(angleB) * (radius + outerLen)
    );
    sctx.stroke();
  }

  requestAnimationFrame(drawCircularSpectrum);
}

// ---------- BPM e tonalidade ----------
function analyzeTempoAndKey() {
  if (!analyser || !audioCtx) return;

  const bufferLen = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLen);
  analyser.getByteFrequencyData(dataArray);

  const lowBins = Math.floor(bufferLen * 0.15);
  const low = dataArray.slice(0, lowBins);
  const corLen = 128;
  const ac = new Array(corLen).fill(0);

  for (let lag = 1; lag < corLen; lag++) {
    let sum = 0;
    for (let i = 0; i < low.length - lag; i++) {
      sum += low[i] * low[i + lag];
    }
    ac[lag] = sum;
  }

  let bestLag = 1,
    bestVal = ac[1];
  for (let lag = 2; lag < corLen; lag++)
    if (ac[lag] > bestVal) {
      bestVal = ac[lag];
      bestLag = lag;
    }

  const sampleRate = audioCtx.sampleRate;
  const binWidth = sampleRate / analyser.fftSize;
  const freqAtLag = bestLag * binWidth;

  let bpm = Math.max(60, Math.min(180, Math.round(freqAtLag * 2)));
  while (bpm < 80) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  state.bpm = Math.round(bpm);

  const chroma = new Array(12).fill(0);
  for (let i = 1; i < bufferLen; i++) {
    const f = i * binWidth;
    if (f < 60 || f > 5000) continue;
    const note = 12 * Math.log2(f / 440) + 69;
    const pc = ((Math.round(note) % 12) + 12) % 12;
    chroma[pc] += dataArray[i];
  }
  const maxPc = chroma.reduce((m, v, i) => (v > (chroma[m] || 0) ? i : m), 0);
  const names = [
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
  ];
  const minorBias = chroma[(maxPc + 3) % 12] + chroma[(maxPc + 10) % 12];
  const majorBias = chroma[(maxPc + 4) % 12] + chroma[(maxPc + 7) % 12];
  const isMinor = minorBias > majorBias;
  state.keyName = `${names[maxPc]}${isMinor ? "m" : ""}`;

  npStats.textContent = `BPM ~ ${state.bpm} • Tom: ${state.keyName}`;
}

// ---------- Helpers ----------
function formatTime(sec) {
  if (!isFinite(sec)) return "0:00";
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ":" + (r < 10 ? "0" + r : r);
}
function sanitizeName(name) {
  return name
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim();
}
function parseArtistAndTitle(name) {
  const base = sanitizeName(name);
  const parts = base.split(" - ");
  if (parts.length >= 2)
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(" - ").trim(),
    };
  return { artist: "", title: base };
}
function pickWordForImage(name) {
  const words = sanitizeName(name)
    .split(/\s+/)
    .filter((w) => w.length > 2);
  return (words[0] || "music").toLowerCase();
}
function picsumFor(word, w = 400, h = 400) {
  return `https://picsum.photos/seed/${encodeURIComponent(
    word
  )}-${Date.now()}/${w}/${h}`;
}
function keyFor(ai, ti) {
  const album = state.albums[ai];
  const track = album.tracks[ti];
  return `${album.name}/${track.name}`;
}

// ---------- Ordem e fila ----------
function buildQueueFromAlbums() {
  state.flatQueue = [];

  const orderedAlbums =
    state.order.albums && state.order.albums.length
      ? state.order.albums
          .map((n) => state.albums.find((a) => a.name === n))
          .filter(Boolean)
      : state.albums;

  orderedAlbums.forEach((album) => {
    const ai = state.albums.findIndex((a) => a.name === album.name);
    const orderTracks = state.order.tracks && state.order.tracks[album.name];
    const tracks =
      orderTracks && orderTracks.length
        ? orderTracks
            .map((n) => album.tracks.find((t) => t.name === n))
            .filter(Boolean)
        : album.tracks;

    tracks.forEach((t) => {
      const ti = state.albums[ai].tracks.findIndex((x) => x.name === t.name);
      const k = keyFor(ai, ti);
      if (state.ignore.tracks[k]) return; // ignora se marcado
      state.flatQueue.push({ albumIndex: ai, trackIndex: ti });
    });
  });

  // Ajuste player após ignorar/remover
  if (state.currentIndex >= state.flatQueue.length) {
    state.currentIndex = state.flatQueue.length - 1;
  }
  if (state.flatQueue.length === 0) {
    audio.pause();
    audio.src = "";
    state.currentIndex = -1;
  }
}

// ---------- Renderização ----------
function renderLibrary() {
  albumsEl.innerHTML = "";

  const orderedAlbums =
    state.order.albums && state.order.albums.length
      ? [...state.albums].sort(
          (a, b) =>
            state.order.albums.indexOf(a.name) -
            state.order.albums.indexOf(b.name)
        )
      : state.albums;

  orderedAlbums.forEach((album) => {
    const ai = state.albums.findIndex((a) => a.name === album.name);

    const albumDiv = document.createElement("div");
    albumDiv.className = "album";
    albumDiv.dataset.ai = ai;
    albumDiv.draggable = true;

    const header = document.createElement("div");
    header.className = "album-header";

    const coverThumb = document.createElement("img");
    coverThumb.className = "album-cover";
    coverThumb.src =
      album.coverUrl || picsumFor(pickWordForImage(album.name), 200, 200);

    const titleWrap = document.createElement("div");
    titleWrap.style.display = "flex";
    titleWrap.style.flexDirection = "column";
    titleWrap.style.gap = "4px";

    const title = document.createElement("div");
    title.className = "album-title";
    title.textContent = album.name;

    const meta = document.createElement("div");
    meta.className = "album-meta";
    meta.textContent = `${album.tracks.length} faixas`;

    titleWrap.appendChild(title);
    titleWrap.appendChild(meta);

    const toggle = document.createElement("div");
    const collapsed =
      state.sidebarCollapsedAll === true ? true : !!album.collapsed;
    toggle.textContent = collapsed ? "▶" : "▼";
    toggle.style.fontWeight = "600";

    header.appendChild(coverThumb);
    header.appendChild(titleWrap);
    header.appendChild(toggle);
    albumDiv.appendChild(header);

    const tracklist = document.createElement("div");
    tracklist.className = "tracklist";
    tracklist.style.display = collapsed ? "none" : "block";

    const orderTracks = state.order.tracks && state.order.tracks[album.name];
    const tracks =
      orderTracks && orderTracks.length
        ? orderTracks
            .map((n) => album.tracks.find((t) => t.name === n))
            .filter(Boolean)
        : album.tracks;

    tracks.forEach((track) => {
      const ti = album.tracks.findIndex((t) => t.name === track.name);
      const tr = document.createElement("div");
      tr.className = "track";
      tr.dataset.ai = ai;
      tr.dataset.ti = ti;
      tr.draggable = true;

      const k = keyFor(ai, ti);
      if (state.ignore.tracks[k]) tr.classList.add("ignored");

      const metaDiv = document.createElement("div");
      metaDiv.className = "track-meta";
      const name = document.createElement("div");
      name.textContent = track.name;
      const ttime = document.createElement("div");
      ttime.className = "track-time";
      ttime.textContent = track.duration ? formatTime(track.duration) : "";
      metaDiv.appendChild(name);
      metaDiv.appendChild(ttime);

      const playBtn = document.createElement("button");
      playBtn.className = "icon-btn play-btn";
      playBtn.title = "Tocar";
      playBtn.textContent = "▶️";
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        playSpecific(ai, ti);
      });

      const editBtn = document.createElement("button");
      editBtn.className = "icon-btn edit-btn";
      editBtn.title = "Editar metadados";
      editBtn.textContent = "✏️";
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openEditModal(ai, ti);
      });

      tr.appendChild(metaDiv);
      tr.appendChild(playBtn);
      tr.appendChild(editBtn);

      // drag track suave: reordena em tempo real
      tr.addEventListener("dragstart", (ev) => {
        tr.classList.add("dragging");
        ev.dataTransfer.setData(
          "text/plain",
          JSON.stringify({ type: "track", ai, ti })
        );
      });
      tr.addEventListener("dragend", () => tr.classList.remove("dragging"));
      tr.addEventListener("dragover", (ev) => ev.preventDefault());
      tr.addEventListener("drop", (ev) => {
        ev.preventDefault();
        const data = JSON.parse(ev.dataTransfer.getData("text/plain") || "{}");
        if (data.type === "track" && data.ai === ai) {
          reorderTracks(
            album.name,
            album.tracks[data.ti].name,
            track.name,
            true
          );
        }
      });

      // contexto faixa
      tr.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, { type: "track", ai, ti });
      });

      tracklist.appendChild(tr);
    });

    header.addEventListener("click", () => {
      album.collapsed = !album.collapsed;
      tracklist.style.display = album.collapsed ? "none" : "block";
      toggle.textContent = album.collapsed ? "▶" : "▼";
      prefs.albumsCollapsed[album.name] = album.collapsed;
      savePrefs();
    });

    // drag album suave
    albumDiv.addEventListener("dragstart", (ev) => {
      albumDiv.classList.add("dragging");
      ev.dataTransfer.setData(
        "text/plain",
        JSON.stringify({ type: "album", name: album.name })
      );
    });
    albumDiv.addEventListener("dragend", () =>
      albumDiv.classList.remove("dragging")
    );
    albumDiv.addEventListener("dragover", (ev) => ev.preventDefault());
    albumDiv.addEventListener("drop", (ev) => {
      ev.preventDefault();
      const data = JSON.parse(ev.dataTransfer.getData("text/plain") || "{}");
      if (data.type === "album" && data.name !== album.name) {
        reorderAlbums(data.name, album.name, true);
      }
    });

    // contexto álbum
    header.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, { type: "album", ai });
    });

    albumsEl.appendChild(albumDiv);
  });

  highlightActiveInSidebar();
}

// ---------- Reordenação ----------
function reorderAlbums(fromName, toName, live = false) {
  const order =
    state.order.albums && state.order.albums.length
      ? [...state.order.albums]
      : state.albums.map((a) => a.name);
  const fromIdx = order.indexOf(fromName);
  const toIdx = order.indexOf(toName);
  if (fromIdx < 0 || toIdx < 0) return;
  order.splice(toIdx, 0, order.splice(fromIdx, 1)[0]);
  state.order.albums = order;
  saveOrder(state.order);
  buildQueueFromAlbums();
  if (live) renderLibrary();
}
function reorderTracks(albumName, fromTrackName, toTrackName, live = false) {
  const album = state.albums.find((a) => a.name === albumName);
  if (!album) return;
  const order =
    (state.order.tracks && state.order.tracks[albumName]) ||
    album.tracks.map((t) => t.name);
  const fromIdx = order.indexOf(fromTrackName);
  const toIdx = order.indexOf(toTrackName);
  if (fromIdx < 0 || toIdx < 0) return;
  order.splice(toIdx, 0, order.splice(fromIdx, 1)[0]);
  state.order.tracks = state.order.tracks || {};
  state.order.tracks[albumName] = order;
  saveOrder(state.order);
  buildQueueFromAlbums();
  if (live) renderLibrary();
}

// ---------- Now Playing ----------
function updateNowPlayingUI(track, albumName) {
  npTitle.textContent = track ? track.name : "Nada tocando";
  npMeta.textContent = track
    ? `Álbum: ${albumName}`
    : "Selecione álbuns para começar";
  document.title = track ? `${track.name} — ${albumName}` : "Player";

  if (track && track.coverUrl) {
    coverImg.src = track.coverUrl;
    coverImg.style.display = "block";
  } else {
    const word = pickWordForImage(track ? track.name : albumName || "music");
    coverImg.src = picsumFor(word, 400, 400);
    coverImg.style.display = "block";
  }
}
function highlightActiveInSidebar() {
  document
    .querySelectorAll(".track.active")
    .forEach((el) => el.classList.remove("active"));
  document
    .querySelectorAll(".album.active")
    .forEach((el) => el.classList.remove("active"));
  if (state.currentIndex >= 0) {
    const ref = state.flatQueue[state.currentIndex];
    const trackSel = `.track[data-ai="${ref.albumIndex}"][data-ti="${ref.trackIndex}"]`;
    const el = document.querySelector(trackSel);
    if (el) el.classList.add("active");
    const albumEl = document.querySelector(
      `.album[data-ai="${ref.albumIndex}"]`
    );
    if (albumEl) albumEl.classList.add("active");
  }
}

// ---------- Fila e reprodução ----------
function loadTrack(ref) {
  const album = state.albums[ref.albumIndex];
  const track = album.tracks[ref.trackIndex];

  audio.src = track.url;
  audio.loop = prefs.repeatMode === "track";
  audio.playbackRate = Number(playbackRate.value);
  if (gainNode) gainNode.gain.value = Number(volume.value);
  audio.volume = 1;

  updateNowPlayingUI(track, album.name);
  playPauseBtn.textContent = "⏸️";
  highlightActiveInSidebar();
  initAudioGraph();
  resumeAudioCtx();
  audio.play().catch(() => {
    playPauseBtn.textContent = "▶️";
  });

  state.bpm = null;
  state.keyName = null;
  npStats.textContent = "";

  visualDJResetForNewTrack();
  resetGameSession(); // reset correto ao trocar música
}
function playIndex(idx) {
  if (state.flatQueue.length === 0) return;
  if (idx < 0 || idx >= state.flatQueue.length) return;
  state.currentIndex = idx;
  loadTrack(state.flatQueue[state.currentIndex]);
}
function playSpecific(ai, ti) {
  const idx = state.flatQueue.findIndex(
    (x) => x.albumIndex === ai && x.trackIndex === ti
  );
  if (idx >= 0) playIndex(idx);
}
function findAlbumBounds(ai) {
  let first = -1,
    last = -1;
  state.flatQueue.forEach((ref, i) => {
    if (ref.albumIndex === ai) {
      if (first === -1) first = i;
      last = i;
    }
  });
  return { first, last };
}
function playNext() {
  if (state.flatQueue.length === 0) return;
  const ref = state.flatQueue[state.currentIndex];
  let next = state.currentIndex + 1;
  if (prefs.repeatMode === "album") {
    const { first, last } = findAlbumBounds(ref.albumIndex);
    if (next > last) next = first;
  } else {
    if (next >= state.flatQueue.length)
      next = prefs.repeatMode === "playlist" ? 0 : state.flatQueue.length - 1;
  }
  playIndex(next);
}
function playPrev() {
  if (state.flatQueue.length === 0) return;
  const ref = state.flatQueue[state.currentIndex];
  let prev = state.currentIndex - 1;
  if (prefs.repeatMode === "album") {
    const { first, last } = findAlbumBounds(ref.albumIndex);
    if (prev < first) prev = last;
  } else {
    if (prev < 0)
      prev = prefs.repeatMode === "playlist" ? state.flatQueue.length - 1 : 0;
  }
  playIndex(prev);
}
function togglePlayPause() {
  if (!audio.src) {
    if (state.flatQueue.length > 0) playIndex(0);
    return;
  }
  if (audio.paused) {
    resumeAudioCtx();
    audio.play().then(() => {
      playPauseBtn.textContent = "⏸️";
    });
  } else {
    audio.pause();
    playPauseBtn.textContent = "▶️";
  }
}

// ---------- ETA / relógio ----------
function updateClockAndETA() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  clockEl.textContent = `${hh}:${mm}:${ss}`;

  let remaining = 0;
  if (state.flatQueue.length > 0 && state.currentIndex >= 0) {
    const ref = state.flatQueue[state.currentIndex];
    const currentAlbum = state.albums[ref.albumIndex];
    const currentTrack = currentAlbum.tracks[ref.trackIndex];
    const curRemain = Math.max(
      0,
      (currentTrack.duration || audio.duration || 0) - audio.currentTime
    );
    remaining += curRemain;
    for (let i = state.currentIndex + 1; i < state.flatQueue.length; i++) {
      const r = state.flatQueue[i];
      const t = state.albums[r.albumIndex].tracks[r.trackIndex];
      remaining += t.duration || 0;
    }
    if (prefs.repeatMode === "playlist") remaining = Infinity;
  }
  if (!isFinite(remaining) || remaining <= 0) {
    etaEl.textContent = "Fim previsto: --:--:--";
  } else {
    const end = new Date(Date.now() + remaining * 1000);
    const eh = String(end.getHours()).padStart(2, "0");
    const em = String(end.getMinutes()).padStart(2, "0");
    const es = String(end.getSeconds()).padStart(2, "0");
    etaEl.textContent = `Fim previsto: ${eh}:${em}:${es}`;
  }
}
setInterval(updateClockAndETA, 500);

// ---------- Eventos de áudio ----------
audio.addEventListener("loadedmetadata", () => {
  durationEl.textContent = formatTime(audio.duration);
  seek.max = audio.duration || 100;
});
audio.addEventListener("timeupdate", () => {
  currentTimeEl.textContent = formatTime(audio.currentTime);
  if (!seekDragging) seek.value = audio.currentTime;
});
audio.addEventListener("ended", () => {
  if (prefs.repeatMode === "track") {
    audio.currentTime = 0;
    audio.play();
  } else {
    playNext();
  }
});

// ---------- Seek ----------
let seekDragging = false;
seek.addEventListener("input", () => {
  seekDragging = true;
  currentTimeEl.textContent = formatTime(Number(seek.value));
});
seek.addEventListener("change", () => {
  audio.currentTime = Number(seek.value);
  seekDragging = false;
});
seek.addEventListener("mousedown", () => (seekDragging = true));
seek.addEventListener("mouseup", () => (seekDragging = false));
seek.addEventListener("touchstart", () => (seekDragging = true), {
  passive: true,
});
seek.addEventListener("touchend", () => (seekDragging = false));

// ---------- Controles ----------
playPauseBtn.addEventListener("click", togglePlayPause);
prevBtn.addEventListener("click", playPrev);
nextBtn.addEventListener("click", playNext);

// Loop único
const LOOP_ORDER = ["none", "track", "album", "playlist"];
function updateLoopUI() {
  loopBtn.classList.remove("loop-track", "loop-album", "loop-playlist");
  switch (prefs.repeatMode) {
    case "track":
      loopBtn.textContent = "🔂";
      loopBtn.classList.add("loop-track");
      break;
    case "album":
      loopBtn.textContent = "🔁🟦";
      loopBtn.classList.add("loop-album");
      break;
    case "playlist":
      loopBtn.textContent = "🔁📃";
      loopBtn.classList.add("loop-playlist");
      break;
    default:
      loopBtn.textContent = "🔁";
  }
}
loopBtn.addEventListener("click", () => {
  const idx = LOOP_ORDER.indexOf(prefs.repeatMode);
  prefs.repeatMode = LOOP_ORDER[(idx + 1) % LOOP_ORDER.length];
  audio.loop = prefs.repeatMode === "track";
  savePrefs();
  updateLoopUI();
});

// Volume
function updateVolumeIndicator() {
  volumeIndicator.textContent = Math.round(Number(volume.value) * 100) + "%";
}
volume.value = prefs.volume;
updateVolumeIndicator();
volume.addEventListener("input", () => {
  updateVolumeIndicator();
  prefs.volume = Number(volume.value);
  if (gainNode) gainNode.gain.value = prefs.volume;
  savePrefs();
});
let volHover = false,
  volSliderHover = false;
function showVolumeSlider(show) {
  volumeSlider.classList.toggle("visible", show);
}
volumeIndicator.addEventListener("mouseenter", () => {
  volHover = true;
  showVolumeSlider(true);
});
volumeIndicator.addEventListener("mouseleave", () => {
  volHover = false;
  setTimeout(() => {
    if (!volHover && !volSliderHover) showVolumeSlider(false);
  }, 120);
});
volumeSlider.addEventListener("mouseenter", () => {
  volSliderHover = true;
  showVolumeSlider(true);
});
volumeSlider.addEventListener("mouseleave", () => {
  volSliderHover = false;
  setTimeout(() => {
    if (!volHover && !volSliderHover) showVolumeSlider(false);
  }, 120);
});

// Velocidade
playbackRate.value = prefs.speed;
playbackRate.addEventListener("change", () => {
  audio.playbackRate = Number(playbackRate.value);
  prefs.speed = Number(playbackRate.value);
  savePrefs();
});

// Ajuda
helpBtn.addEventListener("click", () => helpModal.classList.remove("hidden"));
helpClose.addEventListener("click", () => helpModal.classList.add("hidden"));
helpModal.addEventListener("click", (e) => {
  if (e.target === helpModal) helpModal.classList.add("hidden");
});

// Compacto
compactBtn.addEventListener("click", () => {
  prefs.compact = !prefs.compact;
  document.body.classList.toggle("compact", prefs.compact);
  savePrefs();
});

// Toggle sidebar collapse all
toggleSidebarBtn.addEventListener("click", () => {
  state.sidebarCollapsedAll = !state.sidebarCollapsedAll;
  renderLibrary();
});

// Limpar biblioteca com confirmação
clearLibrary.addEventListener("click", async () => {
  const ok = confirm(
    "Tem certeza que deseja limpar a biblioteca? Essa ação não pode ser desfeita."
  );
  if (!ok) return;

  await clearDB();
  state.albums.forEach((a) =>
    a.tracks.forEach((t) => {
      t.url && URL.revokeObjectURL(t.url);
      if (t.coverUrl && t.coverUrl.startsWith("blob:"))
        URL.revokeObjectURL(t.coverUrl);
    })
  );
  state.albums = [];
  state.flatQueue = [];
  state.currentIndex = -1;

  audio.pause();
  audio.src = "";
  npTitle.textContent = "Nada tocando";
  npMeta.textContent = "Biblioteca limpa";
  npStats.textContent = "";
  durationEl.textContent = "0:00";
  currentTimeEl.textContent = "0:00";
  seek.value = 0;
  coverImg.style.display = "none";
  albumsEl.innerHTML = "";

  prefs.repeatMode = "none";
  savePrefs();
  updateLoopUI();

  resetGameSession();
});

// ---------- Context menu ----------
document.addEventListener("contextmenu", (e) => {
  e.preventDefault();
});
function openContextMenu(x, y, target) {
  state.contextTarget = target;
  contextMenu.style.left = `${x}px`;
  contextMenu.style.top = `${y}px`;
  contextMenu.classList.remove("hidden");

  // Lógica para alternar entre "Ignorar" e "Retomar"
  const ignoreBtn = contextMenu.querySelector('[data-action="ignore"]');
  if (ignoreBtn) {
    let isIgnored = false;
    if (target.type === "track") {
      const k = keyFor(target.ai, target.ti);
      isIgnored = !!state.ignore.tracks[k];
    } else if (target.type === "album") {
      // Verifica se todas as faixas do álbum estão ignoradas (opcional) ou se o álbum está marcado
      const album = state.albums[target.ai];
      isIgnored = album.tracks.every(
        (_, ti) => state.ignore.tracks[keyFor(target.ai, ti)]
      );
    }

    ignoreBtn.textContent = isIgnored ? "Retomar" : "Ignorar";
    ignoreBtn.dataset.action = isIgnored ? "resume" : "ignore";
  }
}

// No listener de clique do Context Menu, adicione o caso 'resume':
contextMenu.addEventListener("click", (e) => {
  const action = e.target.dataset.action;
  if (!action || !state.contextTarget) return;

  const { type, ai, ti } = state.contextTarget;

  if (action === "ignore" || action === "resume") {
    const shouldIgnore = action === "ignore";

    if (type === "track") {
      const k = keyFor(ai, ti);
      if (shouldIgnore) state.ignore.tracks[k] = true;
      else delete state.ignore.tracks[k];
    } else if (type === "album") {
      const album = state.albums[ai];
      album.tracks.forEach((_, idx) => {
        const k = keyFor(ai, idx);
        if (shouldIgnore) state.ignore.tracks[k] = true;
        else delete state.ignore.tracks[k];
      });
    }
    saveIgnore(state.ignore);
    buildQueueFromAlbums();
    renderLibrary();
  } else if (action === "remove") {
    if (t.type === "track") {
      state.albums[t.ai].tracks.splice(t.ti, 1);
    } else {
      state.albums.splice(t.ai, 1);
    }
    buildQueueFromAlbums();
    renderLibrary();
    if (state.flatQueue.length === 0) {
      audio.pause();
      audio.src = "";
      state.currentIndex = -1;
    }
  } else if (action === "edit") {
    if (t.type === "track") openEditModal(t.ai, t.ti);
    else {
      const album = state.albums[t.ai];
      const newName = prompt("Novo nome do álbum:", album.name);
      if (newName && newName.trim() && newName !== album.name) {
        album.name = newName.trim();
        buildQueueFromAlbums();
        renderLibrary();
      }
    }
  }
  contextMenu.classList.add("hidden");
});

// ---------- Edição de metadados ----------
function openEditModal(ai, ti) {
  const album = state.albums[ai];
  const track = album.tracks[ti];
  state.editingRef = { ai, ti };
  editName.value = track.name;
  editArtist.value = track.artist || "";
  editAlbum.value = album.name;
  editModal.classList.remove("hidden");
}
editClose.addEventListener("click", () => editModal.classList.add("hidden"));
editCancel.addEventListener("click", () => editModal.classList.add("hidden"));
editModal.addEventListener("click", (e) => {
  if (e.target === editModal) editModal.classList.add("hidden");
});
editSave.addEventListener("click", () => {
  const ref = state.editingRef;
  if (!ref) return;
  const album = state.albums[ref.ai];
  const track = album.tracks[ref.ti];

  const newAlbumName = editAlbum.value.trim() || album.name;
  const newName = editName.value.trim() || track.name;
  const newArtist = editArtist.value.trim();

  if (newAlbumName !== album.name) {
    album.tracks.splice(ref.ti, 1);
    let targetAlbum = state.albums.find((a) => a.name === newAlbumName);
    if (!targetAlbum) {
      targetAlbum = {
        name: newAlbumName,
        collapsed: false,
        coverUrl: track.coverUrl || null,
        tracks: [],
      };
      state.albums.push(targetAlbum);
    }
    targetAlbum.tracks.push({ ...track, name: newName, artist: newArtist });
  } else {
    track.name = newName;
    track.artist = newArtist;
  }

  state.order.tracks = state.order.tracks || {};
  state.order.tracks[newAlbumName] = state.order.tracks[newAlbumName] || [];
  if (!state.order.tracks[newAlbumName].includes(newName)) {
    state.order.tracks[newAlbumName].push(newName);
  }
  if (!state.order.albums || !state.order.albums.includes(newAlbumName)) {
    state.order.albums = (state.order.albums || []).concat(newAlbumName);
  }
  saveOrder(state.order);

  buildQueueFromAlbums();
  renderLibrary();
  highlightActiveInSidebar();

  editModal.classList.add("hidden");
});

// ---------- Importação ----------
dirPicker.addEventListener("change", async (e) => {
  const SUPPORTED_EXTENSIONS = [
    ".mp3",
    ".m4a",
    ".aac",
    ".wav",
    ".ogg",
    ".opus",
    ".webm",
    ".flac",
  ];

  const files = Array.from(e.target.files).filter((file) => {
    const name = file.name.toLowerCase();
    const type = (file.type || "").toLowerCase();

    // prioridade: extensão
    if (SUPPORTED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
      return true;
    }

    // fallback: mime-type (nem sempre confiável)
    return type.startsWith("audio/");
  });

  if (files.length === 0) return;

  for (const file of files) {
    const rel = file.webkitRelativePath || file.name;
    const parts = rel.split("/");
    const albumName = parts.length > 1 ? parts[parts.length - 2] : "Sem Álbum";

    let coverBlob = null;
    try {
      coverBlob = await extractCoverFromFile(file);
    } catch {}

    const id = idFor(file.name, albumName);
    await putTrack({
      id,
      album: albumName,
      fileName: file.name,
      name: sanitizeName(file.name),
      audioBlob: file,
      coverBlob: coverBlob || null,
      duration: null,
    });

    let album = state.albums.find((a) => a.name === albumName);
    if (!album) {
      album = {
        name: albumName,
        collapsed: !!prefs.albumsCollapsed[albumName],
        coverUrl: null,
        tracks: [],
      };
      state.albums.push(album);
    }

    const url = URL.createObjectURL(file);
    const trackCoverUrl = coverBlob
      ? URL.createObjectURL(coverBlob)
      : picsumFor(pickWordForImage(file.name), 400, 400);

    const { artist } = parseArtistAndTitle(file.name);

    album.tracks.push({
      name: sanitizeName(file.name),
      url,
      duration: null,
      coverUrl: trackCoverUrl,
      artist,
    });

    if (!album.coverUrl) album.coverUrl = trackCoverUrl;
  }

  if (!state.order.albums || !state.order.albums.length) {
    state.order.albums = state.albums.map((a) => a.name);
    saveOrder(state.order);
  }

  buildQueueFromAlbums();
  renderLibrary();
  dirPicker.value = "";

  // preencher durações
  state.albums.forEach((album) => {
    album.tracks.forEach((track) => {
      if (track.duration) return;
      const probe = new Audio();
      probe.src = track.url;
      probe.preload = "metadata";
      probe.addEventListener("loadedmetadata", () => {
        track.duration = probe.duration;
        renderLibrary();
      });
    });
  });

  if (state.currentIndex === -1 && state.flatQueue.length > 0) {
    playIndex(0);
  }
});

// ---------- Inicialização ----------
(async function init() {
  loadPrefs();
  await openDB();

  // Sidebar inicia aberta, respeitando prefs e botão geral
  state.sidebarCollapsedAll = false;
  // albums serão preenchidos abaixo; essa aplicação vale após carregar DB
  document.body.classList.toggle("compact", !!prefs.compact);

  const all = await getAllTracks();
  const byAlbum = {};
  all.forEach((rec) => {
    if (!byAlbum[rec.album]) byAlbum[rec.album] = [];
    byAlbum[rec.album].push(rec);
  });
  for (const [albumName, recs] of Object.entries(byAlbum)) {
    const album = {
      name: albumName,
      collapsed: !!prefs.albumsCollapsed[albumName],
      coverUrl: null,
      tracks: [],
    };
    recs.forEach((rec) => {
      const url = URL.createObjectURL(rec.audioBlob);
      let coverUrl = null;
      if (rec.coverBlob) coverUrl = URL.createObjectURL(rec.coverBlob);
      else coverUrl = picsumFor(pickWordForImage(rec.name), 400, 400);
      album.tracks.push({
        name: rec.name,
        url,
        duration: rec.duration || null,
        coverUrl,
        artist: parseArtistAndTitle(rec.fileName).artist,
      });
      if (!album.coverUrl && coverUrl) album.coverUrl = coverUrl;
    });
    state.albums.push(album);
  }

  // aplicar collapsed vindo das prefs (garantia após load)
  state.albums.forEach((album) => {
    album.collapsed = !!prefs.albumsCollapsed[album.name];
  });

  initAudioGraph();
  if (gainNode) gainNode.gain.value = Number(prefs.volume);
  audio.volume = 1;
  audio.playbackRate = Number(prefs.speed);
  volume.value = prefs.volume;
  playbackRate.value = prefs.speed;
  updateVolumeIndicator();
  updateClockAndETA();
  updateLoopUI();

  if (!state.order.albums || !state.order.albums.length) {
    state.order.albums = state.albums.map((a) => a.name);
    saveOrder(state.order);
  }

  buildQueueFromAlbums();
  renderLibrary();
})();

// ==================== JOGO DE RITMO (TAIKO) ====================
const gameCanvas = document.getElementById("gameCanvas");
const gctx = gameCanvas.getContext("2d");
let gameWidth = 0,
  gameHeight = 0;
function resizeGameCanvas() {
  const rect = gameCanvas.getBoundingClientRect();
  gameCanvas.width = rect.width;
  gameCanvas.height = rect.height;
  gameWidth = gameCanvas.width;
  gameHeight = gameCanvas.height;
}
window.addEventListener("resize", resizeGameCanvas);
resizeGameCanvas();

const gameState = {
  notes: [], // { x, y, time, hit, type: 'tap'|'slider', endTime?, color: 'blue'|'orange' }
  particles: [], // { x, y, vx, vy, life, color }
  laneY: 0,
  speed: 370,
  hitX: 120,
  spawnInterval: 0.6,
  lastSpawnAudioTime: 0,
  score: 0,
  combo: 0,
  multiplier: 1,
  running: false,
  keysHeld: { F: false, J: false },
  hits: 0,
  total: 0,
  windowSec: 0.12,
};

const gameScoreEl = document.getElementById("gameScore");
const gameComboEl = document.getElementById("gameCombo");
const gameBestEl = document.getElementById("gameBest");
const gameAccuracyEl = document.getElementById("gameAccuracy");

function initGame() {
  gameState.laneY = Math.floor(gameHeight * 0.6);
  gameState.running = true;
  applyTaikoSettings();
  requestAnimationFrame(gameLoop);
}

function resetGameSession() {
  gameState.notes = [];
  gameState.particles = [];
  gameState.score = 0;
  gameState.combo = 0;
  gameState.multiplier = 1;
  gameState.hits = 0;
  gameState.total = 0;
  gameState.lastSpawnAudioTime = audio.currentTime || 0;
  updateGameUI();
}

function visualDJResetForNewTrack() {
  gameState.lastSpawnAudioTime = audio.currentTime || 0;
  gameState.notes = [];
  gameState.particles = [];
}

// Ajustes por BPM e dificuldade
function updateSpawnIntervalFromBPM() {
  const bpm = state.bpm || 100;
  let base = Math.max(0.35, 60 / bpm);
  switch (prefs.taiko.difficulty) {
    case "relax":
      base *= 1.3;
      break;
    case "hard":
      base *= 0.8;
      break;
    default:
      break;
  }
  gameState.spawnInterval = base;
}
function applyTaikoSettings() {
  switch (prefs.taiko.difficulty) {
    case "relax":
      gameState.windowSec = 0.18;
      gameState.speed = 320;
      break;
    case "hard":
      gameState.windowSec = 0.09;
      gameState.speed = 420;
      break;
    default:
      gameState.windowSec = 0.12;
      gameState.speed = 370;
  }
}

// Spawns (sem drumroll)
function spawnNote(targetTime) {
  const useSliders = prefs.taiko.difficulty !== "relax";
  const r = Math.random();
  let type = "tap";
  if (useSliders && r < 0.25) type = "slider";

  const color = Math.random() < 0.5 ? "blue" : "orange";
  const note = {
    x: gameWidth + 20,
    y: gameState.laneY,
    time: targetTime,
    hit: false,
    type,
    endTime: null,
    color,
  };
  if (type === "slider") {
    const dur = gameState.spawnInterval * (0.8 + Math.random() * 0.8);
    note.endTime = targetTime + dur;
  }
  gameState.notes.push(note);
}

function gameLoop() {
  if (!gameState.running) return;

  // CORREÇÃO: não spawna nem atualiza se áudio pausado ou sem src
  if (audio.paused || !audio.src) {
    requestAnimationFrame(gameLoop);
    return;
  }
  const nowTime = audio.currentTime;

  updateSpawnIntervalFromBPM();

  while (nowTime - gameState.lastSpawnAudioTime >= gameState.spawnInterval) {
    gameState.lastSpawnAudioTime += gameState.spawnInterval;
    const travel = (gameWidth - gameState.hitX) / gameState.speed;
    spawnNote(gameState.lastSpawnAudioTime + travel);
  }

  const dt = 1 / 60;
  gameState.notes.forEach((n) => {
    n.x -= gameState.speed * dt;
  });

  gctx.clearRect(0, 0, gameWidth, gameHeight);

  // Trilho e área de hit
  gctx.fillStyle = "#ccc";
  gctx.fillRect(0, gameState.laneY - 12, gameWidth, 24);
  const hitAlpha = prefs.taiko.skin === "neon" ? 0.45 : 0.35;
  gctx.fillStyle = `rgba(255,255,255,${hitAlpha})`;
  gctx.fillRect(gameState.hitX - 22, gameState.laneY - 18, 44, 36);

  // Feedback de tecla
  if (gameState.keysHeld.F) {
    gctx.fillStyle = "rgba(50,150,255,0.2)";
    gctx.fillRect(0, 0, gameWidth, gameHeight);
  }
  if (gameState.keysHeld.J) {
    gctx.fillStyle = "rgba(255,140,60,0.18)";
    gctx.fillRect(0, 0, gameWidth, gameHeight);
  }

  // Desenha notas
  gameState.notes.forEach((n) => {
    const colors = colorPalette(n.color);
    gctx.fillStyle = colors.fill;
    gctx.strokeStyle = colors.stroke;
    gctx.lineWidth = prefs.taiko.skin === "neon" ? 3 : 2;

    if (n.type === "tap") {
      drawDisc(n.x, n.y, 12);
    } else {
      const duration = n.endTime - n.time;
      const lengthPx = Math.max(16, duration * gameState.speed);
      drawSlider(n.x, n.y, lengthPx);
      const inWindow =
        Math.abs(n.time - nowTime) <= gameState.windowSec ||
        (n.endTime && nowTime >= n.time && nowTime <= n.endTime);
      const keyNeeded = n.color === "blue" ? "F" : "J";
      if (!n.hit && inWindow && gameState.keysHeld[keyNeeded]) {
        registerHit(n, 0.02, "Ótimo");
      }
    }

    // Miss automático
    if (!n.hit && n.type === "tap" && n.x < gameState.hitX - 24) {
      registerMiss(n);
    }
    if (
      !n.hit &&
      n.type === "slider" &&
      n.endTime &&
      nowTime > n.endTime + 0.15
    ) {
      registerMiss(n);
    }
  });

  updateParticles(dt);

  // Remove notas
  gameState.notes = gameState.notes.filter((n) => {
    if (n.hit && n.type === "tap") return false;
    if (n.hit && n.type === "slider") {
      return nowTime <= (n.endTime || 0);
    }
    return n.x > -80;
  });

  requestAnimationFrame(gameLoop);
}

// Skins helpers
function colorPalette(color) {
  const skin = prefs.taiko.skin;
  if (skin === "mono")
    return { fill: "hsl(0,0%,65%)", stroke: "hsl(0,0%,85%)" };
  if (color === "blue")
    return { fill: "hsl(210,80%,55%)", stroke: "hsl(210,80%,70%)" };
  return { fill: "hsl(25,85%,55%)", stroke: "hsl(25,85%,70%)" };
}
function drawDisc(x, y, r) {
  gctx.beginPath();
  gctx.arc(x, y, r, 0, Math.PI * 2);
  gctx.fill();
  if (prefs.taiko.skin === "neon") {
    gctx.shadowColor = gctx.fillStyle;
    gctx.shadowBlur = 12;
  }
  gctx.stroke();
  gctx.shadowBlur = 0;
}
function drawSlider(x, y, w) {
  gctx.beginPath();
  gctx.roundRect(x, y - 8, w, 16, 8);
  gctx.fill();
  if (prefs.taiko.skin === "neon") {
    gctx.shadowColor = gctx.fillStyle;
    gctx.shadowBlur = 10;
  }
  gctx.stroke();
  gctx.shadowBlur = 0;
}

// Inputs
document.addEventListener("keydown", (e) => {
  const tag = (e.target && e.target.tagName) || "";
  const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  if (!inInput && !e.ctrlKey && !e.metaKey) {
    switch (e.key) {
      case " ":
        e.preventDefault();
        togglePlayPause();
        break;
      case "ArrowRight":
        e.preventDefault();
        playNext();
        break;
      case "ArrowLeft":
        e.preventDefault();
        playPrev();
        break;
      case "+":
        {
          const v = Math.min(2, Number(playbackRate.value) + 0.1);
          playbackRate.value = v.toFixed(2);
          audio.playbackRate = Number(playbackRate.value);
          prefs.speed = Number(playbackRate.value);
          savePrefs();
        }
        break;
      case "-":
        {
          const v = Math.max(0.5, Number(playbackRate.value) - 0.1);
          playbackRate.value = v.toFixed(2);
          audio.playbackRate = Number(playbackRate.value);
          prefs.speed = Number(playbackRate.value);
          savePrefs();
        }
        break;
      case "f":
      case "F":
        setKeyHeld("F", true);
        handleHit("F");
        break;
      case "j":
      case "J":
        setKeyHeld("J", true);
        handleHit("J");
        break;
    }
  }
  if (e.key === "MediaTrackNext") {
    e.preventDefault();
    playNext();
  }
  if (e.key === "MediaTrackPrevious") {
    e.preventDefault();
    playPrev();
  }
  if (e.key === "MediaPlayPause") {
    e.preventDefault();
    togglePlayPause();
  }
});
document.addEventListener("keyup", (e) => {
  if (e.key === "f" || e.key === "F") setKeyHeld("F", false);
  if (e.key === "j" || e.key === "J") setKeyHeld("J", false);
});

function setKeyHeld(key, held) {
  gameState.keysHeld[key] = held;
}

// Precisão por janela (texto apenas via UI do game)
function getJudgement(errorSec) {
  const w = gameState.windowSec;
  if (errorSec <= w * 0.25) return "Perfeito";
  if (errorSec <= w * 0.5) return "Ótimo";
  if (errorSec <= w) return "Bom";
  return "Ruim";
}

// Hit handler
function handleHit(whichKey) {
  if (audio.paused || !audio.src) return;
  const nowTime = audio.currentTime;
  const w = gameState.windowSec;
  const idx = gameState.notes.findIndex(
    (n) =>
      !n.hit &&
      n.color === (whichKey === "F" ? "blue" : "orange") &&
      ((n.type === "tap" && Math.abs(n.time - nowTime) <= w) ||
        (n.type === "slider" &&
          nowTime >= n.time &&
          nowTime <= (n.endTime || n.time)))
  );
  if (idx >= 0) {
    const n = gameState.notes[idx];
    const err = Math.abs(n.time - nowTime);
    const judgement = getJudgement(err);
    n.hit = true;
    registerHit(n, err, judgement);
    spawnHitParticles(n, whichKey);
    playSfx(whichKey, judgement);
  } else {
    registerSoftMiss();
    spawnMissParticles(whichKey);
    playSfx(whichKey, "Miss");
  }
}

function registerHit(n, errorSec, judgement) {
  const accuracy = Math.max(0, 1 - errorSec / gameState.windowSec);
  let base;
  switch (judgement) {
    case "Perfeito":
      base = 120;
      break;
    case "Ótimo":
      base = 90;
      break;
    case "Bom":
      base = 60;
      break;
    default:
      base = 0;
  }
  if (n.type === "slider") base = Math.floor(base * 0.6);
  gameState.combo += 1;
  gameState.multiplier = Math.min(4, 1 + Math.floor(gameState.combo / 5) * 0.1);
  const add = Math.floor(base * (0.7 + accuracy * 0.6) * gameState.multiplier);
  gameState.score += add;

  gameState.hits += judgement !== "Ruim" ? 1 : 0;
  gameState.total += 1;

  updateGameUI();
  updateBestIfNeeded();

  if (n.type === "tap") n.hit = true;
}
function registerMiss(n) {
  n.hit = true;
  gameState.combo = 0;
  gameState.multiplier = 1;
  gameState.total += 1;
  updateGameUI();
}
function registerSoftMiss() {
  gameState.combo = Math.max(0, gameState.combo - 1);
  if (gameState.combo === 0) gameState.multiplier = 1;
  gameState.total += 1;
  updateGameUI();
}
function updateGameUI() {
  gameScoreEl.textContent = `Pontuação: ${gameState.score}`;
  gameComboEl.textContent = `Combo: x${gameState.multiplier
    .toFixed(1)
    .replace(".0", "")}`;
  const acc =
    gameState.total > 0
      ? Math.round((gameState.hits / gameState.total) * 100)
      : 0;
  gameAccuracyEl.textContent = `Precisão: ${acc}%`;
}
function updateBestIfNeeded() {
  const name = getCurrentTrackName();
  updateRanking(gameState.score, name || "Geral");
}

// SFX simples
function playSfx(whichKey, judgement) {
  if (prefs.taiko.sfx === "off") return;
  const ctx = audioCtx;
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  let freq = whichKey === "F" ? 440 : 330;
  if (judgement === "Perfeito") freq += 120;
  else if (judgement === "Ótimo") freq += 60;
  else if (judgement === "Bom") freq += 20;
  else freq -= 80;
  osc.frequency.value = freq;
  gain.gain.value = prefs.taiko.sfx === "high" ? 0.08 : 0.04;
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  setTimeout(() => {
    osc.stop();
    osc.disconnect();
    gain.disconnect();
  }, 80);
}

// Partículas
function spawnHitParticles(n, key) {
  const color = key === "F" ? "rgba(50,150,255,0.9)" : "rgba(255,140,60,0.9)";
  for (let i = 0; i < 16; i++) {
    gameState.particles.push({
      x: gameState.hitX,
      y: gameState.laneY,
      vx: (Math.random() - 0.5) * 240,
      vy: (Math.random() - 0.5) * 200,
      life: 0.5 + Math.random() * 0.6,
      color,
    });
  }
}
function spawnMissParticles(key) {
  const color = key === "F" ? "rgba(50,150,255,0.4)" : "rgba(255,140,60,0.4)";
  for (let i = 0; i < 8; i++) {
    gameState.particles.push({
      x: gameState.hitX,
      y: gameState.laneY,
      vx: (Math.random() - 0.5) * 120,
      vy: (Math.random() - 0.5) * 100,
      life: 0.35 + Math.random() * 0.4,
      color,
    });
  }
}
function updateParticles(dt) {
  gameState.particles.forEach((p) => {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    p.vy += 60 * dt;
  });
  gameState.particles = gameState.particles.filter((p) => p.life > 0);
  gameState.particles.forEach((p) => {
    const alpha = Math.max(0, Math.min(1, p.life));
    gctx.fillStyle = p.color.replace(/0\.\d+/, alpha.toFixed(2));
    gctx.beginPath();
    gctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    gctx.fill();
  });
}

// ---------- Configurações do Taiko ----------
taikoSettingsBtn.addEventListener("click", () => {
  taikoSkin.value = prefs.taiko.skin;
  taikoDifficulty.value = prefs.taiko.difficulty;
  taikoSfx.value = prefs.taiko.sfx;
  taikoSettingsModal.classList.remove("hidden");
});
taikoSettingsClose.addEventListener("click", () =>
  taikoSettingsModal.classList.add("hidden")
);
taikoSettingsModal.addEventListener("click", (e) => {
  if (e.target === taikoSettingsModal)
    taikoSettingsModal.classList.add("hidden");
});
taikoSettingsSave.addEventListener("click", () => {
  prefs.taiko.skin = taikoSkin.value;
  prefs.taiko.difficulty = taikoDifficulty.value;
  prefs.taiko.sfx = taikoSfx.value;
  savePrefs();
  applyTaikoSettings();
  taikoSettingsModal.classList.add("hidden");
});
taikoSettingsReset.addEventListener("click", () => {
  prefs.taiko = { skin: "default", difficulty: "normal", sfx: "low" };
  savePrefs();
  taikoSkin.value = prefs.taiko.skin;
  taikoDifficulty.value = prefs.taiko.difficulty;
  taikoSfx.value = prefs.taiko.sfx;
  applyTaikoSettings();
});

// ---------- Loop UI inicial ----------
updateLoopUI();
