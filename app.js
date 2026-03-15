/*
  VitalsID Prototype Logic
  ------------------------------------------------------------
  This file implements all six requested hackathon phases:
  1) Default Active Scan UI
  2) Webcam stream + canvas layering
  3) MediaPipe Face Mesh 3D landmark grid rendering
  4) rPPG simulation (random BPM while face is visible)
  5) Flash challenge for simulated pupil miosis verification
  6) Hidden hacker kill-switch (H key) for lockdown UI
*/

(() => {
  "use strict";

  // -----------------------------
  // DOM references
  // -----------------------------
  const screenActive = document.getElementById("screen-active");
  const screenLockdown = document.getElementById("screen-lockdown");

  const inputVideo = document.getElementById("inputVideo");
  const outputCanvas = document.getElementById("outputCanvas");
  const outputCtx = outputCanvas.getContext("2d", { willReadFrequently: true });

  const lockdownCanvas = document.getElementById("lockdown-canvas");
  const lockdownCtx = lockdownCanvas.getContext("2d");

  const bpmDisplay = document.getElementById("bpm-display");
  const heartbeatSvg = document.getElementById("heartbeat-svg");
  const heartbeatPath = document.getElementById("heartbeat-path");

  const pupilBadge = document.getElementById("pupil-badge");
  const constrictionLabel = document.getElementById("constriction-label");
  const constrictionBar = document.getElementById("constriction-bar");

  const btnStartScan = document.getElementById("btn-start-scan");
  const btnRecalibrate = document.getElementById("btn-recalibrate");
  const btnOverride = document.getElementById("btn-override");
  const btnResetActive = document.getElementById("btn-reset-active");
  const initOverlay = document.getElementById("init-overlay");
  const scanIdleOverlay = document.getElementById("scan-idle-overlay");
  const cameraFallback = document.getElementById("camera-fallback");
  const cameraFallbackMessage = document.getElementById("camera-fallback-message");
  const btnRetryCamera = document.getElementById("btn-retry-camera");
  const journeyStep = document.getElementById("journey-step");
  const journeyGuidance = document.getElementById("journey-guidance");
  const journeyProgress = document.getElementById("journey-progress");
  const phraseTarget = document.getElementById("phrase-target");
  const phraseStatus = document.getElementById("phrase-status");
  const btnPhraseDone = document.getElementById("btn-phrase-done");
  const avSyncBadge = document.getElementById("av-sync-badge");
  const spectrogram = document.getElementById("spectrogram");
  const fusionScore = document.getElementById("fusion-score");
  const verdictBadge = document.getElementById("verdict-badge");
  const phaseHandshake = document.getElementById("phase-handshake");
  const phaseBio = document.getElementById("phase-bio");
  const phasePupil = document.getElementById("phase-pupil");
  const phaseAudio = document.getElementById("phase-audio");
  const phaseVerdict = document.getElementById("phase-verdict");

  // -----------------------------
  // Runtime state
  // -----------------------------
  let faceDetected = false;
  let hackMode = false;
  let mediaStream = null;
  let faceMesh = null;
  let cameraLoop = null;
  let waveformFrameId = null;
  let smoothedBpm = 0;
  let targetBpm = 72;
  let waveformEnabled = false;
  let smoothedLandmarks = null;
  let journeyTimerId = null;
  let handshakeObservedMs = 0;
  let phraseConfirmed = false;
  let journeyStartMs = 0;
  let flashAutoTriggered = false;
  let currentPhrase = "";
  let scanningStarted = false;
  let bootInProgress = false;
  let resizeBound = false;

  // Hackathon shortcut placeholder value from forehead green channel.
  // In production this would feed a temporal signal pipeline + FFT.
  let latestForeheadGreen = 0;

  const ACTIVE_WAVE_PATH =
    "M0 50 L20 50 L25 30 L30 70 L35 50 L60 50 L65 10 L70 90 L75 50 L100 50 L120 50 L125 30 L130 70 L135 50 L160 50 L165 10 L170 90 L175 50 L200 50 L220 50 L225 30 L230 70 L235 50 L260 50 L265 10 L270 90 L275 50 L300 50 L320 50 L325 30 L330 70 L335 50 L360 50 L365 10 L370 90 L375 50 L400 50";
  const FLAT_WAVE_PATH = "M0 50 L400 50";
  const INIT_MIN_DURATION_MS = 1200;
  const LANDMARK_SMOOTHING_ALPHA = 0.72;
  const JOURNEY_DURATION_MS = 30000;
  const PHRASES = [
    "Blue Monkey",
    "Silver River",
    "Silent Falcon",
    "Arctic Echo",
    "Neon Harbor",
    "Crystal Orbit",
  ];

  // -----------------------------
  // Helpers: UI state
  // -----------------------------
  function setBpm(value) {
    bpmDisplay.textContent = String(value);
  }

  function setScanControlsEnabled(enabled) {
    btnRecalibrate.disabled = !enabled;
    btnOverride.disabled = !enabled;

    if (enabled) {
      btnRecalibrate.classList.remove("opacity-50", "cursor-not-allowed");
      btnOverride.classList.remove("opacity-50", "cursor-not-allowed");
    } else {
      btnRecalibrate.classList.add("opacity-50", "cursor-not-allowed");
      btnOverride.classList.add("opacity-50", "cursor-not-allowed");
    }
  }

  function setJourneyStep(text) {
    if (journeyStep) {
      journeyStep.textContent = text;
    }
  }

  function setJourneyGuidance(text) {
    if (journeyGuidance) {
      journeyGuidance.textContent = text;
    }
  }

  function setJourneyProgress(percent) {
    if (journeyProgress) {
      const safe = Math.max(0, Math.min(100, percent));
      journeyProgress.style.width = `${safe.toFixed(1)}%`;
    }
  }

  function setPhasePanel(phase) {
    const panelMap = {
      handshake: phaseHandshake,
      bio: phaseBio,
      pupil: phasePupil,
      audio: phaseAudio,
      verdict: phaseVerdict,
    };

    Object.entries(panelMap).forEach(([key, panel]) => {
      if (!panel) {
        return;
      }

      if (key === phase) {
        panel.classList.remove("hidden");
      } else {
        panel.classList.add("hidden");
      }
    });
  }

  function updateFusionScoreDisplay(value) {
    if (fusionScore) {
      fusionScore.textContent = value.toFixed(1);
    }
  }

  function setVerdict(status) {
    if (!verdictBadge) {
      return;
    }

    if (status === "granted") {
      verdictBadge.textContent = "ACCESS GRANTED";
      verdictBadge.className =
        "rounded border border-white/20 bg-white/15 px-2 py-1 text-[10px] font-semibold text-white";
      return;
    }

    if (status === "denied") {
      verdictBadge.textContent = "ACCESS DENIED";
      verdictBadge.className =
        "rounded border border-red-400/40 bg-red-500/15 px-2 py-1 text-[10px] font-semibold text-red-200";
      return;
    }

    verdictBadge.textContent = "IN PROGRESS";
    verdictBadge.className =
      "rounded border border-white/20 bg-white/10 px-2 py-1 text-[10px] font-semibold text-slate-200";
  }

  function randomPhrase() {
    const index = Math.floor(Math.random() * PHRASES.length);
    return PHRASES[index];
  }

  function resetJourneyUi() {
    setJourneyStep("Step 1/5 - Face Scan");
    setJourneyGuidance("Step 1: Face Handshake");
    setJourneyProgress(0);
    setPhasePanel("handshake");
    setVerdict("progress");
    updateFusionScoreDisplay(0);

    if (phraseTarget) {
      phraseTarget.textContent = "--";
    }
    if (phraseStatus) {
      phraseStatus.textContent = "Awaiting Phase";
      phraseStatus.className = "text-[10px] text-slate-400";
    }
    if (avSyncBadge) {
      avSyncBadge.textContent = "LIP-SYNC: PENDING";
      avSyncBadge.className =
        "bg-white/5 text-slate-300 text-[10px] font-semibold px-2 py-1 rounded border border-white/20";
    }
    if (spectrogram) {
      spectrogram.classList.remove("spec-active");
    }

    if (btnPhraseDone) {
      btnPhraseDone.disabled = true;
      btnPhraseDone.classList.add("opacity-50", "cursor-not-allowed");
    }
  }

  function stopJourney() {
    if (journeyTimerId !== null) {
      window.clearInterval(journeyTimerId);
      journeyTimerId = null;
    }
  }

  function computeFusionScore() {
    const handshakeScore = Math.min(1, handshakeObservedMs / 1800) * 35;
    const flashScore = flashAutoTriggered ? 25 : 0;
    const meshScore = faceDetected ? 20 : 10;
    const phraseScore = phraseConfirmed ? 20 : 0;
    return Math.max(0, Math.min(100, handshakeScore + flashScore + meshScore + phraseScore));
  }

  function startJourney() {
    stopJourney();
    journeyStartMs = Date.now();
    handshakeObservedMs = 0;
    phraseConfirmed = false;
    flashAutoTriggered = false;
    currentPhrase = randomPhrase();
    resetJourneyUi();

    journeyTimerId = window.setInterval(() => {
      const elapsed = Date.now() - journeyStartMs;
      const progressPercent = (elapsed / JOURNEY_DURATION_MS) * 100;
      setJourneyProgress(progressPercent);

      if (elapsed <= 6000) {
        setJourneyStep("Step 1/5 - Face Scan");
        setJourneyGuidance("Step 1: Face Handshake");
        setPhasePanel("handshake");
        if (faceDetected) {
          handshakeObservedMs += 250;
        }
      } else if (elapsed <= 12000) {
        setJourneyStep("Step 2/5 - Biological Signature");
        setJourneyGuidance("Step 2: Biological Signature");
        setPhasePanel("bio");
      } else if (elapsed <= 18000) {
        setJourneyStep("Step 3/5 - Pupil Muscle Test");
        setJourneyGuidance("Step 3: Pupil Muscle Test");
        setPhasePanel("pupil");

        if (!flashAutoTriggered) {
          flashAutoTriggered = true;
          triggerFlashChallenge();
        }
      } else if (elapsed <= 25000) {
        setJourneyStep("Step 4/5 - Audio Visual Analysis");
        setJourneyGuidance("Step 4: Audio Visual Analysis");
        setPhasePanel("audio");

        if (btnPhraseDone) {
          btnPhraseDone.disabled = false;
          btnPhraseDone.classList.remove("opacity-50", "cursor-not-allowed");
        }

        if (phraseTarget) {
          phraseTarget.textContent = currentPhrase;
        }
        if (phraseStatus) {
          phraseStatus.textContent = phraseConfirmed ? "Phrase Captured" : "Say phrase and confirm";
          phraseStatus.className = phraseConfirmed ? "text-[10px] text-slate-200" : "text-[10px] text-slate-400";
        }
        if (spectrogram) {
          spectrogram.classList.add("spec-active");
        }
        if (avSyncBadge) {
          avSyncBadge.textContent = phraseConfirmed ? "LIP-SYNC: OK" : "LIP-SYNC: TESTING";
        }
      } else if (elapsed <= JOURNEY_DURATION_MS) {
        setJourneyStep("Step 5/5 - Final Verdict");
        setJourneyGuidance("Step 5: Confidence Fusion Verdict");
        setPhasePanel("verdict");

        if (spectrogram) {
          spectrogram.classList.remove("spec-active");
        }
      } else {
        const score = computeFusionScore();
        updateFusionScoreDisplay(score);
        setVerdict(score >= 75 ? "granted" : "denied");
        setJourneyStep("Verification Complete");
        setJourneyGuidance(score >= 75 ? "Verification Passed" : "Verification Failed");
        setJourneyProgress(100);
        stopJourney();
        return;
      }

      updateFusionScoreDisplay(computeFusionScore());
    }, 250);
  }

  function showInitOverlay() {
    if (!initOverlay) {
      return;
    }

    initOverlay.classList.remove("hidden", "is-hidden");
  }

  function setIdleOverlayVisible(visible) {
    if (!scanIdleOverlay) {
      return;
    }

    if (visible) {
      scanIdleOverlay.classList.remove("hidden");
    } else {
      scanIdleOverlay.classList.add("hidden");
    }
  }

  function hideInitOverlay() {
    if (!initOverlay) {
      return;
    }

    initOverlay.classList.add("is-hidden");
    window.setTimeout(() => {
      initOverlay.classList.add("hidden");
    }, 320);
  }

  function showCameraFallback(message) {
    if (!cameraFallback) {
      return;
    }

    if (cameraFallbackMessage && message) {
      cameraFallbackMessage.textContent = message;
    }

    cameraFallback.classList.remove("hidden");
    cameraFallback.classList.add("flex");
  }

  function hideCameraFallback() {
    if (!cameraFallback) {
      return;
    }

    cameraFallback.classList.add("hidden");
    cameraFallback.classList.remove("flex");
  }

  function setHeartbeatActive(isActive) {
    heartbeatPath.setAttribute("d", isActive ? ACTIVE_WAVE_PATH : FLAT_WAVE_PATH);
    heartbeatSvg.classList.toggle("waveform-animate", isActive);
    waveformEnabled = isActive;
  }

  function updatePupilBadgeVerified() {
    pupilBadge.textContent = "REFLEX: VERIFIED";
    pupilBadge.className =
      "bg-white/10 text-slate-100 text-[10px] font-semibold px-2 py-1 rounded border border-white/20";

    constrictionLabel.textContent = "340ms (OPTIMAL)";
    constrictionLabel.className = "text-slate-200";
    constrictionBar.className = "bg-slate-200 h-full w-[85%] transition-all duration-500";
  }

  function buildPhysiologicalPath(nowMs) {
    const width = 400;
    const height = 100;
    const baseline = 50;
    const effectiveBpm = Math.max(58, Math.min(95, smoothedBpm || targetBpm || 72));
    const beatPeriodMs = 60000 / effectiveBpm;
    const motionSec = nowMs / 1000;

    let d = "";
    const samples = 90;

    for (let i = 0; i <= samples; i += 1) {
      const x = (i / samples) * width;
      const tMs = nowMs + (x / width) * beatPeriodMs * 1.8;
      const phase = (tMs % beatPeriodMs) / beatPeriodMs;

      const pWave = 2.2 * Math.exp(-Math.pow((phase - 0.18) / 0.04, 2));
      const qDip = -4.5 * Math.exp(-Math.pow((phase - 0.36) / 0.018, 2));
      const rSpike = 16 * Math.exp(-Math.pow((phase - 0.395) / 0.012, 2));
      const sDip = -7 * Math.exp(-Math.pow((phase - 0.435) / 0.02, 2));
      const tWave = 4.2 * Math.exp(-Math.pow((phase - 0.68) / 0.075, 2));
      const breathing = Math.sin((motionSec + x / width) * Math.PI * 0.65) * 0.65;

      const y = baseline - (pWave + qDip + rSpike + sDip + tWave + breathing);
      d += i === 0 ? `M${x.toFixed(2)} ${y.toFixed(2)}` : ` L${x.toFixed(2)} ${y.toFixed(2)}`;
    }

    return d;
  }

  function startWaveformLoop() {
    if (waveformFrameId !== null) {
      return;
    }

    const tick = (nowMs) => {
      if (!hackMode && waveformEnabled) {
        heartbeatPath.setAttribute("d", buildPhysiologicalPath(nowMs));
      } else {
        heartbeatPath.setAttribute("d", FLAT_WAVE_PATH);
      }

      waveformFrameId = window.requestAnimationFrame(tick);
    };

    waveformFrameId = window.requestAnimationFrame(tick);
  }

  function smoothFaceLandmarks(rawLandmarks) {
    if (!Array.isArray(rawLandmarks) || rawLandmarks.length === 0) {
      smoothedLandmarks = null;
      return rawLandmarks;
    }

    if (!smoothedLandmarks || smoothedLandmarks.length !== rawLandmarks.length) {
      smoothedLandmarks = rawLandmarks.map((point) => ({ ...point }));
      return smoothedLandmarks;
    }

    for (let i = 0; i < rawLandmarks.length; i += 1) {
      const prev = smoothedLandmarks[i];
      const curr = rawLandmarks[i];

      prev.x = prev.x * LANDMARK_SMOOTHING_ALPHA + curr.x * (1 - LANDMARK_SMOOTHING_ALPHA);
      prev.y = prev.y * LANDMARK_SMOOTHING_ALPHA + curr.y * (1 - LANDMARK_SMOOTHING_ALPHA);
      prev.z = prev.z * LANDMARK_SMOOTHING_ALPHA + curr.z * (1 - LANDMARK_SMOOTHING_ALPHA);
    }

    return smoothedLandmarks;
  }

  // -----------------------------
  // Phase 5: white screen flash test
  // -----------------------------
  function triggerFlashChallenge() {
    // Prevent duplicate overlays if the user clicks repeatedly.
    if (document.querySelector(".flash-overlay")) {
      return;
    }

    const overlay = document.createElement("div");
    overlay.className = "flash-overlay";
    document.body.appendChild(overlay);

    // Exactly 200ms flash as requested.
    window.setTimeout(() => {
      overlay.remove();
      updatePupilBadgeVerified();
    }, 200);
  }

  btnRecalibrate.addEventListener("click", triggerFlashChallenge);
  btnOverride.addEventListener("click", triggerFlashChallenge);

  if (btnPhraseDone) {
    btnPhraseDone.addEventListener("click", () => {
      phraseConfirmed = true;
      if (phraseStatus) {
        phraseStatus.textContent = "Phrase Captured";
        phraseStatus.className = "text-[10px] text-slate-200";
      }
      if (avSyncBadge) {
        avSyncBadge.textContent = "LIP-SYNC: OK";
      }
    });
  }

  // -----------------------------
  // Phase 4: rPPG simulation timer
  // -----------------------------
  window.setInterval(() => {
    if (hackMode || !faceDetected) {
      targetBpm = 0;
      smoothedBpm = Math.max(0, smoothedBpm - 8);
      setBpm(0);
      setHeartbeatActive(false);
      return;
    }

    // Smoother pseudo-physiological simulation around the requested 68-75 range.
    const drift = Math.floor(Math.random() * (75 - 68 + 1)) + 68;
    targetBpm = drift;
    smoothedBpm += (targetBpm - smoothedBpm) * 0.22;
    setBpm(Math.round(smoothedBpm));
    setHeartbeatActive(true);
  }, 700);

  // -----------------------------
  // Canvas sizing utilities
  // -----------------------------
  function syncCanvasSize() {
    const targetWidth = inputVideo.videoWidth || 1280;
    const targetHeight = inputVideo.videoHeight || 720;

    outputCanvas.width = targetWidth;
    outputCanvas.height = targetHeight;

    lockdownCanvas.width = targetWidth;
    lockdownCanvas.height = targetHeight;
  }

  // -----------------------------
  // Forehead extraction (rPPG simulation input)
  // -----------------------------
  function sampleForeheadGreenChannel(landmarks) {
    // Forehead-relevant points near upper facial region.
    const foreheadIndices = [10, 67, 109, 338, 297];

    const points = foreheadIndices
      .map((idx) => landmarks[idx])
      .filter(Boolean)
      .map((p) => ({
        x: Math.floor(p.x * outputCanvas.width),
        y: Math.floor(p.y * outputCanvas.height),
      }));

    if (points.length === 0) {
      return 0;
    }

    const minX = Math.max(0, Math.min(...points.map((p) => p.x)));
    const maxX = Math.min(outputCanvas.width - 1, Math.max(...points.map((p) => p.x)));
    const minY = Math.max(0, Math.min(...points.map((p) => p.y)));
    const maxY = Math.min(outputCanvas.height - 1, Math.max(...points.map((p) => p.y)));

    const boxWidth = Math.max(1, maxX - minX);
    const boxHeight = Math.max(1, maxY - minY);

    const pixelData = outputCtx.getImageData(minX, minY, boxWidth, boxHeight).data;

    // Average green channel for this forehead ROI.
    let greenSum = 0;
    let pixelCount = 0;

    for (let i = 1; i < pixelData.length; i += 4) {
      greenSum += pixelData[i];
      pixelCount += 1;
    }

    if (pixelCount === 0) {
      return 0;
    }

    return greenSum / pixelCount;
  }

  // -----------------------------
  // Phase 6: kill-switch lockdown
  // -----------------------------
  async function activateLockdownMode() {
    if (hackMode) {
      return;
    }

    hackMode = true;
    stopJourney();
    faceDetected = false;
    smoothedLandmarks = null;
    setBpm(0);
    setHeartbeatActive(false);

    // Freeze the last rendered frame into the lockdown view.
    lockdownCtx.drawImage(outputCanvas, 0, 0, lockdownCanvas.width, lockdownCanvas.height);

    // Swap dashboards immediately.
    screenActive.classList.add("hidden");
    screenLockdown.classList.remove("hidden");

    // Stop ongoing MediaPipe camera loop if available.
    if (cameraLoop && typeof cameraLoop.stop === "function") {
      cameraLoop.stop();
      cameraLoop = null;
    }

    // Stop physical webcam stream.
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
    }
  }

  async function resetToActiveMode() {
    if (!hackMode) {
      return;
    }

    // Return UI first so the transition feels immediate in demos.
    screenLockdown.classList.add("hidden");
    screenActive.classList.remove("hidden");

    hackMode = false;
    faceDetected = false;
    targetBpm = 72;
    smoothedBpm = 0;
    smoothedLandmarks = null;
    scanningStarted = false;
    stopJourney();
    setBpm(0);
    setHeartbeatActive(false);

    // Reset ocular card state for a fresh session.
    pupilBadge.textContent = "REFLEX: PENDING";
    pupilBadge.className =
      "bg-white/5 text-slate-300 text-[10px] font-semibold px-2 py-1 rounded border border-white/20";
    constrictionLabel.textContent = "Awaiting Flash Test";
    constrictionLabel.className = "text-slate-400";
    constrictionBar.className = "bg-slate-500 h-full w-[20%] transition-all duration-500";

    // Ensure previous tracks are released.
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }

    if (cameraLoop && typeof cameraLoop.stop === "function") {
      cameraLoop.stop();
      cameraLoop = null;
    }

    hideCameraFallback();
    setScanControlsEnabled(false);
    setIdleOverlayVisible(true);
    resetJourneyUi();
    setJourneyStep("Ready - Tap Start Scan");
    setJourneyGuidance("Step 1: Face Handshake");

    if (btnStartScan) {
      btnStartScan.disabled = false;
      btnStartScan.classList.remove("opacity-60", "cursor-not-allowed");
      btnStartScan.innerHTML = '<span class="material-symbols-outlined text-sm">play_arrow</span>START SCAN';
    }
  }

  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() === "h") {
      activateLockdownMode();
    }
  });

  if (btnResetActive) {
    btnResetActive.addEventListener("click", resetToActiveMode);
  }

  if (btnRetryCamera) {
    btnRetryCamera.addEventListener("click", () => {
      boot();
    });
  }

  // -----------------------------
  // Phase 3: MediaPipe setup
  // -----------------------------
  async function initFaceMeshPipeline() {
    if (typeof FaceMesh === "undefined" || typeof Camera === "undefined") {
      throw new Error("MediaPipe libraries failed to load from CDN.");
    }

    faceMesh = new FaceMesh({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
    });

    faceMesh.setOptions({
      maxNumFaces: 1,
      refineLandmarks: true,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

    faceMesh.onResults((results) => {
      if (hackMode) {
        return;
      }

      outputCtx.save();
      outputCtx.clearRect(0, 0, outputCanvas.width, outputCanvas.height);

      // Draw base webcam frame first so the canvas becomes the visible live feed.
      outputCtx.drawImage(results.image, 0, 0, outputCanvas.width, outputCanvas.height);

      const hasFace =
        Array.isArray(results.multiFaceLandmarks) && results.multiFaceLandmarks.length > 0;

      faceDetected = hasFace;

      if (hasFace) {
        const landmarks = smoothFaceLandmarks(results.multiFaceLandmarks[0]);

        // Draw full 468-point topographic mesh in neon cyan.
        drawConnectors(outputCtx, landmarks, FACEMESH_TESSELATION, {
          color: "#e5e7eb",
          lineWidth: 0.7,
        });
        drawLandmarks(outputCtx, landmarks, {
          color: "#f3f4f6",
          radius: 0.8,
        });

        latestForeheadGreen = sampleForeheadGreenChannel(landmarks);
      } else {
        smoothedLandmarks = null;
      }

      outputCtx.restore();
    });

    cameraLoop = new Camera(inputVideo, {
      onFrame: async () => {
        if (faceMesh && !hackMode) {
          await faceMesh.send({ image: inputVideo });
        }
      },
      width: 1280,
      height: 720,
    });

    await cameraLoop.start();
  }

  // -----------------------------
  // Phase 2: webcam setup
  // -----------------------------
  async function initWebcam() {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });

    inputVideo.srcObject = mediaStream;

    await inputVideo.play();
    syncCanvasSize();
  }

  // -----------------------------
  // Bootstrap
  // -----------------------------
  async function boot() {
    if (bootInProgress || scanningStarted) {
      return;
    }

    bootInProgress = true;

    try {
      showInitOverlay();
      hideCameraFallback();

      const initStart = Date.now();
      await initWebcam();
      await initFaceMeshPipeline();

      const elapsed = Date.now() - initStart;
      if (elapsed < INIT_MIN_DURATION_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, INIT_MIN_DURATION_MS - elapsed));
      }

      if (!resizeBound) {
        window.addEventListener("resize", syncCanvasSize);
        resizeBound = true;
      }

      setHeartbeatActive(false);
      setBpm(0);
      startWaveformLoop();
      hideInitOverlay();
      setIdleOverlayVisible(false);
      setScanControlsEnabled(true);
      startJourney();

      scanningStarted = true;
      if (btnStartScan) {
        btnStartScan.disabled = true;
        btnStartScan.classList.add("opacity-60", "cursor-not-allowed");
        btnStartScan.innerHTML = '<span class="material-symbols-outlined text-sm">check_circle</span>SCAN ACTIVE';
      }

      // Expose debug information for demos and judge Q&A.
      window.vitalsIdDebug = {
        get foreheadGreenAverage() {
          return latestForeheadGreen;
        },
      };
    } catch (error) {
      console.error("VitalsID initialization failed:", error);
      hideInitOverlay();
      scanningStarted = false;

      const fallbackText =
        error && (error.name === "NotAllowedError" || error.name === "SecurityError")
          ? "Camera permission was denied. Please allow camera access and retry."
          : "Camera is unavailable. Check that no other app is using it, then retry.";

      showCameraFallback(fallbackText);
    } finally {
      bootInProgress = false;
    }
  }

  setScanControlsEnabled(false);
  setIdleOverlayVisible(true);
  resetJourneyUi();
  setJourneyStep("Ready - Tap Start Scan");
  setJourneyGuidance("Step 1: Face Handshake");
  setPhasePanel("handshake");

  if (btnStartScan) {
    btnStartScan.addEventListener("click", boot);
  }
})();
