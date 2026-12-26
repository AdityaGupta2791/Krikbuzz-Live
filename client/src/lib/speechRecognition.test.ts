import { describe, expect, it } from "vitest";
import {
  finalTranscriptFromSpeech,
  getSpeechRecognitionConstructor,
  speechRecognitionErrorMessage,
} from "./speechRecognition.js";
import type {
  SpeechRecognitionConstructor,
  SpeechRecognitionEventLike,
} from "./speechRecognition.js";

class RecognitionStub {
  continuous = false;
  interimResults = false;
  lang = "";
  maxAlternatives = 1;
  onend: ((event: Event) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onstart: ((event: Event) => void) | null = null;

  start(): void {}
  stop(): void {}
  abort(): void {}
}

describe("speech recognition helpers", () => {
  it("prefers the standard constructor and supports the Chrome-prefixed constructor", () => {
    const standard = RecognitionStub as SpeechRecognitionConstructor;
    const prefixed = RecognitionStub as SpeechRecognitionConstructor;

    expect(getSpeechRecognitionConstructor({ SpeechRecognition: standard, webkitSpeechRecognition: prefixed })).toBe(standard);
    expect(getSpeechRecognitionConstructor({ webkitSpeechRecognition: prefixed })).toBe(prefixed);
  });

  it("reports unsupported browsers without a constructor", () => {
    expect(getSpeechRecognitionConstructor({})).toBeNull();
  });

  it("joins final transcripts and ignores interim results", () => {
    const event: SpeechRecognitionEventLike = {
      results: [
        { isFinal: true, length: 1, 0: { transcript: "Who is the" } },
        { isFinal: false, length: 1, 0: { transcript: "top scorer? maybe" } },
        { isFinal: true, length: 1, 0: { transcript: "top scorer?" } },
      ],
    };

    expect(finalTranscriptFromSpeech(event)).toBe("Who is the top scorer?");
  });

  it("gives a useful typed-input fallback for microphone permission errors", () => {
    expect(speechRecognitionErrorMessage("not-allowed")).toContain("type your question instead");
  });
});
