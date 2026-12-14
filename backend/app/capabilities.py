"""One small vocabulary for what a model can do.

Providers describe the same abilities with different words (``vlm``,
``multimodal`` and ``vision``; ``json`` and ``structured-output``). The catalog
stores the normalised ids below so the UI can render consistent chips, and the
upstream parser maps whatever tags it finds onto them.
"""

from __future__ import annotations

from collections.abc import Iterable

# Ordered: the UI renders chips in this order.
CAPABILITIES: tuple[str, ...] = (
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
)

# Upstream tag -> capability. ``None`` marks tags that are not capabilities
# (API flavours, deployment details), so they are dropped rather than rejected.
TAG_MAP: dict[str, str | None] = {
    "chat": "chat",
    "text-generation": "chat",
    "conversational": "chat",
    "completions": "chat",
    "tools": "tools",
    "tool-use": "tools",
    "tool_choice": "tools",
    "function-calling": "tools",
    "vision": "vision",
    "vlm": "vision",
    "multimodal": "vision",
    "image-understanding": "vision",
    "image-input": "vision",
    "reasoning": "reasoning",
    "reasoning_effort": "reasoning",
    "reasoning-effort": "reasoning",
    "can-disable-reasoning": "reasoning",
    "thinking": "reasoning",
    "json": "json",
    "json-mode": "json",
    "structured-output": "json",
    "structured_output": "json",
    "embed": "embedding",
    "embedding": "embedding",
    "embeddings": "embedding",
    "image": "image",
    "image-gen": "image",
    "text-to-image": "image",
    "image-generation": "image",
    "video": "video",
    "video-gen": "video",
    "text-to-video": "video",
    "text-to-speech": "audio",
    "tts": "audio",
    "stt": "audio",
    "automatic-speech-recognition": "audio",
    "speech": "audio",
    "audio": "audio",
    "ocr": "ocr",
    # Not capabilities:
    "openai": None,
    "non-reasoning": None,
    "cc-native": None,
    "priority": None,
    "flex": None,
    "no-free-anon": None,
    "private": None,
    "prompt_cache": None,
    "prompt-cache": None,
    "response_format": "json",
}


def normalise(tags: Iterable[str]) -> list[str]:
    """Map any tag spelling onto the canonical ids, ordered and deduped."""
    found: set[str] = set()
    for tag in tags:
        if not isinstance(tag, str):
            continue
        key = tag.strip().lower().replace(" ", "-")
        capability = TAG_MAP.get(key)
        if capability is not None:
            found.add(capability)
    return [capability for capability in CAPABILITIES if capability in found]


def validate(values: Iterable[str]) -> list[str]:
    """Canonical ids for user input, rejecting anything unknown."""
    unknown = sorted(
        {
            value
            for value in values
            if not isinstance(value, str) or value.strip().lower() not in CAPABILITIES
        }
    )
    if unknown:
        allowed = ", ".join(CAPABILITIES)
        raise ValueError(f"unknown capabilities {unknown}; allowed: {allowed}")
    return normalise(values)
