import { useEffect, useRef, useState } from 'react'
import { Download, Share, X } from 'lucide-react'
import { icon, pill } from './TopBar'

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const ua = navigator.userAgent
const embedded = /MicroMessenger/i.test(ua)
  ? '微信'
  : /DingTalk/i.test(ua)
    ? '钉钉'
    : /\bQQ\//i.test(ua)
      ? 'QQ'
      : null
const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
const safari = ios && /Version\/.*Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua)
const mobile = ios || /Android|Mobile/i.test(ua)

async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url)
    return true
  } catch {
    const field = document.createElement('textarea')
    field.value = url
    field.readOnly = true
    field.className = 'fixed top-0 left-0 opacity-0'
    document.body.append(field)
    try {
      field.select()
      field.setSelectionRange(0, url.length)
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      field.remove()
    }
  }
}

export function MobileShareBanner() {
  const [hidden, setHidden] = useState(
    () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  )
  const [install, setInstall] = useState<InstallPrompt | null>(null)
  const [toast, setToast] = useState('')
  const guide = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (hidden || embedded || !mobile) return
    function offer(event: Event) {
      event.preventDefault()
      setInstall(event as InstallPrompt)
    }
    const installed = () => setHidden(true)
    window.addEventListener('beforeinstallprompt', offer)
    window.addEventListener('appinstalled', installed)
    return () => {
      window.removeEventListener('beforeinstallprompt', offer)
      window.removeEventListener('appinstalled', installed)
    }
  }, [hidden])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2200)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function addToHome() {
    if (!install) {
      if (guide.current?.showModal) guide.current.showModal()
      else setToast('轻点 Safari 分享菜单中的「添加到主屏幕」')
      return
    }
    setInstall(null)
    try {
      await install.prompt()
      if ((await install.userChoice).outcome === 'accepted') setHidden(true)
    } catch {
      setToast('请从浏览器菜单安装')
    }
  }

  async function share() {
    const url = window.location.href
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Rallyscope · AI 网球分析', url })
        return
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return
      }
    }
    setToast((await copyLink(url)) ? '已复制链接' : '请从地址栏复制链接')
  }

  if (hidden || (!embedded && !mobile)) return null
  const close = (
    <button className={icon} aria-label="关闭提示" onClick={() => setHidden(true)}>
      <X size={16} />
    </button>
  )

  if (embedded)
    return (
      <aside className="flex items-center rounded-xl bg-card pl-3 text-xs leading-5">
        <span className="min-w-0 flex-1 py-2">
          检测到{embedded}内置浏览器 · 点击右上角「···」选择在浏览器打开，可启用实时镜头与添加到主屏幕
        </span>
        {close}
      </aside>
    )

  return (
    <aside className="flex flex-wrap items-center justify-end gap-1 pt-1" aria-label="安装和分享">
      {(install || safari) && (
        <button className={pill + ' text-forehand'} onClick={addToHome}>
          <Download size={14} />
          安装到手机桌面
        </button>
      )}
      <button className={pill} onClick={share}>
        <Share size={14} />
        分享给球友
      </button>
      {close}
      {toast && (
        <span
          role="status"
          className="fixed inset-x-0 bottom-16 z-50 mx-auto w-fit rounded-full bg-card px-4 py-2 text-sm"
        >
          {toast}
        </span>
      )}
      <dialog
        ref={guide}
        aria-label="安装到手机桌面"
        className="m-auto w-72 rounded-2xl border border-border bg-card p-4 text-sm backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between">
          <strong>安装到手机桌面</strong>
          <button className={icon} aria-label="关闭安装指南" onClick={() => guide.current?.close()}>
            <X size={16} />
          </button>
        </div>
        <ol className="list-inside list-decimal space-y-2 py-2">
          <li>
            轻点 Safari 工具栏的 <Share className="inline text-forehand" size={16} /> 分享。
          </li>
          <li>选择「添加到主屏幕」，轻点「添加」。</li>
        </ol>
      </dialog>
    </aside>
  )
}
