const controller = new AbortController();
export const cancellationSignal = controller.signal;
export function cancelOperation() {
  controller.abort();
}
export function checkCancellation() {
  if (controller.signal.aborted) {
    const error = new Error("Operation cancelled.");
    error.name = "AbortPromptError";
    throw error;
  }
}
