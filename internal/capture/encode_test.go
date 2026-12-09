package capture

import (
	"image"
	"image/color"
	"testing"
)

func TestEncodeImageFormats(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 32, 24))
	for y := 0; y < 24; y++ {
		for x := 0; x < 32; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 20, G: 180, B: 220, A: 255})
		}
	}

	formats := []string{"png", "jpg", "webp", "bmp"}
	for _, fmtName := range formats {
		data, ext, err := EncodeImage(img, fmtName, 90)
		if err != nil {
			t.Fatalf("EncodeImage(%s) failed: %v", fmtName, err)
		}
		if ext != fmtName {
			t.Fatalf("expected ext %s, got %s", fmtName, ext)
		}
		if len(data) < 32 {
			t.Fatalf("encoded %s too small: %d bytes", fmtName, len(data))
		}
	}
}
