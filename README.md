# SnapTab — Grabador de Pantalla y Capturas para Windows

**SnapTab** es una aplicación de escritorio nativa y liviana para Windows construida con **Go + Wails v2 + React + TypeScript + Tailwind CSS**, diseñada para capturar ventanas, pantalla completa o regiones específicas, y grabar video con audio del sistema o micrófono sin depender de Electron ni FFmpeg externo.

---

## Características principales

| Modo | Formatos soportados | Capacidades incluidas |
|---|---|---|
| **Screenshots** | `PNG`, `JPG`, `WebP`, `BMP` | Captura por ventana abierta, pantalla completa o región libre; calidad configurable para JPG; vista previa instantánea y copiado automático al portapapeles de Windows |
| **Grabación de video** | `MP4`, `WebM` | `30` o `60 FPS`, audio del sistema y/o micrófono, pausa y reanudación, barra flotante compacta (`SetCompactMode`) y **grabación por región** con selector visual interactivo |
| **Atajos globales** | Windows (`RegisterHotKey`) | `Ctrl + Alt + S` para captura rápida y `Ctrl + Alt + R` para iniciar o detener grabación |
| **Historial local** | `Pictures\SnapTab` (configurable) | Listado de capturas y grabaciones, renombrado inline, eliminación, copiado de imagen al portapapeles y apertura directa en el Explorador de Windows |

---

## Arquitectura del proyecto

SnapTab combina un backend nativo en **Go** (que interactúa directamente con las DLLs de Windows y el sistema de archivos) con una interfaz moderna en **React** ejecutada sobre **WebView2** mediante **Wails v2**.

```mermaid
flowchart TB
    subgraph UI["Frontend (React 19 + TypeScript + Tailwind v4)"]
        AppUI["App.tsx (Modos: Captura, Grabar, Historial)"]
        RegSel["RegionSelector.tsx (Recorte interactivo)"]
        Rec["recorder.ts (MediaRecorder + canvas.captureStream)"]
    end

    subgraph Bridge["Puente Wails v2"]
        Bindings["wailsjs/go/main/App"]
        Events["Eventos: hotkey:screenshot / hotkey:record"]
    end

    subgraph Backend["Backend Go (main.go + app.go)"]
        AppGo["App Struct (Métodos expuestos)"]
        WinCap["internal/capture/windows.go (user32, gdi32, dwmapi)"]
        Enc["internal/capture/encode.go (PNG, JPG, WebP, BMP)"]
        Hotkeys["internal/capture/hotkeys.go (Ctrl+Alt+S / R)"]
        Store["internal/storage/storage.go (Config, Sesiones de video, Historial)"]
    end

    AppUI --> Bindings
    RegSel --> Rec
    Rec -->|Chunks Base64| Bindings
    Bindings --> AppGo
    Hotkeys -->|Emite| Events
    Events --> AppUI
    AppGo --> WinCap
    AppGo --> Enc
    AppGo --> Store
```

### Flujo de captura y grabación

1. **Captura de imagen (`CaptureScreenshot`):**
   - El usuario elige ventana (`window`), pantalla completa (`fullscreen`) o región (`region`).
   - `internal/capture/windows.go` captura el área mediante APIs nativas de Windows (`PrintWindow` / `BitBlt`).
   - `internal/capture/encode.go` codifica la imagen al formato elegido (`png`, `jpg`, `webp`, `bmp`).
   - `internal/storage/storage.go` guarda el archivo en disco y opcionalmente lo copia al portapapeles (`CF_DIB`).
2. **Grabación de video (`StartVideoSession` → `AppendVideoChunk` → `FinishVideoSession`):**
   - El frontend (`frontend/src/lib/recorder.ts`) solicita el stream mediante `getDisplayMedia` (y opcionalmente micrófono), aplicando recorte en vivo con `<canvas>` cuando se elige **Por región** (`RegionSelector.tsx`).
   - `MediaRecorder` genera fragmentos de video que se envían por streaming en Base64 al backend Go para escribirlos de forma incremental en disco, evitando mantener toda la grabación en memoria.

---

## Estructura del repositorio

```text
snaptab/
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.md
│   │   └── feature_request.md
│   ├── workflows/
│   │   ├── ci.yml              # Build frontend, go vet, go test y compilación Windows
│   │   └── codeql.yml          # Análisis SAST (Go y JavaScript/TypeScript)
│   ├── PULL_REQUEST_TEMPLATE.md
│   └── dependabot.yml          # Actualizaciones semanales de Go, npm y Actions
├── build/                      # Iconos, manifiesto Windows e instalador NSIS
├── frontend/                   # Interfaz React 19 + Vite 7 + Tailwind CSS v4
│   ├── src/
│   │   ├── components/
│   │   │   └── RegionSelector.tsx
│   │   ├── lib/
│   │   │   └── recorder.ts
│   │   └── App.tsx
│   └── package.json
├── internal/
│   ├── capture/
│   │   ├── encode.go           # Codificación PNG, JPG, WebP y BMP
│   │   ├── encode_test.go
│   │   ├── hotkeys.go          # Atajos globales Ctrl+Alt+S y Ctrl+Alt+R
│   │   ├── windows.go          # Enumeración de ventanas, DPI, captura y portapapeles
│   │   └── windows_test.go
│   └── storage/
│       └── storage.go          # Configuración JSON, historial y sesiones de video
├── app.go                      # Métodos Go enlazados a Wails
├── main.go                     # Punto de entrada y configuración de ventana Wails
├── go.mod
├── wails.json
├── README.md
└── SECURITY.md
```

---

## Requisitos y desarrollo local

### Requisitos previos (Windows)

- **Go** `1.26` o superior
- **Node.js** `22` o superior
- **Wails CLI** `v2` (`go install github.com/wailsapp/wails/v2/cmd/wails@latest`)
- **WebView2 Runtime** (incluido por defecto en Windows 10/11)

### Comandos principales

```powershell
# Instalar dependencias del frontend
cd frontend
npm ci
cd ..

# Modo desarrollo con recarga en caliente
wails dev

# Compilar frontend y verificar tipos
cd frontend
npm run build
cd ..

# Ejecutar pruebas y verificación en Go
go vet ./...
go test -v ./...

# Compilar ejecutable de producción (build/bin/snaptab.exe)
wails build
```

---

## CI/CD y DevSecOps

El repositorio incluye automatización y controles de seguridad listos para operar en GitHub:

- **CI (`ci.yml`):** En cada `push` o `pull_request` a `main`, ejecuta en `windows-latest` la compilación TypeScript/Vite, `go vet ./...`, `go test -v ./...` y la compilación del binario de Windows, publicando el artefacto `snaptab-windows-amd64` en `main`.
- **CodeQL (`codeql.yml`):** Análisis estático de seguridad (SAST) para **Go** y **JavaScript/TypeScript** en cada cambio y de forma semanal.
- **Dependabot (`dependabot.yml`):** Monitoreo automático de dependencias para `gomod`, `npm` (`/frontend`) y `github-actions`.
- **Política de seguridad:** Documentada en [SECURITY.md](SECURITY.md).
