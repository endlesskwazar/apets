package proxy

import (
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/tiktoken-go/tokenizer"
)

// perMessageOverhead is the chat template the provider wraps around every
// message: role markers, separators and the reply priming.
const perMessageOverhead = 4

// requestBody is the request body decoded once. Routing reads the model,
// estimation reads the messages and tools, and each attempt re-encodes the
// same fields. A nil requestBody means the body was empty or not a JSON
// object, and callers pass the raw bytes through untouched.
type requestBody struct {
	fields map[string]any
}

func parseRequestBody(body []byte) *requestBody {
	if len(body) == 0 {
		return nil
	}

	var fields map[string]any
	if err := json.Unmarshal(body, &fields); err != nil {
		return nil
	}

	return &requestBody{fields: fields}
}

// model returns the "model" field, or "" when absent.
func (b *requestBody) model() string {
	if b == nil {
		return ""
	}
	name, _ := b.fields["model"].(string)

	return name
}

// upstream encodes the body for a target: a smart route rewrites the model and
// a streaming request asks for its final usage block. The raw body is returned
// unchanged when neither applies.
func (b *requestBody) upstream(raw []byte, modelID string) []byte {
	if b == nil {
		return raw
	}

	changed := false
	if modelID != "" && b.fields["model"] != modelID {
		b.fields["model"] = modelID
		changed = true
	}
	if stream, _ := b.fields["stream"].(bool); stream {
		if _, ok := b.fields["stream_options"]; !ok {
			b.fields["stream_options"] = map[string]any{"include_usage": true}
			changed = true
		}
	}
	if !changed {
		return raw
	}

	encoded, err := json.Marshal(b.fields)
	if err != nil {
		return raw
	}

	return encoded
}

// tokens estimates the prompt size and the output tokens the request reserves.
// The prompt side counts a per-message overhead plus every string in each
// message, and the serialized tool schemas.
func (b *requestBody) tokens() (prompt, output int) {
	if b == nil {
		return 0, 0
	}

	if messages, ok := b.fields["messages"].([]any); ok {
		for _, message := range messages {
			prompt += perMessageOverhead
			prompt += countStrings(message)
		}
	}
	prompt += countStrings(b.fields["prompt"])
	prompt += countJSON(b.fields["tools"])

	output = intValue(b.fields["max_completion_tokens"])
	if output == 0 {
		output = intValue(b.fields["max_tokens"])
	}

	return prompt, output
}

// countStrings totals the tokens of every string in a decoded value.
func countStrings(value any) int {
	switch typed := value.(type) {
	case string:
		return countTokens(typed)
	case []any:
		total := 0
		for _, item := range typed {
			total += countStrings(item)
		}

		return total
	case map[string]any:
		total := 0
		for _, item := range typed {
			total += countStrings(item)
		}

		return total
	}

	return 0
}

func countJSON(value any) int {
	if value == nil {
		return 0
	}

	encoded, err := json.Marshal(value)
	if err != nil {
		return 0
	}

	return countTokens(string(encoded))
}

func intValue(value any) int {
	if number, ok := value.(float64); ok && number > 0 {
		return int(number)
	}

	return 0
}

var (
	codecOnce sync.Once
	codec     tokenizer.Codec
)

// countTokens uses cl100k_base, the smallest vocabulary in the modern cluster,
// so the estimate errs high for providers with larger vocabularies. Erring high
// escalates a request that might have fit; erring low sends one that cannot.
func countTokens(text string) int {
	if text == "" {
		return 0
	}

	codecOnce.Do(func() {
		loaded, err := tokenizer.Get(tokenizer.Cl100kBase)
		if err == nil {
			codec = loaded
		}
	})
	if codec == nil {
		return max(1, len(text)/4)
	}

	count, err := codec.Count(text)
	if err != nil {
		return max(1, len(text)/4)
	}

	return count
}

// streamUsage watches SSE data lines without altering the bytes sent to the
// client: first-token timing and the final usage block live in them.
type streamUsage struct {
	started      time.Time
	buffer       string
	firstTokenAt time.Time
	prompt       int
	completion   int
	cached       int
	chunks       int
}

func newStreamUsage(started time.Time) *streamUsage {
	return &streamUsage{started: started}
}

func (u *streamUsage) feed(chunk []byte) {
	u.buffer += string(chunk)
	for {
		index := strings.IndexByte(u.buffer, '\n')
		if index < 0 {
			return
		}
		line := strings.TrimSuffix(u.buffer[:index], "\r")
		u.buffer = u.buffer[index+1:]
		u.line(line)
	}
}

func (u *streamUsage) line(line string) {
	if !strings.HasPrefix(line, "data:") {
		return
	}
	data := strings.TrimSpace(line[len("data:"):])
	if data == "" || data == "[DONE]" {
		return
	}

	var payload map[string]any
	if err := json.Unmarshal([]byte(data), &payload); err != nil {
		return
	}

	if usage, ok := payload["usage"].(map[string]any); ok {
		prompt, completion, cached := usageTokens(usage)
		if prompt != 0 {
			u.prompt = prompt
		}
		if completion != 0 {
			u.completion = completion
		}
		if cached != 0 {
			u.cached = cached
		}
	}

	choices, ok := payload["choices"].([]any)
	if !ok {
		return
	}
	for _, item := range choices {
		choice, ok := item.(map[string]any)
		if !ok {
			continue
		}
		delta, _ := choice["delta"].(map[string]any)
		generated := contentOf(delta["content"]) ||
			contentOf(delta["reasoning_content"]) ||
			contentOf(delta["reasoning"]) ||
			contentOf(delta["tool_calls"]) ||
			contentOf(delta["function_call"]) ||
			contentOf(choice["text"])
		if !generated {
			continue
		}
		if u.firstTokenAt.IsZero() {
			u.firstTokenAt = time.Now()
		}
		u.chunks++
	}
}

func contentOf(value any) bool {
	switch typed := value.(type) {
	case nil:
		return false
	case string:
		return typed != ""
	case []any:
		return len(typed) > 0
	case map[string]any:
		return len(typed) > 0
	}

	return true
}

func (u *streamUsage) tokens() int {
	if u.completion > 0 {
		return u.completion
	}

	return u.chunks
}

func (u *streamUsage) firstTokenMs() int {
	if u.firstTokenAt.IsZero() {
		return 0
	}
	elapsed := u.firstTokenAt.Sub(u.started).Milliseconds()

	return int(max(0, elapsed))
}

func (u *streamUsage) tokensPerSec(latencyMs int) float64 {
	tokens := u.tokens()
	generation := latencyMs - u.firstTokenMs()
	if generation <= 0 {
		generation = latencyMs
	}
	if tokens <= 0 || generation <= 0 {
		return 0
	}

	return float64(tokens) * 1000 / float64(generation)
}

// usageTokens extracts (prompt, completion, cached) from an OpenAI-style
// usage block. Providers disagree on where cached prompt tokens live.
func usageTokens(usage map[string]any) (int, int, int) {
	prompt := asInt(firstValue(usage, "prompt_tokens", "input_tokens"))
	completion := asInt(firstValue(usage, "completion_tokens", "output_tokens"))

	cached := 0
	if details, ok := usage["prompt_tokens_details"].(map[string]any); ok {
		cached = asInt(details["cached_tokens"])
	}
	if cached == 0 {
		cached = asInt(usage["prompt_cache_hit_tokens"])
	}
	if cached == 0 {
		cached = asInt(usage["cache_read_input_tokens"])
	}
	if cached < 0 {
		cached = 0
	}
	if cached > prompt {
		cached = prompt
	}

	return prompt, completion, cached
}

func firstValue(payload map[string]any, keys ...string) any {
	for _, key := range keys {
		if value, ok := payload[key]; ok && value != nil {
			return value
		}
	}

	return nil
}

// tokenUsage reads usage from a non-streaming JSON response.
func tokenUsage(raw []byte, contentType string) (int, int, int) {
	if !strings.Contains(strings.ToLower(contentType), "application/json") || len(raw) == 0 {
		return 0, 0, 0
	}

	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		return 0, 0, 0
	}
	usage, ok := payload["usage"].(map[string]any)
	if !ok {
		return 0, 0, 0
	}

	return usageTokens(usage)
}
