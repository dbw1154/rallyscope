import { useEffect, useRef, useState } from 'react'
import { CircleCheck, CloudDownload, FileInput } from 'lucide-react'
import { hasModel, modelSize, requestPoseAssets, useWorkerModel } from '../engine/modelAssets'
import { standalone } from '../engine/localAssets'

export function ModelSetup() {
  const [status, setStatus] = useState<'idle' | 'working' | 'ready' | 'error'>(standalone ? 'ready' : 'idle')
  const [progress, setProgress] = useState('')
  const [message, setMessage] = useState('')
  const current = useRef<AbortController | null>(null)
  const [worker] = useState(useWorkerModel)
  const size = (n: number) => (n / 1e6).toFixed(1)
  useEffect(() => {
    let active = true
    void hasModel(worker)
      .then((ready) => {
        if (active && ready && !current.current) setStatus('ready')
      })
      .catch(() => {})
    return () => {
      active = false
      current.current?.abort()
    }
  }, [worker])
  const start = async (file?: File) => {
    const controller = new AbortController()
    current.current = controller
    setStatus('working')
    setProgress(file ? '校验文件…' : '准备中…')
    let last = -Infinity
    try {
      await requestPoseAssets(
        worker,
        controller.signal,
        (n, total) => {
          if (n !== total && performance.now() - last < 170) return
          last = performance.now()
          setProgress(n === total ? '正在校验…' : size(n) + ' / ' + size(total) + ' MB')
        },
        file,
      )
      if (!controller.signal.aborted) setStatus('ready')
    } catch {
      if (controller.signal.aborted) return
      setStatus('error')
      setMessage(
        file
          ? '请选择完整的 Rallyscope 离线程序 HTML，不能使用导出的复盘。'
          : '网络不稳定。已校验的部分可以继续使用。',
      )
    } finally {
      if (current.current === controller) current.current = null
    }
  }
  const select = () => {
    // Keep this picker separate from the album and video capture controls.
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = '.html,text/html'
    picker.onchange = () => {
      const file = picker.files?.[0]
      if (file) void start(file)
    }
    picker.click()
  }
  const working = status === 'working'
  return (
    <div className="prepare-model" data-glisse-refraction="off">
      {status === 'ready' ? (
        <span role="status">
          <CircleCheck />
          {standalone ? '离线版 · 内置动作模型' : '动作模型已就绪'}
        </span>
      ) : (
        <>
          <div>
            <button
              onClick={() => {
                if (working) {
                  current.current?.abort()
                  setStatus('idle')
                } else void start()
              }}
            >
              <CloudDownload />
              {working
                ? progress + ' · 暂停'
                : (status === 'error' ? '继续准备' : '提前准备模型') +
                  ' · ' +
                  size(modelSize(worker)) +
                  ' MB'}
            </button>
            {!working && typeof DecompressionStream === 'function' && import.meta.env.PROD && (
              <button onClick={select}>
                <FileInput />
                导入离线包
              </button>
            )}
          </div>
          <small role="status">
            {status === 'error'
              ? message
              : working
                ? '可以直接导入视频，模型会继续准备。'
                : '首次分析需要加载模型，建议在 Wi-Fi 下提前准备。'}
          </small>
        </>
      )}
    </div>
  )
}
