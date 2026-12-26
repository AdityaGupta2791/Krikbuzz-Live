export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike {
  readonly results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onend: ((event: Event) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onstart: ((event: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export interface SpeechRecognitionEnvironment {
  readonly SpeechRecognition?: SpeechRecognitionConstructor;
  readonly webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

export function getSpeechRecognitionConstructor(
  environment: SpeechRecognitionEnvironment,
): SpeechRecognitionConstructor | null {
  return environment.SpeechRecognition ?? environment.webkitSpeechRecognition ?? null;
}

export function finalTranscriptFromSpeech(event: SpeechRecognitionEventLike): string {
  const transcriptParts: string[] = [];
  for (let index = 0; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (!result?.isFinal) {
      continue;
    }

    const transcript = result[0]?.transcript.trim();
    if (transcript) {
      transcriptParts.push(transcript);
    }
  }
  return transcriptParts.join(" ");
}

export function speechRecognitionErrorMessage(error: string): string {
  switch (error) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access was denied. You can type your question instead.";
    case "no-speech":
      return "No speech was detected. Try again or type your question.";
    case "audio-capture":
      return "No microphone was found. You can type your question instead.";
    case "network":
      return "Voice recognition is unavailable right now. You can type your question instead.";
    default:
      return "Voice input stopped. You can type your question instead.";
  }
}
