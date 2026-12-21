"""Analizador y optimizador de archivos HTML (Celular -> PC).

Solo usa librería estándar de Python para que compile sin problemas
en PyInstaller (.exe) y funcione en Windows, Linux y Termux.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser
from typing import Any, Dict, List


class _MetricsParser(HTMLParser):
    """Extrae estructura básica y señales de diseño móvil de un HTML."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title: str = ""
        self._in_title: bool = False
        self._in_style: bool = False
        self._in_script: bool = False
        self.styles: List[str] = []
        self.scripts: List[str] = []
        self.viewport_content: str = ""
        self.has_viewport: bool = False
        self.counts: Dict[str, int] = {
            "buttons": 0,
            "links": 0,
            "inputs": 0,
            "images": 0,
            "videos": 0,
            "canvas": 0,
            "forms": 0,
            "tables": 0,
            "headings": 0,
            "inline_styles": 0,
        }
        self.inline_style_texts: List[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if t == "title":
            self._in_title = True
        elif t == "style":
            self._in_style = True
        elif t == "script":
            self._in_script = True
        elif t == "meta" and attr_map.get("name", "").lower() == "viewport":
            self.has_viewport = True
            self.viewport_content = attr_map.get("content", "")

        if t == "button":
            self.counts["buttons"] += 1
        elif t == "a":
            self.counts["links"] += 1
        elif t in ("input", "select", "textarea"):
            self.counts["inputs"] += 1
        elif t == "img":
            self.counts["images"] += 1
        elif t in ("video", "iframe"):
            self.counts["videos"] += 1
        elif t == "canvas":
            self.counts["canvas"] += 1
        elif t == "form":
            self.counts["forms"] += 1
        elif t == "table":
            self.counts["tables"] += 1
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.counts["headings"] += 1

        if "style" in attr_map and attr_map["style"].strip():
            self.counts["inline_styles"] += 1
            self.inline_style_texts.append(attr_map["style"])

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "title":
            self._in_title = False
        elif t == "style":
            self._in_style = False
        elif t == "script":
            self._in_script = False

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        elif self._in_style:
            self.styles.append(data)
        elif self._in_script:
            self.scripts.append(data)


def _extract_px_values(pattern: str, text: str) -> List[int]:
    vals: List[int] = []
    for m in re.finditer(pattern, text, flags=re.IGNORECASE):
        try:
            v = int(float(m.group(1)))
            if 50 <= v <= 3000:
                vals.append(v)
        except ValueError:
            continue
    return vals


def analyze_html(html_text: str, filename: str = "archivo.html") -> Dict[str, Any]:
    """Analiza un archivo HTML y detecta si está pensado para celular o PC."""
    parser = _MetricsParser()
    parser.feed(html_text)

    all_css = "\n".join(parser.styles) + "\n" + "\n".join(parser.inline_style_texts)
    all_js = "\n".join(parser.scripts)

    max_widths = _extract_px_values(r"max-width\s*:\s*(\d+(?:\.\d+)?)\s*px", all_css)
    fixed_widths = _extract_px_values(r"(?<!max-)(?<!min-)width\s*:\s*(\d+(?:\.\d+)?)\s*px", all_css)
    media_queries = re.findall(r"@media\s*\([^)]+\)", all_css, flags=re.IGNORECASE)
    font_sizes_px = _extract_px_values(r"font-size\s*:\s*(\d+(?:\.\d+)?)\s*px", all_css)

    # Normalizar tamaños de fuente pequeños (regex de arriba ignora < 50px)
    small_fonts: List[float] = []
    for m in re.finditer(r"font-size\s*:\s*(\d+(?:\.\d+)?)\s*px", all_css, flags=re.IGNORECASE):
        try:
            fv = float(m.group(1))
            if 6 <= fv <= 64:
                small_fonts.append(fv)
        except ValueError:
            continue

    narrow_max_widths = [w for w in max_widths if 280 <= w <= 560]
    narrow_fixed_widths = [w for w in fixed_widths if 280 <= w <= 520]
    desktop_max_widths = [w for w in max_widths if w >= 900]

    has_touch_css = bool(
        re.search(r"(-webkit-tap-highlight-color|touch-action|safe-area-inset|100dvh|100svh)", all_css, re.I)
    )
    has_mobile_js = bool(
        re.search(r"(ontouchstart|touchstart|touchend|navigator\.userAgent|Mobi|Android|iPhone)", all_js, re.I)
    )
    has_flex_column = len(re.findall(r"flex-direction\s*:\s*column", all_css, re.I))
    has_desktop_media = any(
        bool(re.search(r"min-width\s*:\s*(76[89]|8\d\d|9\d\d|10\d\d|11\d\d|12\d\d)px", mq, re.I))
        for mq in media_queries
    )
    has_user_scalable_no = bool(re.search(r"user-scalable\s*=\s*(no|0)", parser.viewport_content, re.I))
    has_max_scale_1 = bool(re.search(r"maximum-scale\s*=\s*1(\.0)?\b", parser.viewport_content, re.I))

    score = 0
    reasons: List[str] = []

    if parser.has_viewport:
        score += 18
        reasons.append("Incluye etiqueta <meta name='viewport'> pensada para pantallas chicas.")
    if narrow_max_widths:
        score += 28
        w_min = min(narrow_max_widths)
        reasons.append(f"Se detectaron contenedores angostos (max-width desde {w_min}px).")
    if narrow_fixed_widths:
        score += 18
        reasons.append(f"Se detectaron anchos fijos de celular ({min(narrow_fixed_widths)}px - {max(narrow_fixed_widths)}px).")
    if has_touch_css:
        score += 15
        reasons.append("Usa propiedades CSS táctiles o de pantalla móvil (safe-area / dvh / touch-action).")
    if has_mobile_js:
        score += 12
        reasons.append("El JavaScript detecta eventos táctiles o dispositivos móviles.")
    if has_flex_column >= 2 and not has_desktop_media:
        score += 10
        reasons.append("Usa varias columnas verticales (flex-direction: column) sin breakpoints de PC.")
    if has_user_scalable_no or has_max_scale_1:
        score += 8
        reasons.append("Bloquea el zoom (user-scalable=no / maximum-scale=1), típico de web-apps móviles.")

    if desktop_max_widths and has_desktop_media:
        score -= 22
        reasons.append("También incluye breakpoints o anchos pensados para computadora.")
    elif desktop_max_widths:
        score -= 10

    score = max(0, min(100, score))

    if score >= 55:
        verdict = "mobile"
        verdict_label = "Pensado para celular"
        summary = "Este HTML parece diseñado principalmente para pantallas angostas/celulares. Conviene expandirlo y escalarlo para PC."
    elif score >= 30:
        verdict = "hybrid"
        verdict_label = "Híbrido / Responsive"
        summary = "Tiene elementos móviles y adaptables, pero puede mejorar su ancho y comodidad en monitores de escritorio."
    else:
        verdict = "desktop"
        verdict_label = "Pensado para computadora"
        summary = "No se detectan fuertes restricciones móviles. Igual podés ajustar escala, centrado o ancho máximo si querés."

    estimated_base_width = 390
    if narrow_max_widths:
        estimated_base_width = max(320, min(520, max(narrow_max_widths)))
    elif narrow_fixed_widths:
        estimated_base_width = max(320, min(520, max(narrow_fixed_widths)))
    elif desktop_max_widths:
        estimated_base_width = max(desktop_max_widths)

    avg_font = round(sum(small_fonts) / len(small_fonts), 1) if small_fonts else 16.0
    recommended_scale = 100
    if verdict == "mobile":
        recommended_scale = 125 if estimated_base_width <= 430 else 115
    elif verdict == "hybrid":
        recommended_scale = 108

    return {
        "filename": filename,
        "title": parser.title.strip() or filename,
        "size_bytes": len(html_text.encode("utf-8")),
        "mobile_score": score,
        "verdict": verdict,
        "verdict_label": verdict_label,
        "summary": summary,
        "reasons": reasons or ["No se detectaron señales claras de diseño móvil."],
        "metrics": {
            "has_viewport": parser.has_viewport,
            "viewport_content": parser.viewport_content or "(sin definir)",
            "estimated_base_width_px": estimated_base_width,
            "narrow_max_widths": sorted(set(narrow_max_widths))[:8],
            "desktop_max_widths": sorted(set(desktop_max_widths))[:8],
            "media_queries_count": len(media_queries),
            "has_desktop_media": has_desktop_media,
            "avg_font_px": avg_font,
            "min_font_px": round(min(small_fonts), 1) if small_fonts else 16.0,
            "has_touch_css": has_touch_css,
            "has_mobile_js": has_mobile_js,
            "counts": parser.counts,
        },
        "recommendations": {
            "mode": "auto_pc" if verdict != "desktop" else "safe_responsive",
            "scale_percent": recommended_scale,
            "max_width_px": 1180 if verdict != "desktop" else 1360,
            "font_boost_percent": 12 if (avg_font < 15.5 and verdict == "mobile") else 6,
            "padding_boost": verdict == "mobile",
        },
    }


def _strip_previous_patch(html_text: str) -> str:
    html_text = re.sub(
        r"\s*<style\s+id=[\"']html-launcher-pc-fix[\"'][^>]*>.*?</style>\s*",
        "\n",
        html_text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    html_text = re.sub(
        r"\s*<script\s+id=[\"']html-launcher-pc-script[\"'][^>]*>.*?</script>\s*",
        "\n",
        html_text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    return html_text


def enhance_html_for_pc(
    html_text: str,
    mode: str = "auto_pc",
    scale_percent: int = 120,
    max_width_px: int = 1180,
    font_boost_percent: int = 10,
    padding_boost: bool = True,
    center_card: bool = True,
    bg_color: str = "#0f172a",
) -> str:
    """Genera una versión mejorada del HTML optimizada para pantallas de PC.

    Modos:
      - auto_pc: Expande contenedores angostos, mejora escala/fuentes y centra prolijamente.
      - scale_zoom: Escala proporcionalmente todo el sitio móvil para verse grande en PC.
      - safe_responsive: Ajustes suaves sin alterar demasiado el diseño original.
    """
    clean_html = _strip_previous_patch(html_text)
    scale = max(0.8, min(2.2, scale_percent / 100.0))
    max_w = max(720, min(1920, int(max_width_px)))
    font_mult = max(1.0, min(1.5, 1.0 + (font_boost_percent / 100.0)))

    extra_viewport = ""
    if mode in ("auto_pc", "scale_zoom"):
        # Permitir zoom normal en PC si estaba bloqueado
        clean_html = re.sub(r"user-scalable\s*=\s*(no|0)", "user-scalable=yes", clean_html, flags=re.I)
        clean_html = re.sub(r"maximum-scale\s*=\s*1(\.0)?", "maximum-scale=5.0", clean_html, flags=re.I)

    if mode == "scale_zoom":
        css = f"""
/* HTML Launcher PC - Modo Escala Pro */
html {{
  background: {bg_color} !important;
  min-height: 100vh !important;
  overflow-x: hidden !important;
}}
body {{
  zoom: {scale:.2f};
  min-height: calc(100vh / {scale:.2f}) !important;
  margin-left: auto !important;
  margin-right: auto !important;
  box-sizing: border-box !important;
}}
img, video, canvas, svg {{
  max-width: 100%;
  height: auto;
}}
"""
    elif mode == "safe_responsive":
        css = f"""
/* HTML Launcher PC - Modo Responsive Seguro */
html, body {{
  box-sizing: border-box;
  overflow-x: hidden;
}}
main, .container, .app, #app, .wrapper, .content {{
  max-width: min(94vw, {max_w}px) !important;
  margin-left: auto !important;
  margin-right: auto !important;
}}
img, video, canvas {{
  max-width: 100% !important;
  height: auto;
}}
button, a, select, input {{
  cursor: pointer;
}}
"""
    else:
        # auto_pc
        pad_rule = "padding: clamp(16px, 2.2vw, 32px) !important;" if padding_boost else ""
        card_rule = (
            f"""
  background-color: inherit;
  border-radius: 16px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
"""
            if center_card
            else ""
        )
        css = f"""
/* HTML Launcher PC - Modo Auto-PC */
*, *::before, *::after {{
  box-sizing: border-box;
}}
html {{
  font-size: clamp(15px, {15 * font_mult:.2f}px, 20px);
  scroll-behavior: smooth;
  min-height: 100vh;
}}
body {{
  margin: 0 auto !important;
  min-height: 100vh !important;
  width: 100% !important;
  max-width: min(96vw, {max_w}px) !important;
  overflow-x: hidden !important;
  {pad_rule}
  line-height: 1.55;
  zoom: {min(scale, 1.35):.2f};
}}
main, .container, .app, #app, #root, .wrapper, .page, .screen, .card-container, .phone, .mobile-container {{
  width: 100% !important;
  max-width: min(94vw, {max_w}px) !important;
  margin-left: auto !important;
  margin-right: auto !important;
  {card_rule}
}}
img, video, canvas, iframe {{
  max-width: 100% !important;
}}
img, video {{
  height: auto;
}}
button, input, select, textarea {{
  font-size: max(1rem, 15px);
}}
button, a, [role="button"] {{
  cursor: pointer;
}}
/* Evitar barras de scroll finas de celular */
::-webkit-scrollbar {{
  width: 10px;
  height: 10px;
}}
::-webkit-scrollbar-track {{
  background: rgba(15, 23, 42, 0.25);
}}
::-webkit-scrollbar-thumb {{
  background: rgba(148, 163, 184, 0.45);
  border-radius: 999px;
}}
"""

    js = f"""
(function() {{
  // Ajuste dinámico de contenedores que quedaron fijos en ancho de celular (<= 560px)
  var mode = {mode!r};
  var maxW = {max_w};
  function adaptMobileBoxes() {{
    if (mode === 'scale_zoom') return;
    var els = document.querySelectorAll('body > div, body > section, body > main, #app, #root, .app, .container, .wrapper');
    els.forEach(function(el) {{
      if (!el || !el.style) return;
      var cs = window.getComputedStyle(el);
      var rect = el.getBoundingClientRect();
      var mw = parseFloat(cs.maxWidth);
      if (!isNaN(mw) && mw >= 280 && mw <= 560) {{
        el.style.maxWidth = 'min(94vw, ' + maxW + 'px)';
        el.style.width = '100%';
        el.style.marginLeft = 'auto';
        el.style.marginRight = 'auto';
      }} else if (rect.width >= 280 && rect.width <= 460 && cs.position !== 'fixed' && cs.position !== 'absolute') {{
        if (el.children.length > 0 && el.tagName !== 'BUTTON') {{
          el.style.width = '100%';
          el.style.maxWidth = 'min(94vw, ' + maxW + 'px)';
          el.style.marginLeft = 'auto';
          el.style.marginRight = 'auto';
        }}
      }}
    }});
  }}
  if (document.readyState === 'loading') {{
    document.addEventListener('DOMContentLoaded', adaptMobileBoxes);
  }} else {{
    adaptMobileBoxes();
  }}
  window.addEventListener('resize', adaptMobileBoxes);
}})();
"""

    patch_block = (
        f'{extra_viewport}<style id="html-launcher-pc-fix">\n{css}\n</style>\n'
        f'<script id="html-launcher-pc-script">\n{js}\n</script>\n'
    )

    if re.search(r"</head>", clean_html, flags=re.IGNORECASE):
        return re.sub(r"</head>", patch_block + "</head>", clean_html, count=1, flags=re.IGNORECASE)
    if re.search(r"<body\b[^>]*>", clean_html, flags=re.IGNORECASE):
        return re.sub(r"(<body\b[^>]*>)", r"\1\n" + patch_block, clean_html, count=1, flags=re.IGNORECASE)
    return patch_block + clean_html


def inject_launcher_bridge(enhanced_html: str, report: Dict[str, Any], custom_title: str = "") -> str:
    """Inyecta atajos Ctrl+R (nuevo acceso/ventana), Ctrl+X (renombrar acceso/ventana) y Ctrl+S (guardar)."""
    verdict = report.get("verdict_label", "Listo")
    score = report.get("mobile_score", 0)
    filename = report.get("filename", "archivo.html")
    base_name = re.sub(r"\.(html|htm)$", "", filename, flags=re.IGNORECASE) + "_pc.html"
    banner_text = f"{verdict} ({score}%) · Ctrl+R: otro · Ctrl+X: nombre"

    title_init = f"document.title = {custom_title!r};" if custom_title else ""

    bridge = f"""<script id="html-launcher-bridge">
(function() {{
  {title_init}
  var modalOpen = false;

  function showLauncherToast(msg, ms) {{
    var old = document.getElementById('__hl_toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.id = '__hl_toast';
    el.textContent = msg;
    el.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;background:rgba(15,23,42,0.94);color:#e2e8f0;border:1px solid rgba(56,189,248,0.55);padding:8px 13px;border-radius:10px;font:600 12px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 10px 26px rgba(0,0,0,0.45);pointer-events:none;transition:opacity 0.35s ease;';
    (document.body || document.documentElement).appendChild(el);
    setTimeout(function() {{
      el.style.opacity = '0';
      setTimeout(function() {{ if (el.parentNode) el.remove(); }}, 400);
    }}, ms || 3400);
  }}

  function openRenameModal() {{
    if (modalOpen) return;
    modalOpen = true;
    var bg = document.createElement('div');
    bg.id = '__hl_rename_bg';
    bg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(2,6,23,0.72);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
    bg.innerHTML = '<form id="__hl_rename_form" style="width:min(90vw,360px);background:#0f172a;border:1px solid #334155;border-radius:16px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,0.55);color:#e5e7eb;">'
      + '<div style="font-size:15px;font-weight:700;margin-bottom:10px;">Poner nombre a este acceso / ventana</div>'
      + '<input id="__hl_rename_input" type="text" placeholder="Ej: Mi Juego PC" autocomplete="off" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #334155;background:#090e1a;color:#f8fafc;font-size:14px;outline:none;" />'
      + '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">'
      + '<button type="button" id="__hl_rename_cancel" style="border:1px solid #334155;background:#1e293b;color:#e5e7eb;padding:7px 13px;border-radius:9px;cursor:pointer;font-size:13px;">Cancelar</button>'
      + '<button type="submit" style="border:none;background:#0284c7;color:#fff;font-weight:600;padding:7px 13px;border-radius:9px;cursor:pointer;font-size:13px;">Guardar nombre</button>'
      + '</div></form>';
    document.body.appendChild(bg);
    var input = document.getElementById('__hl_rename_input');
    input.value = document.title || '';
    setTimeout(function() {{ input.focus(); input.select(); }}, 20);

    function close() {{
      modalOpen = false;
      if (bg.parentNode) bg.remove();
    }}
    bg.addEventListener('click', function(ev) {{ if (ev.target === bg) close(); }});
    document.getElementById('__hl_rename_cancel').addEventListener('click', close);
    document.getElementById('__hl_rename_form').addEventListener('submit', function(ev) {{
      ev.preventDefault();
      var name = input.value.trim();
      if (!name) return;
      close();
      fetch('/api/rename', {{
        method: 'POST',
        headers: {{ 'Content-Type': 'application/json' }},
        body: JSON.stringify({{ name: name }})
      }})
      .then(function(r) {{ return r.json(); }})
      .then(function(d) {{
        if (d.ok) {{
          document.title = d.name;
          showLauncherToast(d.message || ('Nombre: ' + d.name), 3200);
        }} else {{
          showLauncherToast(d.error || 'No se pudo renombrar.', 2800);
        }}
      }})
      .catch(function() {{ showLauncherToast('Error al renombrar.', 2600); }});
    }});
  }}

  if (document.readyState === 'loading') {{
    document.addEventListener('DOMContentLoaded', function() {{ showLauncherToast({banner_text!r}, 3600); }});
  }} else {{
    showLauncherToast({banner_text!r}, 3600);
  }}

  window.addEventListener('keydown', function(e) {{
    if (modalOpen) {{
      if (e.key === 'Escape') {{
        var bg = document.getElementById('__hl_rename_bg');
        if (bg) bg.remove();
        modalOpen = false;
      }}
      return;
    }}
    var k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'r') {{
      e.preventDefault();
      e.stopPropagation();
      showLauncherToast('Creando acceso directo y abriendo otro launcher...', 2500);
      fetch('/api/new-instance', {{ method: 'POST' }})
        .then(function(r) {{ return r.json(); }})
        .then(function(d) {{ showLauncherToast(d.message || 'Otro launcher abierto.', 3000); }})
        .catch(function() {{ showLauncherToast('No se pudo abrir otra ventana.', 2600); }});
    }} else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'x') {{
      // No bloquear cortar texto dentro de inputs editables
      var tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
      e.preventDefault();
      e.stopPropagation();
      openRenameModal();
    }} else if ((e.ctrlKey || e.metaKey) && k === 's') {{
      e.preventDefault();
      var a = document.createElement('a');
      a.href = '/api/download';
      a.download = {base_name!r};
      a.click();
      showLauncherToast('Guardando...', 2200);
    }}
  }}, true);

  window.addEventListener('dragover', function(e) {{ e.preventDefault(); }});
  window.addEventListener('drop', function(e) {{
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f || !/\.(html|htm)$/i.test(f.name)) return;
    e.preventDefault();
    f.text().then(function(txt) {{
      fetch('/api/load', {{
        method: 'POST',
        headers: {{ 'Content-Type': 'application/json' }},
        body: JSON.stringify({{ filename: f.name, html: txt }})
      }}).then(function() {{ window.location.href = '/run'; }});
    }});
  }});
}})();
</script>
"""
    if re.search(r"</body>", enhanced_html, flags=re.IGNORECASE):
        return re.sub(r"</body>", bridge + "</body>", enhanced_html, count=1, flags=re.IGNORECASE)
    return enhanced_html + bridge
