// Package capabilities normalises the vocabulary providers use to describe
// what a model can do.
package capabilities

import (
	"fmt"
	"sort"
	"strings"
)

// Ordered: the UI renders chips in this order.
var All = []string{
	"chat",
	"tools",
	"vision",
	"reasoning",
	"json",
	"embedding",
	"image",
	"video",
	"audio",
	"ocr",
}

var allowed = func() map[string]struct{} {
	set := make(map[string]struct{}, len(All))
	for _, capability := range All {
		set[capability] = struct{}{}
	}
	return set
}()

// tagMap maps upstream tags onto the canonical ids. A nil value marks a tag
// that is not a capability (an API flavour or deployment detail).
var tagMap = map[string]string{
	"chat":                         "chat",
	"text-generation":              "chat",
	"conversational":               "chat",
	"completions":                  "chat",
	"tools":                        "tools",
	"tool-use":                     "tools",
	"tool_choice":                  "tools",
	"function-calling":             "tools",
	"vision":                       "vision",
	"vlm":                          "vision",
	"multimodal":                   "vision",
	"image-understanding":          "vision",
	"image-input":                  "vision",
	"reasoning":                    "reasoning",
	"reasoning_effort":             "reasoning",
	"reasoning-effort":             "reasoning",
	"can-disable-reasoning":        "reasoning",
	"thinking":                     "reasoning",
	"json":                         "json",
	"json-mode":                    "json",
	"structured-output":            "json",
	"structured_output":            "json",
	"response_format":              "json",
	"embed":                        "embedding",
	"embedding":                    "embedding",
	"embeddings":                   "embedding",
	"image":                        "image",
	"image-gen":                    "image",
	"text-to-image":                "image",
	"image-generation":             "image",
	"video":                        "video",
	"video-gen":                    "video",
	"text-to-video":                "video",
	"text-to-speech":               "audio",
	"tts":                          "audio",
	"stt":                          "audio",
	"automatic-speech-recognition": "audio",
	"speech":                       "audio",
	"audio":                        "audio",
	"ocr":                          "ocr",
}

// Normalise maps any tag spelling onto canonical ids, ordered and deduped.
func Normalise(tags []string) []string {
	found := map[string]struct{}{}
	for _, tag := range tags {
		key := strings.ReplaceAll(strings.ToLower(strings.TrimSpace(tag)), " ", "-")
		if capability, ok := tagMap[key]; ok {
			found[capability] = struct{}{}
		}
	}
	out := make([]string, 0, len(found))
	for _, capability := range All {
		if _, ok := found[capability]; ok {
			out = append(out, capability)
		}
	}
	return out
}

// Validate returns canonical ids for user input, rejecting anything unknown.
func Validate(values []string) ([]string, error) {
	unknown := map[string]struct{}{}
	for _, value := range values {
		key := strings.ToLower(strings.TrimSpace(value))
		if _, ok := allowed[key]; !ok {
			unknown[value] = struct{}{}
		}
	}
	if len(unknown) > 0 {
		names := make([]string, 0, len(unknown))
		for name := range unknown {
			names = append(names, name)
		}
		sort.Strings(names)
		return nil, fmt.Errorf("unknown capabilities %v; allowed: %s", names, strings.Join(All, ", "))
	}
	return Normalise(values), nil
}

// Known reports whether value is a canonical capability id.
func Known(value string) bool {
	_, ok := allowed[strings.ToLower(strings.TrimSpace(value))]
	return ok
}
