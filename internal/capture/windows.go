//go:build windows

package capture

import (
	"errors"
	"fmt"
	"image"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32                       = windows.NewLazySystemDLL("user32.dll")
	gdi32                        = windows.NewLazySystemDLL("gdi32.dll")
	dwmapi                       = windows.NewLazySystemDLL("dwmapi.dll")
	kernel32                     = windows.NewLazySystemDLL("kernel32.dll")
	procEnumWindows              = user32.NewProc("EnumWindows")
	procIsWindowVisible          = user32.NewProc("IsWindowVisible")
	procIsIconic                 = user32.NewProc("IsIconic")
	procGetWindowTextLengthW     = user32.NewProc("GetWindowTextLengthW")
	procGetWindowTextW           = user32.NewProc("GetWindowTextW")
	procGetWindowRect            = user32.NewProc("GetWindowRect")
	procGetWindowThreadProcessId = user32.NewProc("GetWindowThreadProcessId")
	procGetDC                    = user32.NewProc("GetDC")
	procReleaseDC                = user32.NewProc("ReleaseDC")
	procPrintWindow              = user32.NewProc("PrintWindow")
	procGetSystemMetrics         = user32.NewProc("GetSystemMetrics")
	procOpenClipboard            = user32.NewProc("OpenClipboard")
	procCloseClipboard           = user32.NewProc("CloseClipboard")
	procEmptyClipboard           = user32.NewProc("EmptyClipboard")
	procSetClipboardData         = user32.NewProc("SetClipboardData")
	procSetProcessDpiAwareness   = user32.NewProc("SetProcessDpiAwarenessContext")

	procCreateCompatibleDC = gdi32.NewProc("CreateCompatibleDC")
	procDeleteDC           = gdi32.NewProc("DeleteDC")
	procCreateDIBSection   = gdi32.NewProc("CreateDIBSection")
	procSelectObject       = gdi32.NewProc("SelectObject")
	procDeleteObject       = gdi32.NewProc("DeleteObject")
	procBitBlt             = gdi32.NewProc("BitBlt")

	procDwmGetWindowAttribute = dwmapi.NewProc("DwmGetWindowAttribute")

	procGlobalAlloc  = kernel32.NewProc("GlobalAlloc")
	procGlobalLock   = kernel32.NewProc("GlobalLock")
	procGlobalUnlock = kernel32.NewProc("GlobalUnlock")
	procGlobalFree   = kernel32.NewProc("GlobalFree")
)

const (
	dwmwaExtendedFrameBounds = 9
	dwmwaCloaked             = 14
	pwRenderFullContent      = 0x00000002
	srcCopy                  = 0x00CC0020
	captureBlt               = 0x40000000
	biRGB                    = 0
	dibRGBColors             = 0
	cfDIB                    = 8
	gmemMoveable             = 0x0002

	smCxScreen        = 0
	smCyScreen        = 1
	smXVirtualScreen  = 76
	smYVirtualScreen  = 77
	smCxVirtualScreen = 78
	smCyVirtualScreen = 79
)

type rect struct {
	Left   int32
	Top    int32
	Right  int32
	Bottom int32
}

type bitmapInfoHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

type bitmapInfo struct {
	BmiHeader bitmapInfoHeader
	BmiColors [1]uint32
}

// WindowInfo describes a visible desktop window on Windows.
type WindowInfo struct {
	ID          uint64 `json:"id"`
	Title       string `json:"title"`
	ProcessName string `json:"processName"`
	X           int    `json:"x"`
	Y           int    `json:"y"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	IsMinimized bool   `json:"isMinimized"`
	IsBrowser   bool   `json:"isBrowser"`
}

// ScreenInfo describes the primary and virtual desktop dimensions.
type ScreenInfo struct {
	Width         int `json:"width"`
	Height        int `json:"height"`
	VirtualX      int `json:"virtualX"`
	VirtualY      int `json:"virtualY"`
	VirtualWidth  int `json:"virtualWidth"`
	VirtualHeight int `json:"virtualHeight"`
}

var browserExecutables = map[string]bool{
	"chrome.exe":  true,
	"msedge.exe":  true,
	"firefox.exe": true,
	"brave.exe":   true,
	"opera.exe":   true,
	"vivaldi.exe": true,
	"arc.exe":     true,
	"waterfox.exe": true,
}

// EnableDPIAwareness opts into Per-Monitor V2 DPI awareness for crisp captures.
func EnableDPIAwareness() {
	// DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (DPI_AWARENESS_CONTEXT)-4
	const perMonitorAwareV2 = ^uintptr(3)
	if procSetProcessDpiAwareness.Find() == nil {
		procSetProcessDpiAwareness.Call(perMonitorAwareV2)
	}
}

// GetScreenInfo returns primary and virtual desktop dimensions.
func GetScreenInfo() ScreenInfo {
	w, _, _ := procGetSystemMetrics.Call(smCxScreen)
	h, _, _ := procGetSystemMetrics.Call(smCyScreen)
	vx, _, _ := procGetSystemMetrics.Call(smXVirtualScreen)
	vy, _, _ := procGetSystemMetrics.Call(smYVirtualScreen)
	vw, _, _ := procGetSystemMetrics.Call(smCxVirtualScreen)
	vh, _, _ := procGetSystemMetrics.Call(smCyVirtualScreen)
	return ScreenInfo{
		Width:         int(int32(w)),
		Height:        int(int32(h)),
		VirtualX:      int(int32(vx)),
		VirtualY:      int(int32(vy)),
		VirtualWidth:  int(int32(vw)),
		VirtualHeight: int(int32(vh)),
	}
}

func isWindowCloaked(hwnd uintptr) bool {
	var cloaked uint32
	ret, _, _ := procDwmGetWindowAttribute.Call(
		hwnd,
		dwmwaCloaked,
		uintptr(unsafe.Pointer(&cloaked)),
		unsafe.Sizeof(cloaked),
	)
	return ret == 0 && cloaked != 0
}

func getProcessName(hwnd uintptr) string {
	var pid uint32
	procGetWindowThreadProcessId.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return ""
	}
	handle, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(handle)

	buf := make([]uint16, 260)
	size := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(handle, 0, &buf[0], &size); err != nil {
		return ""
	}
	fullPath := windows.UTF16ToString(buf[:size])
	return filepath.Base(fullPath)
}

func getWindowBounds(hwnd uintptr) (rect, bool) {
	var r rect
	if ret, _, _ := procDwmGetWindowAttribute.Call(
		hwnd,
		dwmwaExtendedFrameBounds,
		uintptr(unsafe.Pointer(&r)),
		unsafe.Sizeof(r),
	); ret == 0 && (r.Right-r.Left) > 0 && (r.Bottom-r.Top) > 0 {
		return r, true
	}
	ret, _, _ := procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&r)))
	return r, ret != 0
}

// ListWindows returns all visible, non-cloaked top-level desktop windows.
func ListWindows() ([]WindowInfo, error) {
	var list []WindowInfo
	cb := syscall.NewCallback(func(hwnd uintptr, lparam uintptr) uintptr {
		visible, _, _ := procIsWindowVisible.Call(hwnd)
		if visible == 0 {
			return 1
		}
		if isWindowCloaked(hwnd) {
			return 1
		}

		length, _, _ := procGetWindowTextLengthW.Call(hwnd)
		if length == 0 {
			return 1
		}
		buf := make([]uint16, length+1)
		procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(length+1))
		title := strings.TrimSpace(windows.UTF16ToString(buf))
		if title == "" || title == "Program Manager" {
			return 1
		}

		r, ok := getWindowBounds(hwnd)
		if !ok {
			return 1
		}
		width := int(r.Right - r.Left)
		height := int(r.Bottom - r.Top)
		if width < 80 || height < 60 {
			return 1
		}

		iconic, _, _ := procIsIconic.Call(hwnd)
		procName := getProcessName(hwnd)
		isBrowser := browserExecutables[strings.ToLower(procName)]

		list = append(list, WindowInfo{
			ID:          uint64(hwnd),
			Title:       title,
			ProcessName: procName,
			X:           int(r.Left),
			Y:           int(r.Top),
			Width:       width,
			Height:      height,
			IsMinimized: iconic != 0,
			IsBrowser:   isBrowser,
		})
		return 1
	})

	procEnumWindows.Call(cb, 0)

	// Sort browsers first, then alphabetically by title.
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].IsBrowser != list[j].IsBrowser {
			return list[i].IsBrowser
		}
		return strings.ToLower(list[i].Title) < strings.ToLower(list[j].Title)
	})

	return list, nil
}

// CaptureWindow captures a specific window by HWND using PrintWindow (PW_RENDERFULLCONTENT).
func CaptureWindow(hwndID uint64) (*image.RGBA, error) {
	hwnd := uintptr(hwndID)
	if hwnd == 0 {
		return nil, errors.New("ventana invalida")
	}

	var r rect
	ret, _, _ := procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&r)))
	if ret == 0 {
		return nil, errors.New("no se pudo leer el tamano de la ventana")
	}
	width := int(r.Right - r.Left)
	height := int(r.Bottom - r.Top)
	if width <= 0 || height <= 0 {
		return nil, errors.New("la ventana esta minimizada o tiene tamano invalido")
	}

	screenDC, _, _ := procGetDC.Call(0)
	if screenDC == 0 {
		return nil, errors.New("no se pudo obtener el DC de pantalla")
	}
	defer procReleaseDC.Call(0, screenDC)

	memDC, _, _ := procCreateCompatibleDC.Call(screenDC)
	if memDC == 0 {
		return nil, errors.New("no se pudo crear el DC en memoria")
	}
	defer procDeleteDC.Call(memDC)

	bmi := bitmapInfo{
		BmiHeader: bitmapInfoHeader{
			BiSize:        uint32(unsafe.Sizeof(bitmapInfoHeader{})),
			BiWidth:       int32(width),
			BiHeight:      -int32(height), // top-down DIB
			BiPlanes:      1,
			BiBitCount:    32,
			BiCompression: biRGB,
		},
	}

	var bits unsafe.Pointer
	hBitmap, _, _ := procCreateDIBSection.Call(
		memDC,
		uintptr(unsafe.Pointer(&bmi)),
		dibRGBColors,
		uintptr(unsafe.Pointer(&bits)),
		0,
		0,
	)
	if hBitmap == 0 || bits == nil {
		return nil, errors.New("no se pudo crear el bitmap de captura")
	}
	defer procDeleteObject.Call(hBitmap)

	oldObj, _, _ := procSelectObject.Call(memDC, hBitmap)
	defer procSelectObject.Call(memDC, oldObj)

	pwRet, _, _ := procPrintWindow.Call(hwnd, memDC, pwRenderFullContent)
	if pwRet == 0 {
		// Fallback to BitBlt from screen coordinates
		bltRet, _, _ := procBitBlt.Call(
			memDC, 0, 0, uintptr(width), uintptr(height),
			screenDC, uintptr(r.Left), uintptr(r.Top),
			srcCopy|captureBlt,
		)
		if bltRet == 0 {
			return nil, errors.New("no se pudo capturar la ventana seleccionada")
		}
	}

	return bgraPtrToRGBA(bits, width, height), nil
}

// CaptureRegion captures a screen rectangle. If width or height <= 0, captures the primary screen.
func CaptureRegion(x, y, width, height int) (*image.RGBA, error) {
	if width <= 0 || height <= 0 {
		info := GetScreenInfo()
		x = 0
		y = 0
		width = info.Width
		height = info.Height
	}
	if width <= 0 || height <= 0 {
		return nil, errors.New("dimensiones de pantalla invalidas")
	}

	screenDC, _, _ := procGetDC.Call(0)
	if screenDC == 0 {
		return nil, errors.New("no se pudo obtener el DC de pantalla")
	}
	defer procReleaseDC.Call(0, screenDC)

	memDC, _, _ := procCreateCompatibleDC.Call(screenDC)
	if memDC == 0 {
		return nil, errors.New("no se pudo crear el DC en memoria")
	}
	defer procDeleteDC.Call(memDC)

	bmi := bitmapInfo{
		BmiHeader: bitmapInfoHeader{
			BiSize:        uint32(unsafe.Sizeof(bitmapInfoHeader{})),
			BiWidth:       int32(width),
			BiHeight:      -int32(height),
			BiPlanes:      1,
			BiBitCount:    32,
			BiCompression: biRGB,
		},
	}

	var bits unsafe.Pointer
	hBitmap, _, _ := procCreateDIBSection.Call(
		memDC,
		uintptr(unsafe.Pointer(&bmi)),
		dibRGBColors,
		uintptr(unsafe.Pointer(&bits)),
		0,
		0,
	)
	if hBitmap == 0 || bits == nil {
		return nil, errors.New("no se pudo crear el bitmap de pantalla")
	}
	defer procDeleteObject.Call(hBitmap)

	oldObj, _, _ := procSelectObject.Call(memDC, hBitmap)
	defer procSelectObject.Call(memDC, oldObj)

	bltRet, _, _ := procBitBlt.Call(
		memDC, 0, 0, uintptr(width), uintptr(height),
		screenDC, uintptr(x), uintptr(y),
		srcCopy|captureBlt,
	)
	if bltRet == 0 {
		return nil, errors.New("fallo BitBlt al capturar la pantalla")
	}

	return bgraPtrToRGBA(bits, width, height), nil
}

func bgraPtrToRGBA(bits unsafe.Pointer, width, height int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	total := width * height * 4
	src := unsafe.Slice((*byte)(bits), total)
	dst := img.Pix
	for i := 0; i < total; i += 4 {
		dst[i] = src[i+2]   // R
		dst[i+1] = src[i+1] // G
		dst[i+2] = src[i]   // B
		dst[i+3] = 255      // Opaque alpha for desktop screenshots
	}
	return img
}

// CopyImageToClipboard writes an RGBA image to the Windows clipboard as CF_DIB.
func CopyImageToClipboard(img *image.RGBA) error {
	if img == nil {
		return errors.New("imagen vacia")
	}
	bounds := img.Bounds()
	w := bounds.Dx()
	h := bounds.Dy()
	if w <= 0 || h <= 0 {
		return errors.New("tamano de imagen invalido")
	}

	headerSize := int(unsafe.Sizeof(bitmapInfoHeader{}))
	pixelBytes := w * h * 4
	totalSize := headerSize + pixelBytes

	hMem, _, _ := procGlobalAlloc.Call(gmemMoveable, uintptr(totalSize))
	if hMem == 0 {
		return errors.New("no se pudo reservar memoria para el portapapeles")
	}

	ptr, _, _ := procGlobalLock.Call(hMem)
	if ptr == 0 {
		procGlobalFree.Call(hMem)
		return errors.New("no se pudo bloquear memoria para el portapapeles")
	}

	hdr := (*bitmapInfoHeader)(unsafe.Pointer(ptr))
	*hdr = bitmapInfoHeader{
		BiSize:        uint32(headerSize),
		BiWidth:       int32(w),
		BiHeight:      int32(h), // bottom-up DIB for maximum clipboard compatibility
		BiPlanes:      1,
		BiBitCount:    32,
		BiCompression: biRGB,
		BiSizeImage:   uint32(pixelBytes),
	}

	dst := unsafe.Slice((*byte)(unsafe.Add(unsafe.Pointer(ptr), headerSize)), pixelBytes)
	for y := 0; y < h; y++ {
		srcY := h - 1 - y
		for x := 0; x < w; x++ {
			srcOff := img.PixOffset(bounds.Min.X+x, bounds.Min.Y+srcY)
			dstOff := (y*w + x) * 4
			dst[dstOff] = img.Pix[srcOff+2]   // B
			dst[dstOff+1] = img.Pix[srcOff+1] // G
			dst[dstOff+2] = img.Pix[srcOff]   // R
			dst[dstOff+3] = 255               // A
		}
	}

	procGlobalUnlock.Call(hMem)

	opened, _, _ := procOpenClipboard.Call(0)
	if opened == 0 {
		procGlobalFree.Call(hMem)
		return errors.New("no se pudo abrir el portapapeles de Windows")
	}
	defer procCloseClipboard.Call()

	procEmptyClipboard.Call()
	res, _, _ := procSetClipboardData.Call(cfDIB, hMem)
	if res == 0 {
		procGlobalFree.Call(hMem)
		return fmt.Errorf("no se pudo copiar la imagen al portapapeles")
	}
	// Ownership of hMem transfers to the clipboard on success.
	return nil
}
