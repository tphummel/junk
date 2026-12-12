(async function () {
  const camera = document.getElementById("camera");
  const deck = document.getElementById("deck");
  const bar = document.getElementById("bottom-bar");
  const message = document.getElementById("message");

  let layout = 1;
  let micStream = null;
  let recorder = null;
  let displayStream = null;

  function say(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  // Config: all sizing lives in config.json.
  const config = await (await fetch("config.json", { cache: "no-store" })).json();
  const root = document.documentElement.style;
  const px = (n) => n + "px";
  root.setProperty("--bar-h", px(config.bottomBar.height));
  root.setProperty("--pip-w", px(config.pip.width));
  root.setProperty("--pip-h", px(config.pip.height));
  root.setProperty("--pip-right", px(config.pip.right));
  root.setProperty("--pip-gap", px(config.pip.gapFromBottomBar));
  root.setProperty("--inset-w", px(config.inset.width));
  root.setProperty("--inset-h", px(config.inset.height));
  root.setProperty("--inset-right", px(config.inset.right));
  root.setProperty("--inset-gap", px(config.inset.gapFromBottomBar));

  // Bottom bar: injected inline; scripts are recreated so they run.
  try {
    const res = await fetch("/upload/bottom.html", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    bar.innerHTML = await res.text();
    bar.querySelectorAll("script").forEach((old) => {
      const s = document.createElement("script");
      for (const a of old.attributes) s.setAttribute(a.name, a.value);
      s.textContent = old.textContent;
      old.replaceWith(s);
    });
  } catch (e) {
    bar.textContent = "upload/bottom.html was not found.";
  }

  // Esc inside the deck returns focus to this page. Same origin, so we can listen in the frame.
  function hookDeck() {
    try {
      deck.contentWindow.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          deck.blur();
          window.focus();
        }
      });
    } catch (e) { /* cross-origin deck: Esc cannot be handled */ }
  }
  if (deck.contentDocument && deck.contentDocument.readyState === "complete") hookDeck();
  deck.addEventListener("load", hookDeck);

  // Camera and microphone.
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: true,
    });
    camera.srcObject = micStream;
  } catch (e) {
    say("Camera and microphone access is needed. Allow it in the address bar and reload.");
  }

  function setLayout(n) {
    layout = n;
    document.body.className = "layout-" + n;
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  }

  async function startRecording() {
    if (!micStream) return say("Camera and microphone access is needed before recording.");
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
      });
    } catch (e) {
      return; // prompt cancelled
    }
    window.focus();
    const tracks = [...displayStream.getVideoTracks(), ...micStream.getAudioTracks()];
    const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
      .find((m) => MediaRecorder.isTypeSupported(m));
    const chunks = [];
    recorder = new MediaRecorder(new MediaStream(tracks), {
      mimeType: mime,
      videoBitsPerSecond: 8000000,
    });
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      displayStream.getTracks().forEach((t) => t.stop());
      const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `take_${stamp()}.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      recorder = null;
    };
    // Stopping from the browser's own "stop sharing" button also ends the take.
    displayStream.getVideoTracks()[0].addEventListener("ended", stopRecording);
    recorder.start(1000);
  }

  function stopRecording() {
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  // Parent keys. These only fire while this page has focus; the deck handles its own keys.
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "l") {
      setLayout((layout % 3) + 1);
    } else if (k === "d") {
      deck.focus();
      deck.contentWindow.focus();
    } else if (k === " ") {
      recorder ? stopRecording() : startRecording();
    } else {
      return;
    }
    e.preventDefault();
  });
  window.focus();
})();
