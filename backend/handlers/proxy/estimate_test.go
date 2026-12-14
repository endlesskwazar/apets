package proxy

import "testing"

func TestCountTokensUsesCl100k(t *testing.T) {
	// "hello world" is two cl100k tokens; a drifting count means the codec
	// changed or the vocabulary stopped loading offline.
	if got := countTokens("hello world"); got != 2 {
		t.Fatalf("countTokens(hello world) = %d, want 2", got)
	}
}

func TestTokensEstimateMessagesAndReservedOutput(t *testing.T) {
	request := parseRequestBody([]byte(`{
		"model": "m",
		"messages": [{"role": "user", "content": "hello world"}],
		"max_tokens": 4096
	}`))

	prompt, output := request.tokens()
	if output != 4096 {
		t.Fatalf("output tokens = %d, want 4096", output)
	}
	if prompt < perMessageOverhead+2 {
		t.Fatalf("prompt tokens = %d, want at least %d", prompt, perMessageOverhead+2)
	}
}

func TestTokensCountCompletionTokenAlias(t *testing.T) {
	request := parseRequestBody([]byte(`{"messages": [], "max_completion_tokens": 2048}`))

	_, output := request.tokens()
	if output != 2048 {
		t.Fatalf("output tokens = %d, want 2048", output)
	}
}

func TestTokensCountToolSchemas(t *testing.T) {
	plain := parseRequestBody([]byte(`{"messages":[{"role":"user","content":"hello"}]}`))
	tooled := parseRequestBody([]byte(`{
		"messages": [{"role": "user", "content": "hello"}],
		"tools": [{
			"type": "function",
			"function": {
				"name": "lookup_order",
				"description": "Look up an order by its identifier and return the shipping status for the customer.",
				"parameters": {
					"type": "object",
					"properties": {
						"id": {"type": "string"},
						"region": {"type": "string"}
					}
				}
			}
		}]
	}`))

	plainPrompt, _ := plain.tokens()
	toolPrompt, _ := tooled.tokens()
	if toolPrompt <= plainPrompt {
		t.Fatalf("tool schema not counted: plain %d, tooled %d", plainPrompt, toolPrompt)
	}
}

func TestTokensCountPromptField(t *testing.T) {
	request := parseRequestBody([]byte(`{"prompt": "hello world"}`))

	prompt, _ := request.tokens()
	if prompt < 2 {
		t.Fatalf("prompt tokens = %d, want at least 2", prompt)
	}
}

func TestTokensEmptyBody(t *testing.T) {
	if got := parseRequestBody(nil); got != nil {
		t.Fatalf("empty body decoded: %#v", got)
	}
	if got := parseRequestBody([]byte("not json")); got != nil {
		t.Fatalf("invalid body decoded: %#v", got)
	}

	prompt, output := parseRequestBody(nil).tokens()
	if prompt != 0 || output != 0 {
		t.Fatalf("empty body tokens = (%d, %d), want (0, 0)", prompt, output)
	}
}
