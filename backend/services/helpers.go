package services

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"regexp"
	"strings"
)

// KeyPrefix lets the proxy tell a gateway key from a client's own upstream
// bearer token.
const KeyPrefix = "apk_"

var palette = []string{
	"#10a37f",
	"#d97757",
	"#4285f4",
	"#f55036",
	"#8b5cf6",
	"#ffaf00",
	"#ec4899",
	"#14b8a6",
}

var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

// Slugify mirrors the dashboard's id derivation: lowercase, runs of
// non-alphanumerics become one dash, and the result is capped at 32 chars.
func Slugify(value string) string {
	slug := nonSlug.ReplaceAllString(strings.ToLower(strings.TrimSpace(value)), "-")
	slug = strings.Trim(slug, "-")
	if len(slug) > 32 {
		slug = slug[:32]
	}

	return slug
}

// PaletteColor picks the next provider colour by catalog size.
func PaletteColor(count int) string {
	return palette[count%len(palette)]
}

// MaskKey is what the provider list shows instead of the upstream secret.
func MaskKey(key *string) string {
	if key == nil || *key == "" {
		return "••••••••"
	}
	value := *key
	if len(value) <= 8 {
		return strings.Repeat("•", len(value))
	}

	return value[:4] + "••••••••" + value[len(value)-4:]
}

// MaskAPIKey keeps enough of a gateway secret to tell two keys apart.
func MaskAPIKey(secret string) string {
	if len(secret) <= 12 {
		return strings.Repeat("•", len(secret))
	}

	return secret[:8] + "…" + secret[len(secret)-4:]
}

// HashSecret is what the database stores; the plaintext never comes back.
func HashSecret(secret string) string {
	sum := sha256.Sum256([]byte(secret))

	return hex.EncodeToString(sum[:])
}

// NewSecret is apk_ plus 32 bytes of URL-safe entropy.
func NewSecret() string {
	buffer := make([]byte, 32)
	if _, err := rand.Read(buffer); err != nil {
		panic("services: reading random bytes: " + err.Error())
	}

	return KeyPrefix + base64.RawURLEncoding.EncodeToString(buffer)
}

// NewID is a 32-character hex identifier for rows the API creates.
func NewID() string {
	buffer := make([]byte, 16)
	if _, err := rand.Read(buffer); err != nil {
		panic("services: reading random bytes: " + err.Error())
	}

	return hex.EncodeToString(buffer)
}

func dedupe(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	out := make([]string, 0, len(values))
	for _, value := range values {
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		out = append(out, value)
	}

	return out
}
