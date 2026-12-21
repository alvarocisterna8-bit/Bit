"""HTML Launcher PC - Launcher ultra directo a full FPS.

- Arrastrás un .html y lo mejora automáticamente para PC y lo corre directo.
- Ctrl + R crea un nuevo acceso directo (.lnk) en el Escritorio y abre otro
  launcher independiente para correr otro HTML al mismo tiempo.
- Ctrl + X te deja ponerle nombre al acceso directo / ventana actual
  (tanto en la primera vez que lo descargás como en cada nueva creada).
- Ctrl + S guarda el HTML ya mejorado (*_pc.html).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional

from analyzer import analyze_html, enhance_html_for_pc, inject_launcher_bridge
from ui import DROP_UI_HTML

STATE: Dict[str, Optional[str]] = {
    "filename": "archivo.html",
    "custom_name": None,
    "shortcut_path": None,
    "enhanced_clean": None,
    "enhanced_live": None,
}
STATE_LOCK = threading.Lock()


def _sanitize_name(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name).strip().strip(".")
    return cleaned[:80] if cleaned else "HTML Launcher"


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _desktop_dir() -> Path:
    desktop = Path(os.environ.get("USERPROFILE", str(Path.home()))) / "Desktop"
    return desktop if desktop.is_dir() else Path.home()


def _save_windows_shortcut(lnk_path: Path, title: str) -> bool:
    """Crea o actualiza un acceso directo .lnk en Windows con nombre y título."""
    if os.name != "nt":
        return False

    if getattr(sys, "frozen", False):
        target = sys.executable
        args = f'--new --title "{title}" --shortcut "{lnk_path}"'
        workdir = str(Path(sys.executable).parent)
    else:
        target = sys.executable
        script = str(Path(__file__).resolve())
        args = f'"{script}" --new --title "{title}" --shortcut "{lnk_path}"'
        workdir = str(Path(__file__).resolve().parent)

    def _ps_esc(s: str) -> str:
        return s.replace("'", "''")

    ps_script = (
        "$ws = New-Object -ComObject WScript.Shell; "
        f"$sc = $ws.CreateShortcut('{_ps_esc(str(lnk_path))}'); "
        f"$sc.TargetPath = '{_ps_esc(target)}'; "
        f"$sc.Arguments = '{_ps_esc(args)}'; "
        f"$sc.WorkingDirectory = '{_ps_esc(workdir)}'; "
        f"$sc.Description = '{_ps_esc(title)}'; "
        "$sc.Save()"
    )
    try:
        subprocess.run(
            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return True
    except Exception:
        return False


def _create_desktop_shortcut(name: Optional[str] = None) -> Optional[Path]:
    """Crea un acceso directo nuevo en el Escritorio de Windows."""
    if os.name != "nt":
        return None
    desktop = _desktop_dir()
    if name:
        safe = _sanitize_name(name)
        lnk_path = desktop / f"{safe}.lnk"
    else:
        idx = 2
        while (desktop / f"HTML Launcher ({idx}).lnk").exists():
            idx += 1
        lnk_path = desktop / f"HTML Launcher ({idx}).lnk"
        safe = lnk_path.stem

    return lnk_path if _save_windows_shortcut(lnk_path, safe) else None


def _rename_current_shortcut(new_name: str) -> dict:
    """Renombra la ventana/acceso directo actual (y crea uno si es el primero)."""
    safe = _sanitize_name(new_name)
    with STATE_LOCK:
        old_lnk_str = STATE["shortcut_path"]
        STATE["custom_name"] = safe

    if os.name != "nt":
        return {"ok": True, "name": safe, "message": f"Nombre guardado: {safe}"}

    desktop = _desktop_dir()
    target_lnk = desktop / f"{safe}.lnk"
    old_lnk = Path(old_lnk_str) if old_lnk_str else None

    if old_lnk and old_lnk.exists() and old_lnk.resolve() != target_lnk.resolve():
        try:
            old_lnk.unlink()
        except OSError:
            pass

    if _save_windows_shortcut(target_lnk, safe):
        with STATE_LOCK:
            STATE["shortcut_path"] = str(target_lnk)
        return {
            "ok": True,
            "name": safe,
            "shortcut": target_lnk.name,
            "message": f"Acceso directo renombrado: {target_lnk.name}",
        }

    return {"ok": True, "name": safe, "message": f"Nombre de ventana: {safe}"}


def _process_html(filename: str, raw_html: str) -> dict:
    report = analyze_html(raw_html, filename=filename)
    rec = report.get("recommendations", {})
    enhanced_clean = enhance_html_for_pc(
        raw_html,
        mode=rec.get("mode", "auto_pc"),
        scale_percent=int(rec.get("scale_percent", 120)),
        max_width_px=int(rec.get("max_width_px", 1180)),
        font_boost_percent=int(rec.get("font_boost_percent", 10)),
        padding_boost=bool(rec.get("padding_boost", True)),
        center_card=True,
    )
    with STATE_LOCK:
        custom_title = STATE["custom_name"] or ""
    enhanced_live = inject_launcher_bridge(enhanced_clean, report, custom_title=custom_title)

    with STATE_LOCK:
        STATE["filename"] = filename
        STATE["enhanced_clean"] = enhanced_clean
        STATE["enhanced_live"] = enhanced_live

    return report


def _spawn_new_instance() -> dict:
    """Crea el acceso directo y abre una nueva instancia independiente."""
    lnk = _create_desktop_shortcut()

    extra_args = ["--new"]
    if lnk:
        extra_args.extend(["--title", lnk.stem, "--shortcut", str(lnk)])

    if getattr(sys, "frozen", False):
        cmd = [sys.executable, *extra_args]
    else:
        cmd = [sys.executable, str(Path(__file__).resolve()), *extra_args]

    try:
        kwargs = {
            "stdout": subprocess.DEVNULL,
            "stderr": subprocess.DEVNULL,
            "close_fds": os.name != "nt",
        }
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
        subprocess.Popen(cmd, **kwargs)
    except OSError as exc:
        return {"ok": False, "message": f"No se pudo abrir otra ventana: {exc}"}

    if lnk:
        return {
            "ok": True,
            "shortcut": lnk.name,
            "message": f"Creado: {lnk.name} · Ctrl+X para ponerle nombre",
        }
    return {"ok": True, "message": "Nuevo launcher abierto · Ctrl+X para ponerle nombre"}


def _open_app_window(url: str) -> None:
    """Abre ventana estilo navegador sin marcos con aceleración GPU para buenos FPS."""
    gpu_flags = [
        f"--app={url}",
        "--window-size=1280,760",
        "--ignore-gpu-blocklist",
        "--enable-gpu-rasterization",
        "--enable-webgl",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
    ]
    candidates = []
    if os.name == "nt":
        bases = [
            os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            os.environ.get("ProgramFiles", r"C:\Program Files"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        for base in bases:
            if not base:
                continue
            candidates.extend([
                os.path.join(base, r"Microsoft\Edge\Application\msedge.exe"),
                os.path.join(base, r"Google\Chrome\Application\chrome.exe"),
            ])
        for name in ("msedge", "chrome"):
            found = shutil.which(name)
            if found:
                candidates.append(found)
    else:
        for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
            found = shutil.which(name)
            if found:
                candidates.append(found)

    for exe in candidates:
        if exe and os.path.exists(exe):
            try:
                subprocess.Popen(
                    [exe, *gpu_flags],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError:
                continue

    webbrowser.open(url)


class LauncherHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def _send_json(self, payload: dict, status: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _send_html(self, html: str, status: int = 200) -> None:
        raw = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(body.decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path in ("/", "/index.html"):
            with STATE_LOCK:
                title = STATE["custom_name"] or "HTML Launcher PC"
            self._send_html(DROP_UI_HTML.replace("__TITLE__", title))
            return

        if self.path == "/run":
            with STATE_LOCK:
                live = STATE["enhanced_live"]
                title = STATE["custom_name"] or "HTML Launcher PC"
            if live:
                self._send_html(live)
            else:
                self._send_html(DROP_UI_HTML.replace("__TITLE__", title))
            return

        if self.path == "/api/download":
            with STATE_LOCK:
                clean = STATE["enhanced_clean"] or ""
                fname = STATE["filename"] or "archivo.html"
                cname = STATE["custom_name"]
            base = cname if cname else re.sub(r"\.(html|htm)$", "", fname, flags=re.IGNORECASE)
            out_name = f"{_sanitize_name(base)}_pc.html"
            raw = clean.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{out_name}"')
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        self.send_response(404)
        self.end_headers()

    def do_POST(self) -> None:  # noqa: N802
        if self.path == "/api/new-instance":
            result = _spawn_new_instance()
            self._send_json(result, status=200 if result.get("ok") else 500)
            return

        try:
            data = self._read_json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            self._send_json({"ok": False, "error": f"JSON inválido: {exc}"}, status=400)
            return

        if self.path == "/api/rename":
            name = str(data.get("name", "")).strip()
            if not name:
                self._send_json({"ok": False, "error": "Escribí un nombre válido."}, status=400)
                return
            result = _rename_current_shortcut(name)
            self._send_json(result)
            return

        if self.path == "/api/load":
            html = str(data.get("html", ""))
            filename = str(data.get("filename", "archivo.html"))
            if not html.strip():
                self._send_json({"ok": False, "error": "El archivo HTML está vacío."}, status=400)
                return
            report = _process_html(filename, html)
            self._send_json({"ok": True, "report": report})
            return

        self.send_response(404)
        self.end_headers()


def main() -> None:
    start_path = "/"
    raw_args = sys.argv[1:]
    html_arg: Optional[str] = None

    i = 0
    while i < len(raw_args):
        a = raw_args[i]
        if a == "--new":
            i += 1
        elif a == "--title" and i + 1 < len(raw_args):
            STATE["custom_name"] = _sanitize_name(raw_args[i + 1])
            i += 2
        elif a == "--shortcut" and i + 1 < len(raw_args):
            STATE["shortcut_path"] = raw_args[i + 1]
            i += 2
        else:
            if not html_arg:
                html_arg = a
            i += 1

    if html_arg:
        candidate = Path(html_arg).expanduser()
        if candidate.is_file() and candidate.suffix.lower() in (".html", ".htm"):
            raw = candidate.read_text(encoding="utf-8", errors="replace")
            _process_html(candidate.name, raw)
            start_path = "/run"

    port = _find_free_port()
    url = f"http://127.0.0.1:{port}{start_path}"
    server = ThreadingHTTPServer(("127.0.0.1", port), LauncherHandler)

    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()

    time.sleep(0.2)
    _open_app_window(url)

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
