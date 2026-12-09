//go:build windows

package capture

import (
	"runtime"
	"sync"
	"unsafe"
)

var (
	procRegisterHotKey   = user32.NewProc("RegisterHotKey")
	procUnregisterHotKey = user32.NewProc("UnregisterHotKey")
	procGetMessageW      = user32.NewProc("GetMessageW")
	procPostThreadMsgW   = user32.NewProc("PostThreadMessageW")
	procGetCurrentThread = kernel32.NewProc("GetCurrentThreadId")
)

const (
	modAlt      = 0x0001
	modControl  = 0x0002
	modShift    = 0x0004
	modNoRepeat = 0x4000

	wmHotKey = 0x0312
	wmQuit   = 0x0012

	vkS = 0x53
	vkR = 0x52

	hotkeyScreenshotID = 1
	hotkeyRecordID     = 2
)

type winMsg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	PtX     int32
	PtY     int32
}

// HotkeyManager listens for global Windows shortcuts on a dedicated OS thread.
type HotkeyManager struct {
	mu       sync.Mutex
	threadID uint32
	stopped  bool
}

// StartHotkeys registers Ctrl+Shift+S (screenshot) and Ctrl+Shift+R (record toggle).
func StartHotkeys(onScreenshot func(), onRecord func()) *HotkeyManager {
	hm := &HotkeyManager{}
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()

		tid, _, _ := procGetCurrentThread.Call()
		hm.mu.Lock()
		hm.threadID = uint32(tid)
		if hm.stopped {
			hm.mu.Unlock()
			return
		}
		hm.mu.Unlock()

		// Register Ctrl+Alt+S and Ctrl+Alt+R (less conflict with browser DevTools/Save)
		// Actually Ctrl+Shift+Alt+S / Ctrl+Alt+S: let's use Ctrl+Alt+S and Ctrl+Alt+R.
		procRegisterHotKey.Call(0, hotkeyScreenshotID, modControl|modAlt|modNoRepeat, vkS)
		procRegisterHotKey.Call(0, hotkeyRecordID, modControl|modAlt|modNoRepeat, vkR)
		defer func() {
			procUnregisterHotKey.Call(0, hotkeyScreenshotID)
			procUnregisterHotKey.Call(0, hotkeyRecordID)
		}()

		var msg winMsg
		for {
			ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
			if int32(ret) <= 0 {
				break
			}
			if msg.Message == wmHotKey {
				switch msg.WParam {
				case hotkeyScreenshotID:
					if onScreenshot != nil {
						go onScreenshot()
					}
				case hotkeyRecordID:
					if onRecord != nil {
						go onRecord()
					}
				}
			}
		}
	}()
	return hm
}

// Stop unregisters global hotkeys and terminates the message loop.
func (hm *HotkeyManager) Stop() {
	if hm == nil {
		return
	}
	hm.mu.Lock()
	hm.stopped = true
	tid := hm.threadID
	hm.mu.Unlock()
	if tid != 0 {
		procPostThreadMsgW.Call(uintptr(tid), wmQuit, 0, 0)
	}
}
