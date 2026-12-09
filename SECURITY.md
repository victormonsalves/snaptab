# Política de Seguridad

## Alcance

**SnapTab** es una aplicación de escritorio local para Windows construida con Go, Wails v2 y React. Opera sobre APIs nativas de Windows (`user32`, `gdi32`, `dwmapi`) y WebView2 para captura de pantalla, grabación multimedia y almacenamiento local en disco.

## Reporte de vulnerabilidades

Si detectas una vulnerabilidad de seguridad (por ejemplo, escritura fuera de la carpeta configurada, ejecución inesperada en el puente Wails o exposición indebida de archivos), **no abras un issue público**.

Repórtala de forma privada mediante **GitHub Security Advisories** en la pestaña **Security → Advisories** de este repositorio, incluyendo:

1. Descripción del vector o comportamiento detectado.
2. Pasos mínimos para reproducirlo.
3. Impacto estimado y versión o commit afectado.

## Controles automatizados en el repositorio

- **CodeQL (SAST):** Análisis estático semanal y en cada push/PR sobre `main` para Go y JavaScript/TypeScript.
- **Dependabot:** Revisión automática de dependencias de Go (`go.mod`), npm (`frontend/package.json`) y acciones de GitHub.
