"""UI mínima y directa de HTML Launcher PC (pantalla de arrastre)."""

DROP_UI_HTML = r"""<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>__TITLE__</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    height: 100%;
    background: #090e1a;
    color: #e5e7eb;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    user-select: none;
  }
  .zone {
    width: min(88vw, 460px);
    padding: 46px 32px;
    border: 2px dashed #334155;
    border-radius: 22px;
    background: #0f172a;
    text-align: center;
    cursor: pointer;
    transition: all 0.16s ease;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  }
  .zone:hover, .zone.drag {
    border-color: #38bdf8;
    background: #132038;
    transform: scale(1.015);
  }
  .icon {
    width: 56px;
    height: 56px;
    margin: 0 auto 16px;
    border-radius: 16px;
    background: linear-gradient(135deg, #0284c7, #6366f1);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 26px;
    font-weight: 800;
    color: #fff;
    box-shadow: 0 8px 26px rgba(56, 189, 248, 0.35);
  }
  h1 {
    margin: 0 0 8px;
    font-size: 22px;
    letter-spacing: -0.02em;
  }
  p {
    margin: 0;
    font-size: 13.5px;
    color: #94a3b8;
    line-height: 1.5;
  }
  .hint {
    margin-top: 22px;
    font-size: 12px;
    color: #64748b;
    line-height: 1.7;
  }
  kbd {
    background: #1e293b;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 2px 6px;
    font-size: 11px;
    color: #cbd5e1;
    font-family: inherit;
  }
  #status {
    margin-top: 14px;
    font-size: 13px;
    color: #38bdf8;
    min-height: 18px;
  }
  .modal-bg {
    position: fixed;
    inset: 0;
    background: rgba(2, 6, 23, 0.72);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 99;
  }
  .modal-bg.open { display: flex; }
  .modal {
    width: min(90vw, 360px);
    background: #0f172a;
    border: 1px solid #334155;
    border-radius: 16px;
    padding: 18px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  }
  .modal h2 {
    margin: 0 0 10px;
    font-size: 15px;
  }
  .modal input {
    width: 100%;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid #334155;
    background: #090e1a;
    color: #f8fafc;
    font-size: 14px;
    outline: none;
  }
  .modal input:focus { border-color: #38bdf8; }
  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
  .modal button {
    border: 1px solid #334155;
    background: #1e293b;
    color: #e5e7eb;
    padding: 7px 13px;
    border-radius: 9px;
    cursor: pointer;
    font-size: 13px;
  }
  .modal button.save {
    background: #0284c7;
    border-color: transparent;
    font-weight: 600;
  }
</style>
</head>
<body>
  <div class="zone" id="zone">
    <div class="icon">&lt;/&gt;</div>
    <h1 id="heading">Arrastrá tu HTML acá</h1>
    <p>Lo adapta automáticamente para PC si es de celular<br>y lo corre a full FPS en esta ventana.</p>
    <div id="status"></div>
    <div class="hint">
      <kbd>Ctrl</kbd> + <kbd>R</kbd> otro launcher / acceso directo<br>
      <kbd>Ctrl</kbd> + <kbd>X</kbd> ponerle nombre a este acceso / carpeta
    </div>
    <input type="file" id="picker" accept=".html,.htm,text/html" hidden />
  </div>

  <div class="modal-bg" id="renameBg">
    <form class="modal" id="renameForm">
      <h2>Poner nombre a este acceso / ventana</h2>
      <input type="text" id="renameInput" placeholder="Ej: Mi Juego PC" autocomplete="off" />
      <div class="modal-actions">
        <button type="button" id="renameCancel">Cancelar</button>
        <button type="submit" class="save">Guardar nombre</button>
      </div>
    </form>
  </div>

<script>
const zone = document.getElementById("zone");
const picker = document.getElementById("picker");
const statusEl = document.getElementById("status");
const renameBg = document.getElementById("renameBg");
const renameInput = document.getElementById("renameInput");
const renameForm = document.getElementById("renameForm");
const renameCancel = document.getElementById("renameCancel");
const heading = document.getElementById("heading");

function openRename() {
  renameInput.value = document.title === "HTML Launcher PC" ? "" : document.title;
  renameBg.classList.add("open");
  setTimeout(() => renameInput.focus(), 20);
}
function closeRename() {
  renameBg.classList.remove("open");
}

renameCancel.onclick = closeRename;
renameBg.onclick = (e) => { if (e.target === renameBg) closeRename(); };
renameForm.onsubmit = async (e) => {
  e.preventDefault();
  const name = renameInput.value.trim();
  if (!name) return;
  closeRename();
  statusEl.textContent = "Guardando nombre...";
  try {
    const res = await fetch("/api/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    if (data.ok) {
      document.title = data.name;
      heading.textContent = data.name;
      statusEl.textContent = data.message || `Nombre actualizado: ${data.name}`;
    } else {
      statusEl.textContent = data.error || "No se pudo renombrar.";
    }
  } catch (_) {
    statusEl.textContent = "Error al renombrar.";
  }
};

async function uploadAndRun(file) {
  if (!file) return;
  statusEl.textContent = "Analizando y mejorando para PC...";
  const html = await file.text();
  const res = await fetch("/api/load", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: file.name, html })
  });
  const data = await res.json();
  if (data.ok) {
    window.location.href = "/run";
  } else {
    statusEl.textContent = data.error || "No se pudo abrir el archivo.";
  }
}

zone.onclick = () => picker.click();
picker.onchange = (e) => uploadAndRun(e.target.files[0]);

["dragenter", "dragover"].forEach((ev) => {
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    zone.classList.add("drag");
  });
});
["dragleave", "drop"].forEach((ev) => {
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    zone.classList.remove("drag");
  });
});
window.addEventListener("drop", (e) => {
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) uploadAndRun(f);
});

window.addEventListener("keydown", async (e) => {
  if (renameBg.classList.contains("open")) {
    if (e.key === "Escape") closeRename();
    return;
  }
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === "r") {
    e.preventDefault();
    statusEl.textContent = "Creando acceso directo y abriendo otro launcher...";
    try {
      const res = await fetch("/api/new-instance", { method: "POST" });
      const data = await res.json();
      statusEl.textContent = data.message || "Listo, otro launcher abierto.";
    } catch (_) {
      statusEl.textContent = "No se pudo abrir otra ventana.";
    }
  } else if ((e.ctrlKey || e.metaKey) && k === "x") {
    e.preventDefault();
    openRename();
  }
});
</script>
</body>
</html>
"""
