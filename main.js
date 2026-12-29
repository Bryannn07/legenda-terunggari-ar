import * as THREE from "./libs/three.js-r132/build/three.module.js";
import { OrbitControls } from "./libs/three.js-r132/examples/jsm/controls/OrbitControls.js";
import { loadGLTF, loadTexture } from "./libs/loader.js";
import { STORY_PAGES, TARGET_MIND_SRC, UI_STRINGS } from "./story-data.js";

// ============================================================================
// APP STATE
// ============================================================================
let currentLang = "ms"; // "ms" (Bahasa Melayu) | "en" (English) | "sg" (Bahasa Sungai)
let currentMode = "welcome"; // "welcome" | "ar" | "explorer"
let activePage = null; // STORY_PAGES item currently displayed
let isMuted = false;
let bubbleTimer = null;

const AR_MIN_SCALE = 0.35;
const AR_MAX_SCALE = 2.0;
const AR_MIN_PITCH = -0.42;
const AR_MAX_PITCH = 0.45;
const UI_IDLE_MS = 2000;
let uiIdleTimer = null;

// DOM References
const welcomeView = document.getElementById("welcome-view");
const arView = document.getElementById("ar-view");
const explorerView = document.getElementById("explorer-view");
const arContainer = document.getElementById("ar-container");
const arPageStrip = document.getElementById("ar-page-strip");
const arTransformBar = document.getElementById("ar-transform-bar");
const arScaleReadout = document.getElementById("ar-scale-readout");
const scanGuide = document.getElementById("scan-guide");
const scanPillText = document.getElementById("scan-pill-text");
const loadingPill = document.getElementById("loading-pill");
const tapBubble = document.getElementById("tap-bubble");
const storyDock = document.getElementById("story-dock");
const dockPageTag = document.getElementById("dock-page-tag");
const dockTitle = document.getElementById("dock-title");
const dockCaption = document.getElementById("dock-caption");
const dockHint = document.getElementById("dock-hint");
const dockToggle = document.getElementById("dock-toggle");
const btnVoiceToggle = document.getElementById("btn-voice-toggle");
const btnVoiceReplay = document.getElementById("btn-voice-replay");
const explorerWrap = document.getElementById("explorer-canvas-wrap");
const explorerPageStrip = document.getElementById("explorer-page-strip");
const explorerIllustStage = document.getElementById("explorer-illustration-stage");
const explorerPageImg = document.getElementById("explorer-page-img");
const guideDialog = document.getElementById("guide-dialog");
const guideBtnProceed = document.getElementById("guide-btn-proceed");
const camErrorDialog = document.getElementById("camera-error-dialog");
const srAnnouncer = document.getElementById("sr-announcer");

const clamp = (val, min, max) => Math.min(max, Math.max(min, val));
const t = (key) => UI_STRINGS[currentLang]?.[key] ?? UI_STRINGS.ms[key];

const getNarratorSrc = (pageData, lang = currentLang) => {
  if (!pageData) return "";
  if (lang === "en") return pageData.narratorEn || "";
  if (lang === "sg") return pageData.narratorSg || pageData.narratorMs || "";
  return pageData.narratorMs || "";
};

const announce = (msg) => {
  if (!srAnnouncer) return;
  srAnnouncer.textContent = "";
  window.setTimeout(() => {
    srAnnouncer.textContent = msg;
  }, 40);
};

const clearUiIdle = () => {
  if (uiIdleTimer) {
    window.clearTimeout(uiIdleTimer);
    uiIdleTimer = null;
  }
  document.body.classList.remove("ui-idle");
};

const wakeUiControls = () => {
  clearUiIdle();
  const isWatching3D = (currentMode === "ar" && arActivePageNum !== null) || currentMode === "explorer";
  const dialogOpen = guideDialog?.open || camErrorDialog?.open;
  if (!isWatching3D || dialogOpen) return;
  uiIdleTimer = window.setTimeout(() => {
    const stillWatching = (currentMode === "ar" && arActivePageNum !== null) || currentMode === "explorer";
    if (stillWatching && !guideDialog?.open && !camErrorDialog?.open) {
      document.body.classList.add("ui-idle");
    }
  }, UI_IDLE_MS);
};

const showLoading = (msg) => {
  if (!msg) {
    loadingPill.hidden = true;
    return;
  }
  loadingPill.textContent = msg;
  loadingPill.hidden = false;
};

const showTapBubble = (msg, durationMs = 2800) => {
  if (!msg) return;
  tapBubble.textContent = msg;
  tapBubble.hidden = false;
  announce(msg);
  if (bubbleTimer) window.clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(() => {
    tapBubble.hidden = true;
  }, durationMs);
};

// ============================================================================
// DIALOG LIGHT-DISMISS FALLBACK FOR SAFARI (!('closedBy' in HTMLDialogElement))
// ============================================================================
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const isOutside = (e, dlg) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dlg.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dlg);
    });
    dlg.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dlg)) dlg.close();
    });
  }
}

// ============================================================================
// SMART 3-CHANNEL AUDIO ENGINE (iOS Safari + Android Chrome Safe!)
// Channel 1: Ambient BGM (auto-ducks smoothly when narrator speaks)
// Channel 2: Arrival One-Shot SFX (water splash, magic chime)
// Channel 3: Trilingual Narrator (switches live between BM, EN, & Bahasa Sungai!)
// ============================================================================
const bgmAudio = new Audio();
bgmAudio.loop = true;
bgmAudio.preload = "auto";

const sfxAudio = new Audio();
sfxAudio.preload = "auto";

const narratorAudio = new Audio();
narratorAudio.preload = "auto";

let audioUnlocked = false;
let currentBgmSrc = "";

const updateVoiceButtonLabel = () => {
  if (!btnVoiceToggle) return;
  const playing = !narratorAudio.paused && !narratorAudio.ended && !!narratorAudio.src;
  btnVoiceToggle.textContent = playing ? t("pauseVoice") : t("playVoice");
};

const syncBgmVolume = () => {
  if (isMuted) {
    bgmAudio.volume = 0;
    sfxAudio.volume = 0;
    narratorAudio.volume = 0;
    return;
  }
  const narratorSpeaking = !narratorAudio.paused && !narratorAudio.ended;
  bgmAudio.volume = narratorSpeaking ? 0.22 : 0.45;
  sfxAudio.volume = 0.65;
  narratorAudio.volume = 1.0;
};

narratorAudio.addEventListener("play", () => {
  syncBgmVolume();
  updateVoiceButtonLabel();
});
narratorAudio.addEventListener("pause", () => {
  syncBgmVolume();
  updateVoiceButtonLabel();
});
narratorAudio.addEventListener("ended", () => {
  syncBgmVolume();
  updateVoiceButtonLabel();
});

const unlockAudioGesture = () => {
  if (audioUnlocked) return;
  audioUnlocked = true;
  for (const a of [bgmAudio, sfxAudio, narratorAudio]) {
    a.muted = false;
  }
};

const stopAllAudio = () => {
  bgmAudio.pause();
  sfxAudio.pause();
  narratorAudio.pause();
  currentBgmSrc = "";
  updateVoiceButtonLabel();
};

const playPageAudio = (pageData, { playSfx = true, autoNarrate = true } = {}) => {
  if (!pageData) return;
  syncBgmVolume();

  if (pageData.bgmPath) {
    if (currentBgmSrc !== pageData.bgmPath) {
      currentBgmSrc = pageData.bgmPath;
      bgmAudio.src = pageData.bgmPath;
      bgmAudio.currentTime = 0;
    }
    if (!isMuted) {
      bgmAudio.play().catch(() => {});
    }
  } else {
    bgmAudio.pause();
    currentBgmSrc = "";
  }

  if (playSfx && pageData.sfxPath && !isMuted) {
    sfxAudio.src = pageData.sfxPath;
    sfxAudio.currentTime = 0;
    sfxAudio.play().catch(() => {});
  }

  const voiceSrc = getNarratorSrc(pageData);
  if (voiceSrc) {
    narratorAudio.src = voiceSrc;
    narratorAudio.currentTime = 0;
    if (autoNarrate && !isMuted) {
      narratorAudio.play().catch(() => {});
    }
  }
  syncBgmVolume();
  updateVoiceButtonLabel();
};

const syncMuteUI = () => {
  for (const btn of document.querySelectorAll("[data-mute-btn]")) {
    btn.setAttribute("aria-pressed", String(isMuted));
    const lbl = btn.querySelector("[data-mute-label]");
    if (lbl) lbl.textContent = isMuted ? t("unmute") : t("mute");
  }
  if (isMuted) {
    bgmAudio.pause();
    sfxAudio.pause();
    narratorAudio.pause();
  } else if (activePage && currentMode !== "welcome") {
    if (currentBgmSrc) bgmAudio.play().catch(() => {});
  }
  syncBgmVolume();
  updateVoiceButtonLabel();
};

// ============================================================================
// TRILINGUAL LANGUAGE / VOICE SWITCHING & STORY DOCK UI
// ============================================================================
const applyLanguage = (lang) => {
  currentLang = lang === "en" || lang === "sg" ? lang : "ms";
  document.documentElement.lang = currentLang === "sg" ? "ms" : currentLang;

  for (const el of document.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    const val = UI_STRINGS[currentLang]?.[key];
    if (typeof val === "string") el.textContent = val;
  }

  for (const btn of document.querySelectorAll("[data-lang-btn]")) {
    const isSelected = btn.getAttribute("data-lang-btn") === currentLang;
    btn.setAttribute("aria-pressed", String(isSelected));
  }

  for (const radio of document.querySelectorAll('input[name="pre-scan-voice"]')) {
    radio.checked = radio.value === currentLang;
  }

  updateDocumentTitle();
  syncMuteUI();
  if (explorerPageStrip) {
    for (const btn of explorerPageStrip.querySelectorAll(".page-pill")) {
      const p = STORY_PAGES.find((item) => item.page === Number(btn.dataset.page));
      if (p) btn.setAttribute("aria-label", `${t("pageLabel")(p.page)} — ${p.title[currentLang] || p.title.ms}`);
    }
  }
  updateStoryDock(activePage);

  // Switch active narrator audio track live if currently viewing a page!
  if (activePage && currentMode !== "welcome") {
    const wasPlaying = !narratorAudio.paused && !narratorAudio.ended;
    const voiceSrc = getNarratorSrc(activePage);
    if (voiceSrc) {
      narratorAudio.src = voiceSrc;
      narratorAudio.currentTime = 0;
      if (wasPlaying && !isMuted) {
        narratorAudio.play().catch(() => {});
      }
    }
    updateVoiceButtonLabel();
  }
};

const updateDocumentTitle = () => {
  if (currentMode === "ar") {
    document.title = `${t("arBtnShort")} | ${t("heroTitle")}`;
  } else if (currentMode === "explorer") {
    document.title = `${t("explorerBtnShort")} | ${t("heroTitle")}`;
  } else {
    document.title = t("siteTitle");
  }
};

const updateStoryDock = (pageData) => {
  if (!pageData || currentMode === "welcome") {
    storyDock.hidden = true;
    return;
  }
  storyDock.hidden = false;
  dockPageTag.textContent = t("pageLabel")(pageData.page);
  dockTitle.textContent = pageData.title[currentLang] || pageData.title.ms;
  dockCaption.textContent = pageData.caption[currentLang] || pageData.caption.ms;
  btnVoiceReplay.textContent = t("replayVoice");

  const collapsed = storyDock.classList.contains("is-collapsed");
  dockToggle.textContent = collapsed ? t("showCard") : t("hideCard");
  dockToggle.setAttribute("aria-expanded", String(!collapsed));

  if (!pageData.modelPath) {
    dockHint.textContent = t("comingSoonNote");
  } else {
    dockHint.textContent = currentMode === "explorer" ? t("orbitHint") : t("tapHint");
  }
  updateVoiceButtonLabel();
};

// ============================================================================
// SHARED 3D SCENE HELPERS (Water UV Scroll, Sunlit Motes, Tap Hotspots)
// ============================================================================
const prepAnimatedModel = (gltf, ThreeNS) => {
  const sceneObj = gltf.scene;
  let mixer = null;
  if (gltf.animations && gltf.animations.length > 0) {
    mixer = new ThreeNS.AnimationMixer(sceneObj);
    gltf.animations.forEach((clip) => {
      mixer.clipAction(clip).play();
    });
  }

  const waterTextures = [];
  sceneObj.traverse((child) => {
    if (child.isMesh && child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (mat.name === "Kinabatangan_Water_Mat") {
          mat.transparent = true;
          mat.depthWrite = false;
          if (mat.map) {
            mat.map.wrapS = ThreeNS.RepeatWrapping;
            mat.map.wrapT = ThreeNS.RepeatWrapping;
            waterTextures.push(mat.map);
          }
        }
        if (mat.emissiveMap && typeof mat.emissiveIntensity === "number" && mat.emissiveIntensity > 0.35) {
          mat.emissiveIntensity = 0.28;
        }
      }
    }
  });

  return { sceneObj, mixer, waterTextures };
};

const createSunlitMotes = (ThreeNS, count = 28, colorHex = 0xfff5b8) => {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 3.2;
    positions[i * 3 + 1] = 0.8 + Math.random() * 2.0;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 3.2;
    seeds[i] = Math.random() * Math.PI * 2;
  }
  const geo = new ThreeNS.BufferGeometry();
  geo.setAttribute("position", new ThreeNS.BufferAttribute(positions, 3));
  const mat = new ThreeNS.PointsMaterial({
    color: colorHex,
    size: 0.08,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  const points = new ThreeNS.Points(geo, mat);
  return { points, geo, seeds, count };
};

const animateMotes = (motes, delta, elapsed) => {
  if (!motes) return;
  const posAttr = motes.geo.getAttribute("position");
  for (let i = 0; i < motes.count; i++) {
    let y = posAttr.getY(i) + delta * 0.2;
    if (y > 2.95) y = 0.8;
    const x = posAttr.getX(i) + Math.sin(elapsed * 1.4 + motes.seeds[i]) * delta * 0.07;
    posAttr.setXYZ(i, x, y, posAttr.getZ(i));
  }
  posAttr.needsUpdate = true;
};

const shouldAddAmbientMotes = (pageNum) => ![4, 7, 8, 9].includes(pageNum);

const findHotspotMessage = (hitObject, pageData) => {
  if (!pageData || !pageData.hotspots || pageData.hotspots.length === 0) return null;
  let obj = hitObject;
  while (obj) {
    const name = obj.name || "";
    for (const h of pageData.hotspots) {
      if (h.match.test(name)) {
        return h[currentLang] || h.ms;
      }
    }
    obj = obj.parent;
  }
  const fallback = pageData.hotspots[0];
  return fallback[currentLang] || fallback.ms;
};

const easeOutBack = (x) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

// ============================================================================
// MODE A: LIVE MINDAR 12-PAGE BOOK SCANNER (LIVE CAMERA + 360° SWIPE + PINCH ZOOM)
// ============================================================================
let mindarThree = null;
let arRunning = false;
let arClock = null;
const arPageEntries = new Map();
let arActivePageNum = null;
let arLockedPageNum = null; // null = Auto (best-of-12), or 1..12 = lock MindAR strictly to that page
let arGestureCleanup = null;
let arResizeHandler = null;

const syncArPageStripUI = () => {
  if (!arPageStrip) return;
  for (const btn of arPageStrip.querySelectorAll(".page-pill")) {
    const val = btn.dataset.arLock;
    const isSel = (arLockedPageNum === null && val === "auto") || (arLockedPageNum !== null && Number(val) === arLockedPageNum);
    if (isSel) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
};

const setArLockedPage = (pageNum) => {
  arLockedPageNum = pageNum; // null or 1..12
  syncArPageStripUI();
  if (mindarThree?.controller) {
    const targetIdx = pageNum === null ? -1 : pageNum - 1;
    mindarThree.controller.interestedTargetIndex = targetIdx;
    // Release any currently stuck mismatched target cleanly!
    if (Array.isArray(mindarThree.controller.trackingStates)) {
      mindarThree.controller.trackingStates.forEach((st, idx) => {
        if (targetIdx !== -1 && idx !== targetIdx && (st.isTracking || st.showing)) {
          st.isTracking = false;
          st.showing = false;
          st.trackCount = 0;
          st.trackMiss = 0;
          st.trackingMatrix = null;
          if (mindarThree.controller.onUpdate) {
            mindarThree.controller.onUpdate({ type: "updateMatrix", targetIndex: idx, worldMatrix: null });
          }
        }
      });
    }
  }
  if (scanPillText) {
    if (pageNum === null) {
      scanPillText.textContent = t("scanningHint");
    } else {
      const p = STORY_PAGES.find((item) => item.page === pageNum);
      scanPillText.textContent =
        currentLang === "en"
          ? `Scanning Page ${pageNum}: ${p?.title.en || ""}...`
          : `Mengimbas Halaman ${pageNum}: ${p?.title[currentLang] || p?.title.ms || ""}...`;
    }
  }
};

const buildArPageStrip = () => {
  if (!arPageStrip) return;
  arPageStrip.innerHTML = "";

  const autoBtn = document.createElement("button");
  autoBtn.type = "button";
  autoBtn.className = "page-pill page-pill--auto";
  autoBtn.dataset.arLock = "auto";
  autoBtn.textContent = "Auto";
  autoBtn.setAttribute("aria-label", "Auto Scan Pages 1–12");
  autoBtn.addEventListener("click", () => setArLockedPage(null));
  arPageStrip.appendChild(autoBtn);

  for (const p of STORY_PAGES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "page-pill";
    btn.dataset.arLock = String(p.page);
    btn.textContent = `${p.page}`;
    btn.setAttribute("aria-label", `Lock AR to Page ${p.page}`);
    btn.addEventListener("click", () => setArLockedPage(p.page));
    arPageStrip.appendChild(btn);
  }
  syncArPageStripUI();
};

const updateArScaleReadout = (scaleVal) => {
  if (arScaleReadout) {
    arScaleReadout.textContent = `${Math.round(scaleVal * 100)}%`;
  }
};

const getActiveArEntry = () => {
  if (!arActivePageNum) return null;
  return arPageEntries.get(arActivePageNum) || null;
};

const stepActiveArScale = (deltaScale) => {
  const entry = getActiveArEntry();
  if (!entry) return;
  entry.targetUserScale = clamp(entry.targetUserScale + deltaScale, AR_MIN_SCALE, AR_MAX_SCALE);
  updateArScaleReadout(entry.targetUserScale);
};

const resetActiveArTransform = () => {
  const entry = getActiveArEntry();
  if (!entry) return;
  entry.targetUserScale = 1.0;
  entry.targetYaw = 0;
  entry.targetPitch = 0;
  updateArScaleReadout(1.0);
};

const loadArPageContent = async (pageData, entry) => {
  if (entry.loaded || entry.loading) return;
  entry.loading = true;

  const AR_THREE = window.MINDAR.IMAGE.THREE;
  try {
    if (pageData.modelPath) {
      showLoading(t("loadingModel")(pageData.page));
      const gltf = await loadGLTF(pageData.modelPath, (pct) => {
        if (entry.active) showLoading(`${t("loadingModel")(pageData.page)} (${pct}%)`);
      });
      const { sceneObj, mixer, waterTextures } = prepAnimatedModel(gltf, THREE);
      // Seat diorama base flush onto the book page (Z=0) so it sticks directly on the marker without floating!
      sceneObj.position.y = typeof pageData.arGroundOffset === "number" ? pageData.arGroundOffset : -0.05;
      entry.userControlGroup.add(sceneObj);
      entry.modelScene = sceneObj;
      entry.mixer = mixer;
      entry.waterTextures = waterTextures;
      if (shouldAddAmbientMotes(pageData.page)) {
        const moteColor = pageData.mood === "magic" || pageData.mood === "mystical" ? 0x9ef9ff : 0xfff5b8;
        entry.motes = createSunlitMotes(AR_THREE, 24, moteColor);
        entry.userControlGroup.add(entry.motes.points);
      }
    } else {
      const tex = await loadTexture(pageData.pageImage);
      const planeGeo = new AR_THREE.PlaneGeometry(0.95, 1.35);
      const planeMat = new AR_THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.96 });
      const plaque = new AR_THREE.Mesh(planeGeo, planeMat);
      plaque.position.set(0, 0, 0.08);
      entry.userControlGroup.add(plaque);
      entry.isPlaque = true;
    }
    entry.loaded = true;
  } catch (err) {
    console.error(`Failed loading Page ${pageData.page} AR asset:`, err);
    showTapBubble(currentLang === "en" ? "Could not load this page's 3D model." : "Gagal memuatkan model 3D halaman ini.");
  } finally {
    entry.loading = false;
    showLoading("");
  }
};

const attachArGestureListeners = (renderer, camera) => {
  const AR_THREE = window.MINDAR.IMAGE.THREE;
  const raycaster = new AR_THREE.Raycaster();
  const pointerNdc = new AR_THREE.Vector2();

  const activePointers = new Map();
  let singleDownStart = null;
  let singlePrevPos = null;
  let hasDragged = false;
  let hasPinched = false;
  let prevPinchDist = null;

  const getPinchDist = () => {
    const pts = Array.from(activePointers.values());
    if (pts.length < 2) return null;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };

  const onPointerDown = (e) => {
    if (currentMode !== "ar" || !arActivePageNum) return;
    if (e.target.closest("button, dialog, #story-dock, #ar-transform-bar, .hud-top, .hud-stack, .page-strip")) return;

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      arContainer.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic or non-capturable pointers
    }

    if (activePointers.size === 1) {
      singleDownStart = { x: e.clientX, y: e.clientY };
      singlePrevPos = { x: e.clientX, y: e.clientY };
      hasDragged = false;
      hasPinched = false;
      prevPinchDist = null;
    } else if (activePointers.size === 2) {
      hasPinched = true;
      prevPinchDist = getPinchDist();
    }
  };

  const onPointerMove = (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const entry = getActiveArEntry();
    if (!entry) return;

    if (activePointers.size === 2) {
      const dist = getPinchDist();
      if (dist && prevPinchDist && prevPinchDist > 12) {
        const ratio = dist / prevPinchDist;
        entry.targetUserScale = clamp(entry.targetUserScale * ratio, AR_MIN_SCALE, AR_MAX_SCALE);
        updateArScaleReadout(entry.targetUserScale);
      }
      prevPinchDist = dist;
      hasPinched = true;
      return;
    }

    if (activePointers.size === 1 && !hasPinched && singlePrevPos && singleDownStart) {
      const dx = e.clientX - singlePrevPos.x;
      const dy = e.clientY - singlePrevPos.y;
      const totalDist = Math.hypot(e.clientX - singleDownStart.x, e.clientY - singleDownStart.y);
      if (totalDist > 8) {
        hasDragged = true;
      }
      if (hasDragged) {
        entry.targetYaw += dx * 0.011;
        entry.targetPitch = clamp(entry.targetPitch + dy * 0.006, AR_MIN_PITCH, AR_MAX_PITCH);
      }
      singlePrevPos = { x: e.clientX, y: e.clientY };
    }
  };

  const onPointerUpOrCancel = (e) => {
    const wasTracked = activePointers.has(e.pointerId);
    activePointers.delete(e.pointerId);

    if (wasTracked && activePointers.size === 0 && !hasDragged && !hasPinched && e.type === "pointerup") {
      const entry = getActiveArEntry();
      if (entry && entry.modelScene) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObject(entry.modelScene, true);
        if (hits.length > 0) {
          entry.tapBounce = 0.42;
          const msg = findHotspotMessage(hits[0].object, entry.pageData);
          if (msg) showTapBubble(msg);
        }
      }
    }

    if (activePointers.size < 2) {
      prevPinchDist = null;
    }
    if (activePointers.size === 0) {
      singleDownStart = null;
      singlePrevPos = null;
      hasDragged = false;
      hasPinched = false;
    }
  };

  const onWheel = (e) => {
    if (currentMode !== "ar" || !arActivePageNum) return;
    if (e.target.closest("dialog, #story-dock")) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const entry = getActiveArEntry();
    if (!entry) return;
    entry.targetUserScale = clamp(entry.targetUserScale * factor, AR_MIN_SCALE, AR_MAX_SCALE);
    updateArScaleReadout(entry.targetUserScale);
  };

  arContainer.addEventListener("pointerdown", onPointerDown);
  arContainer.addEventListener("pointermove", onPointerMove);
  arContainer.addEventListener("pointerup", onPointerUpOrCancel);
  arContainer.addEventListener("pointercancel", onPointerUpOrCancel);
  arContainer.addEventListener("wheel", onWheel, { passive: false });

  return () => {
    arContainer.removeEventListener("pointerdown", onPointerDown);
    arContainer.removeEventListener("pointermove", onPointerMove);
    arContainer.removeEventListener("pointerup", onPointerUpOrCancel);
    arContainer.removeEventListener("pointercancel", onPointerUpOrCancel);
    arContainer.removeEventListener("wheel", onWheel);
  };
};

const ensureMindarVideoVisible = (mindar) => {
  if (!mindar) return;
  if (mindar.video) {
    mindar.video.style.position = "absolute";
    mindar.video.style.zIndex = "0";
    mindar.video.style.opacity = "1";
    mindar.video.style.visibility = "visible";
    mindar.video.style.display = "block";
    mindar.video.setAttribute("playsinline", "");
    mindar.video.setAttribute("autoplay", "");
    mindar.video.muted = true;
    mindar.video.play().catch(() => {});
  }
  if (mindar.renderer?.domElement) {
    mindar.renderer.domElement.style.position = "absolute";
    mindar.renderer.domElement.style.zIndex = "2";
    mindar.renderer.domElement.style.background = "transparent";
  }
};

const startArMode = async () => {
  unlockAudioGesture();
  stopExplorerMode();

  currentMode = "ar";
  activePage = null;
  document.body.classList.add("ar-active");
  welcomeView.hidden = true;
  explorerView.hidden = true;
  arView.hidden = false;
  arTransformBar.hidden = true;
  scanGuide.hidden = false;
  storyDock.hidden = true;
  updateDocumentTitle();

  if (!window.MINDAR?.IMAGE) {
    camErrorDialog.showModal();
    return;
  }

  const AR_THREE = window.MINDAR.IMAGE.THREE;
  showLoading(t("loadingTarget"));

  try {
    arContainer.innerHTML = "";
    arPageEntries.clear();
    arActivePageNum = null;

    mindarThree = new window.MINDAR.IMAGE.MindARThree({
      container: arContainer,
      imageTargetSrc: TARGET_MIND_SRC,
      maxTrack: 1,
      uiLoading: "no",
      uiScanning: "no",
      uiError: "no",
    });

    const { renderer, scene, camera } = mindarThree;
    // CRITICAL: Keep WebGL clear color fully transparent so live camera video shines through!
    renderer.setClearColor(0x000000, 0);
    if (typeof renderer.setClearAlpha === "function") renderer.setClearAlpha(0);
    renderer.outputEncoding = AR_THREE.sRGBEncoding || THREE.sRGBEncoding;
    renderer.toneMapping = AR_THREE.ACESFilmicToneMapping || THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;

    const hemi = new AR_THREE.HemisphereLight(0xfffbe8, 0x8fb8a8, 1.2);
    scene.add(hemi);
    const sun = new AR_THREE.DirectionalLight(0xfff4d6, 1.0);
    sun.position.set(2.5, 4.5, 3.5);
    scene.add(sun);

    // Register all 12 page anchors with nested placementGroup -> userControlGroup!
    // placementGroup places the diorama EXACTLY upright right above the printed marker;
    // userControlGroup spins cleanly 360° around its own vertical Y axis & scales cleanly in place!
    for (const pageData of STORY_PAGES) {
      const anchor = mindarThree.addAnchor(pageData.targetIndex);
      const placementGroup = new AR_THREE.Group();
      placementGroup.position.set(...pageData.arPos);
      placementGroup.rotation.set(...pageData.arRot);
      anchor.group.add(placementGroup);

      const userControlGroup = new AR_THREE.Group();
      userControlGroup.scale.set(0.001, 0.001, 0.001);
      placementGroup.add(userControlGroup);

      const entry = {
        pageData,
        placementGroup,
        userControlGroup,
        modelScene: null,
        mixer: null,
        waterTextures: [],
        motes: null,
        loaded: false,
        loading: false,
        active: false,
        popProgress: 0,
        tapBounce: 0,
        userScale: 1.0,
        targetUserScale: 1.0,
        userYaw: 0,
        targetYaw: 0,
        userPitch: 0,
        targetPitch: 0,
        isPlaque: false,
      };
      arPageEntries.set(pageData.page, entry);

      anchor.onTargetFound = () => {
        entry.active = true;
        entry.popProgress = 0;
        arActivePageNum = pageData.page;
        activePage = pageData;
        scanGuide.hidden = true;
        arTransformBar.hidden = false;
        updateArScaleReadout(entry.targetUserScale);
        updateStoryDock(pageData);
        playPageAudio(pageData, { playSfx: true, autoNarrate: true });
        loadArPageContent(pageData, entry);
        wakeUiControls();
      };

      anchor.onTargetLost = () => {
        entry.active = false;
        if (arActivePageNum === pageData.page) {
          arActivePageNum = null;
          activePage = null;
          scanGuide.hidden = false;
          arTransformBar.hidden = true;
          storyDock.hidden = true;
          clearUiIdle();
          stopAllAudio();
        }
      };
    }

    arGestureCleanup = attachArGestureListeners(renderer, camera);
    arResizeHandler = () => {
      if (mindarThree && typeof mindarThree.resize === "function") {
        mindarThree.resize();
        ensureMindarVideoVisible(mindarThree);
      }
    };
    window.addEventListener("resize", arResizeHandler);

    await mindarThree.start();
    ensureMindarVideoVisible(mindarThree);
    buildArPageStrip();
    setArLockedPage(arLockedPageNum);
    arRunning = true;
    showLoading("");

    arClock = new AR_THREE.Clock();
    renderer.setAnimationLoop(() => {
      const delta = Math.min(arClock.getDelta(), 0.1);
      const elapsed = arClock.elapsedTime;
      const smooth = Math.min(1, delta * 12);

      for (const entry of arPageEntries.values()) {
        if (!entry.active) continue;
        if (entry.mixer) entry.mixer.update(delta);
        for (const tex of entry.waterTextures) {
          tex.offset.y = (tex.offset.y - delta * 0.28) % 1;
        }
        if (entry.motes) animateMotes(entry.motes, delta, elapsed);

        // Smoothly interpolate user 360° swipe rotation & pinch-to-zoom scale
        entry.userScale += (entry.targetUserScale - entry.userScale) * smooth;
        entry.userYaw += (entry.targetYaw - entry.userYaw) * smooth;
        entry.userPitch += (entry.targetPitch - entry.userPitch) * smooth;

        entry.userControlGroup.rotation.set(entry.userPitch, entry.userYaw, 0);

        const baseScale = entry.isPlaque ? 1.0 : entry.pageData.arScale;
        if (entry.loaded && entry.popProgress < 1) {
          entry.popProgress = Math.min(1, entry.popProgress + delta * 1.9);
        }
        const popMult = entry.loaded ? easeOutBack(entry.popProgress) : 0.001;

        let bounceMult = 1.0;
        if (entry.tapBounce > 0) {
          entry.tapBounce = Math.max(0, entry.tapBounce - delta);
          bounceMult = 1 + Math.sin((entry.tapBounce / 0.42) * Math.PI) * 0.07;
        }

        const finalScale = Math.max(0.001, baseScale * entry.userScale * popMult * bounceMult);
        entry.userControlGroup.scale.set(finalScale, finalScale, finalScale);
      }
      renderer.render(scene, camera);
    });
  } catch (err) {
    console.error("MindAR camera start error:", err);
    showLoading("");
    stopArMode();
    camErrorDialog.showModal();
  }
};

const stopArMode = () => {
  clearUiIdle();
  document.body.classList.remove("ar-active");
  arTransformBar.hidden = true;
  if (arGestureCleanup) {
    arGestureCleanup();
    arGestureCleanup = null;
  }
  if (arResizeHandler) {
    window.removeEventListener("resize", arResizeHandler);
    arResizeHandler = null;
  }
  if (mindarThree) {
    try {
      mindarThree.renderer.setAnimationLoop(null);
      if (arRunning) mindarThree.stop();
    } catch {
      // Ignore cleanup errors if camera never initialized
    }
    mindarThree = null;
  }
  arRunning = false;
  arActivePageNum = null;
  arContainer.innerHTML = "";
  stopAllAudio();
};

// ============================================================================
// MODE B: INTERACTIVE 360° 3D STORYBOOK EXPLORER (All 12 Pages Ready!)
// ============================================================================
let expRenderer = null;
let expScene = null;
let expCamera = null;
let expControls = null;
let expClock = null;
let expRafId = null;
let expCurrentGroup = null;
let expCurrentMixer = null;
let expWaterTextures = [];
let expMotes = null;
let expTapBounce = 0;
let expActivePageData = null;
const expModelCache = new Map();
let expResizeHandler = null;
let expPointerDownPos = null;

const buildExplorerPageStrip = () => {
  explorerPageStrip.innerHTML = "";
  for (const p of STORY_PAGES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "page-pill" + (p.modelPath ? " page-pill--has3d" : "");
    btn.dataset.page = String(p.page);
    btn.textContent = `${p.page}`;
    btn.setAttribute("aria-label", `${t("pageLabel")(p.page)} — ${p.title[currentLang] || p.title.ms}`);
    btn.addEventListener("click", () => selectExplorerPage(p.page));
    explorerPageStrip.appendChild(btn);
  }
};

const syncExplorerStripSelection = (pageNum) => {
  for (const btn of explorerPageStrip.querySelectorAll(".page-pill")) {
    const isCur = Number(btn.dataset.page) === pageNum;
    if (isCur) {
      btn.setAttribute("aria-current", "page");
      btn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    } else {
      btn.removeAttribute("aria-current");
    }
  }
};

const applyExplorerMoodLighting = (mood) => {
  if (!expScene) return;
  const bgColors = {
    bright: "radial-gradient(circle at 50% 35%, #dff8f2 0%, #92d2ca 55%, #2b6260 100%)",
    afternoon: "radial-gradient(circle at 50% 35%, #fdf1d8 0%, #d8c298 55%, #5b4d37 100%)",
    magic: "radial-gradient(circle at 50% 35%, #d6fbf8 0%, #6bbec0 55%, #19444c 100%)",
    warm: "radial-gradient(circle at 50% 35%, #fff3df 0%, #d8b589 55%, #593e28 100%)",
    dramatic: "radial-gradient(circle at 50% 35%, #c5dceb 0%, #5c839e 55%, #142b3a 100%)",
    mystical: "radial-gradient(circle at 50% 35%, #dcf8ec 0%, #7bc7ae 55%, #1d4e42 100%)",
  };
  explorerWrap.style.background = bgColors[mood] || bgColors.bright;
};

const selectExplorerPage = async (pageNum, { autoNarrate = true } = {}) => {
  const pageData = STORY_PAGES.find((p) => p.page === pageNum);
  if (!pageData || !expScene) return;

  expActivePageData = pageData;
  activePage = pageData;
  syncExplorerStripSelection(pageNum);
  applyExplorerMoodLighting(pageData.mood);
  updateStoryDock(pageData);
  playPageAudio(pageData, { playSfx: true, autoNarrate });
  wakeUiControls();

  if (expCurrentGroup) {
    expScene.remove(expCurrentGroup);
    expCurrentGroup = null;
  }
  expCurrentMixer = null;
  expWaterTextures = [];
  expMotes = null;

  if (!pageData.modelPath) {
    explorerIllustStage.hidden = false;
    explorerPageImg.src = pageData.pageImage;
    explorerPageImg.alt = `${t("pageLabel")(pageData.page)} — ${pageData.title[currentLang] || pageData.title.ms}`;
    showLoading("");
    return;
  }

  explorerIllustStage.hidden = true;
  showLoading(t("loadingModel")(pageData.page));

  try {
    let gltf = expModelCache.get(pageData.page);
    if (!gltf) {
      gltf = await loadGLTF(pageData.modelPath, (pct) => {
        if (expActivePageData?.page === pageData.page) {
          showLoading(`${t("loadingModel")(pageData.page)} (${pct}%)`);
        }
      });
      expModelCache.set(pageData.page, gltf);
    }
    if (expActivePageData?.page !== pageData.page || currentMode !== "explorer") return;

    const group = new THREE.Group();
    const { sceneObj, mixer, waterTextures } = prepAnimatedModel(gltf, THREE);
    group.add(sceneObj);

    if (shouldAddAmbientMotes(pageData.page)) {
      const moteColor = pageData.mood === "magic" || pageData.mood === "mystical" ? 0x9ef9ff : 0xfff5b8;
      expMotes = createSunlitMotes(THREE, 28, moteColor);
      group.add(expMotes.points);
    }

    expScene.add(group);
    expCurrentGroup = group;
    expCurrentMixer = mixer;
    expWaterTextures = waterTextures;

    expCamera.position.set(...pageData.explorerCam);
    expControls.target.set(...pageData.explorerTarget);
    expControls.update();
  } catch (err) {
    console.error(`Explorer failed loading Page ${pageData.page}:`, err);
    showTapBubble(currentLang === "en" ? "Could not load 3D scene." : "Gagal memuatkan model 3D halaman ini.");
  } finally {
    showLoading("");
  }
};

const startExplorerMode = async (initialPage = 1) => {
  unlockAudioGesture();
  stopArMode();

  currentMode = "explorer";
  welcomeView.hidden = true;
  arView.hidden = true;
  explorerView.hidden = false;
  updateDocumentTitle();

  if (!expRenderer) {
    expScene = new THREE.Scene();
    const w = explorerWrap.clientWidth || window.innerWidth;
    const h = explorerWrap.clientHeight || window.innerHeight;

    expCamera = new THREE.PerspectiveCamera(42, w / h, 0.1, 60);
    expCamera.position.set(4.1, 3.1, 4.2);

    expRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    expRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    expRenderer.setSize(w, h);
    expRenderer.outputEncoding = THREE.sRGBEncoding;
    expRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    expRenderer.toneMappingExposure = 0.94;
    explorerWrap.innerHTML = "";
    explorerWrap.appendChild(expRenderer.domElement);

    const hemi = new THREE.HemisphereLight(0xfffcf0, 0x7da89a, 1.15);
    expScene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4d6, 1.05);
    sun.position.set(4, 7, 5);
    expScene.add(sun);
    const fill = new THREE.DirectionalLight(0xbce8ef, 0.4);
    fill.position.set(-4, 3, -4);
    expScene.add(fill);

    expControls = new OrbitControls(expCamera, expRenderer.domElement);
    expControls.enableDamping = true;
    expControls.dampingFactor = 0.08;
    expControls.minDistance = 2.0;
    expControls.maxDistance = 10.5;
    expControls.maxPolarAngle = Math.PI * 0.49;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    expRenderer.domElement.addEventListener("pointerdown", (e) => {
      expPointerDownPos = { x: e.clientX, y: e.clientY };
    });
    expRenderer.domElement.addEventListener("pointerup", (e) => {
      if (!expPointerDownPos || !expCurrentGroup || !expActivePageData) return;
      const dist = Math.hypot(e.clientX - expPointerDownPos.x, e.clientY - expPointerDownPos.y);
      expPointerDownPos = null;
      if (dist > 8) return;

      const rect = expRenderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, expCamera);
      const hits = raycaster.intersectObject(expCurrentGroup, true);
      if (hits.length > 0) {
        expTapBounce = 0.42;
        const msg = findHotspotMessage(hits[0].object, expActivePageData);
        if (msg) showTapBubble(msg);
      }
    });

    expResizeHandler = () => {
      if (!expRenderer || !expCamera) return;
      const nw = explorerWrap.clientWidth || window.innerWidth;
      const nh = explorerWrap.clientHeight || window.innerHeight;
      expCamera.aspect = nw / nh;
      expCamera.updateProjectionMatrix();
      expRenderer.setSize(nw, nh);
    };
    window.addEventListener("resize", expResizeHandler);

    buildExplorerPageStrip();
  }

  expClock = new THREE.Clock();
  const loop = () => {
    if (currentMode !== "explorer") return;
    expRafId = window.requestAnimationFrame(loop);
    const delta = Math.min(expClock.getDelta(), 0.1);
    const elapsed = expClock.elapsedTime;

    if (expCurrentMixer) expCurrentMixer.update(delta);
    for (const tex of expWaterTextures) {
      tex.offset.y = (tex.offset.y - delta * 0.28) % 1;
    }
    if (expMotes) animateMotes(expMotes, delta, elapsed);
    if (expCurrentGroup && expTapBounce > 0) {
      expTapBounce = Math.max(0, expTapBounce - delta);
      const b = 1 + Math.sin((expTapBounce / 0.42) * Math.PI) * 0.05;
      expCurrentGroup.scale.set(b, b, b);
    }

    expControls.update();
    expRenderer.render(expScene, expCamera);
  };
  if (expRafId) window.cancelAnimationFrame(expRafId);
  loop();

  await selectExplorerPage(initialPage, { autoNarrate: true });
};

const stopExplorerMode = () => {
  if (expRafId) {
    window.cancelAnimationFrame(expRafId);
    expRafId = null;
  }
  stopAllAudio();
};

const goHome = () => {
  clearUiIdle();
  stopArMode();
  stopExplorerMode();
  currentMode = "welcome";
  activePage = null;
  arView.hidden = true;
  explorerView.hidden = true;
  storyDock.hidden = true;
  tapBubble.hidden = true;
  loadingPill.hidden = true;
  welcomeView.hidden = false;
  updateDocumentTitle();
};

const openPreScanVoiceModal = ({ showStartBtn = true } = {}) => {
  clearUiIdle();
  unlockAudioGesture();
  guideBtnProceed.hidden = !showStartBtn;
  for (const radio of document.querySelectorAll('input[name="pre-scan-voice"]')) {
    radio.checked = radio.value === currentLang;
  }
  guideDialog.showModal();
};

// ============================================================================
// WIRE UI CONTROLS & EVENTS
// ============================================================================
const initApp = () => {
  // Language / Narrator voice toggles across all views
  for (const btn of document.querySelectorAll("[data-lang-btn]")) {
    btn.addEventListener("click", () => {
      applyLanguage(btn.getAttribute("data-lang-btn"));
    });
  }

  // Pre-scan narrator voice radio cards inside Guide modal
  for (const radio of document.querySelectorAll('input[name="pre-scan-voice"]')) {
    radio.addEventListener("change", () => {
      if (radio.checked) applyLanguage(radio.value);
    });
  }

  // Mute toggles across AR & Explorer views
  for (const btn of document.querySelectorAll("[data-mute-btn]")) {
    btn.addEventListener("click", () => {
      isMuted = !isMuted;
      syncMuteUI();
    });
  }

  // Welcome Screen buttons — opens pre-scan voice selector & AR guide before scanning!
  document.getElementById("btn-start-ar").addEventListener("click", () => {
    openPreScanVoiceModal({ showStartBtn: true });
  });

  document.getElementById("btn-open-explorer").addEventListener("click", () => {
    startExplorerMode(1);
  });

  document.getElementById("btn-open-guide").addEventListener("click", () => {
    openPreScanVoiceModal({ showStartBtn: true });
  });

  // Guide Modal close handler
  guideDialog.addEventListener("close", () => {
    const action = guideDialog.returnValue;
    guideDialog.returnValue = "";
    if (action === "start-ar") {
      startArMode();
    } else {
      wakeUiControls();
    }
  });

  // Wake auto-transparent HUD buttons whenever the user touches/interacts with any button or story dock
  for (const uiRegion of document.querySelectorAll(".hud-stack, #story-dock")) {
    for (const evtName of ["pointerdown", "click", "focusin", "keydown"]) {
      uiRegion.addEventListener(evtName, () => wakeUiControls(), { passive: true });
    }
  }

  // Camera Error Modal close handler
  camErrorDialog.addEventListener("close", () => {
    const action = camErrorDialog.returnValue;
    camErrorDialog.returnValue = "";
    if (action === "explorer") {
      startExplorerMode(1);
    } else if (currentMode === "ar") {
      goHome();
    }
  });

  // AR HUD buttons
  document.getElementById("ar-btn-home").addEventListener("click", goHome);
  document.getElementById("ar-btn-explorer").addEventListener("click", () => {
    startExplorerMode(arActivePageNum || 1);
  });
  document.getElementById("ar-btn-help").addEventListener("click", () => {
    openPreScanVoiceModal({ showStartBtn: false });
  });

  // AR Zoom & Reset Controls
  document.getElementById("ar-btn-zoom-out").addEventListener("click", () => stepActiveArScale(-0.2));
  document.getElementById("ar-btn-zoom-in").addEventListener("click", () => stepActiveArScale(0.2));
  document.getElementById("ar-btn-reset-transform").addEventListener("click", resetActiveArTransform);

  // Explorer HUD buttons
  document.getElementById("exp-btn-home").addEventListener("click", goHome);
  document.getElementById("exp-btn-ar").addEventListener("click", () => {
    openPreScanVoiceModal({ showStartBtn: true });
  });
  document.getElementById("exp-btn-reset").addEventListener("click", () => {
    if (expActivePageData && expCamera && expControls) {
      expCamera.position.set(...expActivePageData.explorerCam);
      expControls.target.set(...expActivePageData.explorerTarget);
      expControls.update();
    }
  });

  // Story Dock Audio & Collapse controls
  dockToggle.addEventListener("click", () => {
    storyDock.classList.toggle("is-collapsed");
    updateStoryDock(activePage);
  });

  btnVoiceToggle.addEventListener("click", () => {
    unlockAudioGesture();
    if (!activePage) return;
    if (isMuted) {
      isMuted = false;
      syncMuteUI();
    }
    if (!narratorAudio.paused && !narratorAudio.ended) {
      narratorAudio.pause();
    } else {
      const voiceSrc = getNarratorSrc(activePage);
      if (voiceSrc && (!narratorAudio.src || !narratorAudio.src.endsWith(voiceSrc.replace("./", "")))) {
        narratorAudio.src = voiceSrc;
      }
      if (narratorAudio.ended) narratorAudio.currentTime = 0;
      narratorAudio.play().catch(() => {});
    }
  });

  btnVoiceReplay.addEventListener("click", () => {
    unlockAudioGesture();
    if (!activePage) return;
    if (isMuted) {
      isMuted = false;
      syncMuteUI();
    }
    const voiceSrc = getNarratorSrc(activePage);
    if (!voiceSrc) return;
    narratorAudio.src = voiceSrc;
    narratorAudio.currentTime = 0;
    narratorAudio.play().catch(() => {});
  });

  // Initialize default language & optional deep links (?mode=3d&page=7&lang=sg)
  const params = new URLSearchParams(window.location.search);
  const initialLang = params.get("lang");
  applyLanguage(initialLang === "en" || initialLang === "sg" ? initialLang : "ms");
  if (params.get("mode") === "3d") {
    const p = Math.max(1, Math.min(12, Number(params.get("page")) || 1));
    startExplorerMode(p);
  }
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initApp, { once: true });
} else {
  initApp();
}
