package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/draw"
	_ "image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	_ "golang.org/x/image/bmp"

	"snaptab/internal/capture"
	"snaptab/internal/storage"
)

// ScreenshotRequest describes how to take a screenshot.
type ScreenshotRequest struct {
	Mode            string `json:"mode"` // "window", "fullscreen", "region"
	WindowID        uint64 `json:"windowId"`
	X               int    `json:"x"`
	Y               int    `json:"y"`
	Width           int    `json:"width"`
	Height          int    `json:"height"`
	Format          string `json:"format"` // "png", "jpg", "webp", "bmp"
	Quality         int    `json:"quality"`
	CopyToClipboard bool   `json:"copyToClipboard"`
	HideApp         bool   `json:"hideApp"`
}

// ScreenshotResult contains the saved file info and a base64 preview.
type ScreenshotResult struct {
	Item       storage.MediaItem `json:"item"`
	PreviewURL string            `json:"previewUrl"`
	Width      int               `json:"width"`
	Height     int               `json:"height"`
	Copied     bool              `json:"copied"`
}

// VideoSessionInfo is returned when starting a new recording file.
type VideoSessionInfo struct {
	SessionID string `json:"sessionId"`
	Path      string `json:"path"`
}

// App struct exposes Go backend methods to the React frontend.
type App struct {
	ctx     context.Context
	store   *storage.Manager
	hotkeys *capture.HotkeyManager
}

// NewApp creates a new App application struct.
func NewApp() *App {
	store, err := storage.NewManager()
	if err != nil {
		panic(err)
	}
	return &App{
		store: store,
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	capture.EnableDPIAwareness()
	a.hotkeys = capture.StartHotkeys(
		func() {
			if a.ctx != nil {
				runtime.EventsEmit(a.ctx, "hotkey:screenshot")
			}
		},
		func() {
			if a.ctx != nil {
				runtime.EventsEmit(a.ctx, "hotkey:record")
			}
		},
	)
}

func (a *App) shutdown(ctx context.Context) {
	if a.hotkeys != nil {
		a.hotkeys.Stop()
	}
}

// GetConfig returns the current application config.
func (a *App) GetConfig() storage.Config {
	return a.store.GetConfig()
}

// UpdateConfig saves user preferences.
func (a *App) UpdateConfig(cfg storage.Config) (storage.Config, error) {
	return a.store.UpdateConfig(cfg)
}

// SelectOutputDir opens a native folder picker and updates OutputDir.
func (a *App) SelectOutputDir() (string, error) {
	current := a.store.GetConfig().OutputDir
	chosen, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title:            "Elegir carpeta de destino para SnapTab",
		DefaultDirectory: current,
	})
	if err != nil {
		return current, err
	}
	if chosen == "" {
		return current, nil
	}
	cfg := a.store.GetConfig()
	cfg.OutputDir = chosen
	updated, err := a.store.UpdateConfig(cfg)
	if err != nil {
		return current, err
	}
	return updated.OutputDir, nil
}

// ListWindows returns all open visible Windows desktop windows.
func (a *App) ListWindows() ([]capture.WindowInfo, error) {
	return capture.ListWindows()
}

// GetScreenInfo returns primary and virtual desktop dimensions.
func (a *App) GetScreenInfo() capture.ScreenInfo {
	return capture.GetScreenInfo()
}

// CaptureScreenshot captures a window, full screen, or region and encodes it.
func (a *App) CaptureScreenshot(req ScreenshotRequest) (ScreenshotResult, error) {
	if req.HideApp && (req.Mode == "fullscreen" || req.Mode == "region") {
		runtime.WindowMinimise(a.ctx)
		time.Sleep(250 * time.Millisecond)
		defer runtime.WindowUnminimise(a.ctx)
	}

	var img *image.RGBA
	var err error
	prefix := "captura"

	switch req.Mode {
	case "window":
		img, err = capture.CaptureWindow(req.WindowID)
		prefix = "ventana"
	case "region":
		img, err = capture.CaptureRegion(req.X, req.Y, req.Width, req.Height)
		prefix = "region"
	default:
		img, err = capture.CaptureRegion(0, 0, 0, 0)
		prefix = "pantalla"
	}
	if err != nil {
		return ScreenshotResult{}, err
	}

	encoded, ext, err := capture.EncodeImage(img, req.Format, req.Quality)
	if err != nil {
		return ScreenshotResult{}, err
	}

	item, err := a.store.SaveScreenshot(encoded, ext, prefix)
	if err != nil {
		return ScreenshotResult{}, err
	}

	copied := false
	if req.CopyToClipboard {
		if copyErr := capture.CopyImageToClipboard(img); copyErr == nil {
			copied = true
		}
	}

	// Build preview data URL (always PNG or native mime for instant display)
	mimeType := mimeForExt(ext)
	previewURL := fmt.Sprintf("data:%s;base64,%s", mimeType, base64.StdEncoding.EncodeToString(encoded))

	return ScreenshotResult{
		Item:       item,
		PreviewURL: previewURL,
		Width:      img.Bounds().Dx(),
		Height:     img.Bounds().Dy(),
		Copied:     copied,
	}, nil
}

// CopyFileToClipboard loads an existing image file and copies it to the Windows clipboard.
func (a *App) CopyFileToClipboard(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()

	src, _, err := image.Decode(f)
	if err != nil {
		return fmt.Errorf("no se pudo decodificar la imagen para el portapapeles: %w", err)
	}
	b := src.Bounds()
	rgba := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(rgba, rgba.Bounds(), src, b.Min, draw.Src)
	return capture.CopyImageToClipboard(rgba)
}

// GetImagePreview returns a base64 data URL for an image file on disk.
func (a *App) GetImagePreview(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(path), "."))
	return fmt.Sprintf("data:%s;base64,%s", mimeForExt(ext), base64.StdEncoding.EncodeToString(data)), nil
}

// StartVideoSession opens a new video file for streaming chunks from WebView2 MediaRecorder.
func (a *App) StartVideoSession(format string) (VideoSessionInfo, error) {
	id, path, err := a.store.StartVideoSession(format)
	if err != nil {
		return VideoSessionInfo{}, err
	}
	return VideoSessionInfo{
		SessionID: id,
		Path:      path,
	}, nil
}

// AppendVideoChunk appends a base64-encoded chunk to an open video session.
func (a *App) AppendVideoChunk(sessionID string, base64Chunk string) error {
	return a.store.AppendVideoChunk(sessionID, base64Chunk)
}

// FinishVideoSession finalizes and closes the video file.
func (a *App) FinishVideoSession(sessionID string) (storage.MediaItem, error) {
	return a.store.FinishVideoSession(sessionID)
}

// CancelVideoSession aborts and removes a partial video recording.
func (a *App) CancelVideoSession(sessionID string) error {
	return a.store.CancelVideoSession(sessionID)
}

// ListHistory returns the saved screenshots and recordings.
func (a *App) ListHistory() ([]storage.MediaItem, error) {
	return a.store.ListHistory()
}

// RenameMedia renames a saved media file.
func (a *App) RenameMedia(path string, newName string) (storage.MediaItem, error) {
	return a.store.RenameMedia(path, newName)
}

// DeleteMedia deletes a saved media file.
func (a *App) DeleteMedia(path string) error {
	return a.store.DeleteMedia(path)
}

// OpenOutputFolder opens the output directory in Windows Explorer.
func (a *App) OpenOutputFolder() error {
	return a.store.OpenOutputFolder()
}

// RevealInExplorer highlights a file in Windows Explorer.
func (a *App) RevealInExplorer(path string) error {
	return a.store.RevealInExplorer(path)
}

// OpenMediaFile opens a media file in the default Windows viewer.
func (a *App) OpenMediaFile(path string) error {
	return a.store.OpenFile(path)
}

// SetCompactMode toggles a compact floating recording bar (always on top).
func (a *App) SetCompactMode(compact bool) {
	if compact {
		runtime.WindowSetAlwaysOnTop(a.ctx, true)
		runtime.WindowSetSize(a.ctx, 420, 84)
	} else {
		runtime.WindowSetAlwaysOnTop(a.ctx, false)
		runtime.WindowSetSize(a.ctx, 1080, 740)
	}
}

func mimeForExt(ext string) string {
	switch strings.ToLower(ext) {
	case "jpg", "jpeg":
		return "image/jpeg"
	case "webp":
		return "image/webp"
	case "bmp":
		return "image/bmp"
	default:
		return "image/png"
	}
}
