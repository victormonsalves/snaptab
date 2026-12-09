package storage

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// Config holds persisted user preferences.
type Config struct {
	OutputDir       string `json:"outputDir"`
	DefaultFormat   string `json:"defaultFormat"`
	DefaultVideoFmt string `json:"defaultVideoFormat"`
	DefaultFPS      int    `json:"defaultFps"`
	CopyToClipboard bool   `json:"copyToClipboard"`
}

// MediaItem describes a saved screenshot or video recording.
type MediaItem struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	Kind      string `json:"kind"` // "image" or "video"
	Format    string `json:"format"`
	SizeBytes int64  `json:"sizeBytes"`
	ModTime   string `json:"modTime"`
}

type videoSession struct {
	ID       string
	Path     string
	Format   string
	File     *os.File
	BytesOut int64
}

// Manager manages media files, config, and active video write sessions.
type Manager struct {
	mu         sync.Mutex
	configPath string
	config     Config
	sessions   map[string]*videoSession
}

// NewManager initializes the storage manager with default paths on Windows.
func NewManager() (*Manager, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		home = "."
	}
	defaultOut := filepath.Join(home, "Pictures", "SnapTab")

	appData, err := os.UserConfigDir()
	if err != nil {
		appData = home
	}
	cfgDir := filepath.Join(appData, "SnapTab")
	_ = os.MkdirAll(cfgDir, 0o755)

	m := &Manager{
		configPath: filepath.Join(cfgDir, "config.json"),
		config: Config{
			OutputDir:       defaultOut,
			DefaultFormat:   "png",
			DefaultVideoFmt: "webm",
			DefaultFPS:      30,
			CopyToClipboard: true,
		},
		sessions: make(map[string]*videoSession),
	}

	m.loadConfig()
	_ = os.MkdirAll(m.config.OutputDir, 0o755)
	return m, nil
}

func (m *Manager) loadConfig() {
	data, err := os.ReadFile(m.configPath)
	if err != nil {
		return
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return
	}
	if cfg.OutputDir != "" {
		m.config.OutputDir = cfg.OutputDir
	}
	if cfg.DefaultFormat != "" {
		m.config.DefaultFormat = cfg.DefaultFormat
	}
	if cfg.DefaultVideoFmt != "" {
		m.config.DefaultVideoFmt = cfg.DefaultVideoFmt
	}
	if cfg.DefaultFPS == 30 || cfg.DefaultFPS == 60 {
		m.config.DefaultFPS = cfg.DefaultFPS
	}
	m.config.CopyToClipboard = cfg.CopyToClipboard
}

func (m *Manager) saveConfigLocked() error {
	data, err := json.MarshalIndent(m.config, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(m.configPath, data, 0o644)
}

// GetConfig returns a copy of the current configuration.
func (m *Manager) GetConfig() Config {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.config
}

// UpdateConfig persists updated configuration fields.
func (m *Manager) UpdateConfig(cfg Config) (Config, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if cfg.OutputDir != "" {
		if err := os.MkdirAll(cfg.OutputDir, 0o755); err != nil {
			return m.config, err
		}
		m.config.OutputDir = cfg.OutputDir
	}
	if cfg.DefaultFormat != "" {
		m.config.DefaultFormat = cfg.DefaultFormat
	}
	if cfg.DefaultVideoFmt != "" {
		m.config.DefaultVideoFmt = cfg.DefaultVideoFmt
	}
	if cfg.DefaultFPS == 30 || cfg.DefaultFPS == 60 {
		m.config.DefaultFPS = cfg.DefaultFPS
	}
	m.config.CopyToClipboard = cfg.CopyToClipboard
	return m.config, m.saveConfigLocked()
}

// SaveScreenshot writes encoded image bytes to the output directory.
func (m *Manager) SaveScreenshot(data []byte, ext string, prefix string) (MediaItem, error) {
	m.mu.Lock()
	outDir := m.config.OutputDir
	m.mu.Unlock()

	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return MediaItem{}, err
	}
	if prefix == "" {
		prefix = "captura"
	}
	ts := time.Now().Format("20060102_150405")
	name := fmt.Sprintf("%s_%s.%s", sanitizeFilename(prefix), ts, ext)
	fullPath := uniquePath(filepath.Join(outDir, name))

	if err := os.WriteFile(fullPath, data, 0o644); err != nil {
		return MediaItem{}, err
	}
	return buildMediaItem(fullPath)
}

// StartVideoSession opens a new video file on disk for incremental chunk streaming.
func (m *Manager) StartVideoSession(format string) (string, string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if err := os.MkdirAll(m.config.OutputDir, 0o755); err != nil {
		return "", "", err
	}

	ext := strings.ToLower(strings.TrimSpace(format))
	if ext != "mp4" && ext != "webm" {
		ext = "webm"
	}

	ts := time.Now().Format("20060102_150405")
	name := fmt.Sprintf("grabacion_%s.%s", ts, ext)
	fullPath := uniquePath(filepath.Join(m.config.OutputDir, name))

	f, err := os.Create(fullPath)
	if err != nil {
		return "", "", err
	}

	id := uuid.NewString()
	m.sessions[id] = &videoSession{
		ID:     id,
		Path:   fullPath,
		Format: ext,
		File:   f,
	}
	return id, fullPath, nil
}

// AppendVideoChunk decodes a base64 chunk and appends it to the active video file.
func (m *Manager) AppendVideoChunk(sessionID string, base64Data string) error {
	if base64Data == "" {
		return nil
	}
	raw, err := base64.StdEncoding.DecodeString(base64Data)
	if err != nil {
		return fmt.Errorf("chunk invalido: %w", err)
	}

	m.mu.Lock()
	sess, ok := m.sessions[sessionID]
	m.mu.Unlock()
	if !ok {
		return errors.New("sesion de grabacion no encontrada")
	}

	n, err := sess.File.Write(raw)
	if err != nil {
		return err
	}
	sess.BytesOut += int64(n)
	return nil
}

// FinishVideoSession closes and flushes the video file and returns its MediaItem.
func (m *Manager) FinishVideoSession(sessionID string) (MediaItem, error) {
	m.mu.Lock()
	sess, ok := m.sessions[sessionID]
	if ok {
		delete(m.sessions, sessionID)
	}
	m.mu.Unlock()

	if !ok {
		return MediaItem{}, errors.New("sesion de grabacion no encontrada")
	}
	if err := sess.File.Close(); err != nil {
		return MediaItem{}, err
	}
	if sess.BytesOut == 0 {
		_ = os.Remove(sess.Path)
		return MediaItem{}, errors.New("la grabacion no contiene datos")
	}
	return buildMediaItem(sess.Path)
}

// CancelVideoSession aborts an active video session and deletes the partial file.
func (m *Manager) CancelVideoSession(sessionID string) error {
	m.mu.Lock()
	sess, ok := m.sessions[sessionID]
	if ok {
		delete(m.sessions, sessionID)
	}
	m.mu.Unlock()
	if !ok {
		return nil
	}
	_ = sess.File.Close()
	return os.Remove(sess.Path)
}

// ListHistory lists saved screenshots and recordings sorted newest first.
func (m *Manager) ListHistory() ([]MediaItem, error) {
	m.mu.Lock()
	outDir := m.config.OutputDir
	m.mu.Unlock()

	entries, err := os.ReadDir(outDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []MediaItem{}, nil
		}
		return nil, err
	}

	var items []MediaItem
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(e.Name()), "."))
		if !isSupportedExt(ext) {
			continue
		}
		fullPath := filepath.Join(outDir, e.Name())
		item, err := buildMediaItem(fullPath)
		if err == nil {
			items = append(items, item)
		}
	}

	sort.Slice(items, func(i, j int) bool {
		return items[i].ModTime > items[j].ModTime
	})
	if len(items) > 100 {
		items = items[:100]
	}
	return items, nil
}

// RenameMedia renames a file within the output folder preserving its extension if omitted.
func (m *Manager) RenameMedia(oldPath string, newName string) (MediaItem, error) {
	cleanNew := sanitizeFilename(strings.TrimSpace(newName))
	if cleanNew == "" {
		return MediaItem{}, errors.New("nombre invalido")
	}
	dir := filepath.Dir(oldPath)
	oldExt := filepath.Ext(oldPath)
	if filepath.Ext(cleanNew) == "" {
		cleanNew += oldExt
	}
	newPath := filepath.Join(dir, cleanNew)
	if strings.EqualFold(oldPath, newPath) {
		return buildMediaItem(oldPath)
	}
	if _, err := os.Stat(newPath); err == nil {
		return MediaItem{}, errors.New("ya existe un archivo con ese nombre")
	}
	if err := os.Rename(oldPath, newPath); err != nil {
		return MediaItem{}, err
	}
	return buildMediaItem(newPath)
}

// DeleteMedia deletes a saved media file.
func (m *Manager) DeleteMedia(path string) error {
	return os.Remove(path)
}

// OpenOutputFolder opens the configured output folder in Windows Explorer.
func (m *Manager) OpenOutputFolder() error {
	m.mu.Lock()
	outDir := m.config.OutputDir
	m.mu.Unlock()
	_ = os.MkdirAll(outDir, 0o755)
	return exec.Command("explorer.exe", outDir).Start()
}

// RevealInExplorer highlights a file in Windows Explorer.
func (m *Manager) RevealInExplorer(path string) error {
	return exec.Command("explorer.exe", "/select,", path).Start()
}

// OpenFile opens a file with the default Windows application.
func (m *Manager) OpenFile(path string) error {
	return exec.Command("cmd", "/c", "start", "", path).Start()
}

func buildMediaItem(fullPath string) (MediaItem, error) {
	info, err := os.Stat(fullPath)
	if err != nil {
		return MediaItem{}, err
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(fullPath), "."))
	kind := "image"
	if ext == "mp4" || ext == "webm" {
		kind = "video"
	}
	return MediaItem{
		Name:      info.Name(),
		Path:      fullPath,
		Kind:      kind,
		Format:    strings.ToUpper(ext),
		SizeBytes: info.Size(),
		ModTime:   info.ModTime().Format(time.RFC3339),
	}, nil
}

func isSupportedExt(ext string) bool {
	switch ext {
	case "png", "jpg", "jpeg", "webp", "bmp", "mp4", "webm":
		return true
	default:
		return false
	}
}

func sanitizeFilename(name string) string {
	replacer := strings.NewReplacer(
		"<", "_", ">", "_", ":", "_", "\"", "_",
		"/", "_", "\\", "_", "|", "_", "?", "_", "*", "_",
	)
	out := strings.TrimSpace(replacer.Replace(name))
	if len(out) > 64 {
		out = out[:64]
	}
	return out
}

func uniquePath(path string) string {
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return path
	}
	ext := filepath.Ext(path)
	base := strings.TrimSuffix(path, ext)
	for i := 1; i < 1000; i++ {
		candidate := fmt.Sprintf("%s_%d%s", base, i, ext)
		if _, err := os.Stat(candidate); os.IsNotExist(err) {
			return candidate
		}
	}
	return path
}
