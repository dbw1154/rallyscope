// Some mobile WebViews support AbortController but not AbortSignal.throwIfAborted.
export function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new DOMException('用户已取消', 'AbortError')
}
