//go:build windows

package capture

import "testing"

func TestWindowsEnumerationAndScreenInfo(t *testing.T) {
	info := GetScreenInfo()
	if info.Width <= 0 || info.Height <= 0 {
		t.Fatalf("expected positive screen dimensions, got %dx%d", info.Width, info.Height)
	}
	windows, err := ListWindows()
	if err != nil {
		t.Fatalf("ListWindows failed: %v", err)
	}
	t.Logf("Screen: %dx%d | Visible windows detected: %d", info.Width, info.Height, len(windows))
}
