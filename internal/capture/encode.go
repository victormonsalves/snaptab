package capture

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"strings"

	"github.com/HugoSmits86/nativewebp"
	"golang.org/x/image/bmp"
)

// EncodeImage encodes an image into png, jpg, webp, or bmp.
func EncodeImage(img image.Image, format string, quality int) ([]byte, string, error) {
	if img == nil {
		return nil, "", fmt.Errorf("imagen vacia")
	}
	if quality <= 0 || quality > 100 {
		quality = 92
	}

	var buf bytes.Buffer
	ext := strings.ToLower(strings.TrimSpace(format))
	switch ext {
	case "", "png":
		if err := png.Encode(&buf, img); err != nil {
			return nil, "", err
		}
		return buf.Bytes(), "png", nil
	case "jpg", "jpeg":
		if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: quality}); err != nil {
			return nil, "", err
		}
		return buf.Bytes(), "jpg", nil
	case "webp":
		if err := nativewebp.Encode(&buf, img, nil); err != nil {
			return nil, "", err
		}
		return buf.Bytes(), "webp", nil
	case "bmp":
		if err := bmp.Encode(&buf, img); err != nil {
			return nil, "", err
		}
		return buf.Bytes(), "bmp", nil
	default:
		return nil, "", fmt.Errorf("formato no soportado: %s", format)
	}
}
