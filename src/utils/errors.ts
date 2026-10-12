export class ForgeError extends Error {
  constructor(
    message: string,
    public readonly code = "FORGE_ERROR",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ForgeError";
  }
}

export function safeMessage(value: unknown): string {
  const message =
    value instanceof Error ? value.message : "Unexpected failure.";
  return message
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(
      /((?:token|password|secret|api[_-]?key|authorization)\s*[=:]\s*)\S+/gi,
      "$1[redacted]",
    );
}
