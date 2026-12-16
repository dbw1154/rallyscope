// Some mobile WebViews support AbortController but not AbortSignal.throwIfAborted.
export function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new DOMException('用户已取消', 'AbortError')
}

// Reject independently of the underlying API. Some WebViews never settle a
// decoder/fetch promise, even after its input has been closed.
export function withIdleLimit<T>(
  parent: AbortSignal,
  ms: number,
  run: (signal: AbortSignal, progress: () => void) => Promise<T>,
  message = '等待数据超时',
): Promise<T> {
  return new Promise((resolve, reject) => {
    checkAbort(parent)
    const child = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let done = false
    const cleanup = () => {
      done = true
      clearTimeout(timer)
      parent.removeEventListener('abort', cancel)
    }
    const stop = (reason: unknown) => {
      if (done) return
      cleanup()
      reject(reason)
      child.abort(reason)
    }
    const cancel = () => stop(parent.reason ?? new DOMException('用户已取消', 'AbortError'))
    const progress = () => {
      if (done) return
      clearTimeout(timer)
      timer = setTimeout(() => stop(new DOMException(message, 'TimeoutError')), ms)
    }
    parent.addEventListener('abort', cancel, { once: true })
    progress()
    try {
      run(child.signal, progress).then((value) => {
        cleanup()
        resolve(value)
      }, stop)
    } catch (error) {
      stop(error)
    }
  })
}
