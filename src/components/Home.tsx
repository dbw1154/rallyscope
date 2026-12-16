import { ModelSetup } from './ModelSetup'
import { assetPath } from '../engine/localAssets'
import { Button, Glass } from 'glisse'
import {
  ArrowUpRight,
  Camera,
  CirclePlay,
  FileVideo,
  Fullscreen,
  LockKeyhole,
  MoveDiagonal2,
} from 'lucide-react'
import { MobileShareBanner } from './MobileShareBanner'

export function Home({
  onImport,
  onCamera,
  onReview,
  resume,
}: {
  onImport: () => void
  onCamera: () => void
  onReview: () => void
  resume: boolean
}) {
  return (
    <main className="home">
      <div className="court-light" aria-hidden="true" />
      <header className="topbar">
        <div className="brand">
          <img src={assetPath('icon.svg')} alt="" />
          Rallyscope
        </div>
        <Button size="lg" onClick={onReview} icon={resume ? <ArrowUpRight /> : <CirclePlay />}>
          {resume ? '继续复盘' : '查看演示'}
        </Button>
      </header>
      <section className="welcome" data-theme="dark">
        <div className="court-art" aria-hidden="true">
          <img data-glisse-backdrop="" src={assetPath('practice.svg')} alt="" />
          <Glass className="focus-lens" variant="clear" />
        </div>
        <div className="intro">
          <h1>网球训练复盘</h1>
          <p>
            慢放每一拍，看清球路和挥拍。
            <br />
            根据动作，找到下一组练习的重点。
          </p>
          <div className="launch">
            <Button size="lg" variant="filled" icon={<FileVideo />} onClick={onImport}>
              导入视频
            </Button>
            <Button size="lg" icon={<Camera />} onClick={onCamera}>
              实时镜头
            </Button>
          </div>
          <div className="local">
            <LockKeyhole />
            视频只在本机分析
          </div>
        </div>
      </section>
      <div className="views">
        <section>
          <Fullscreen />
          <div>
            <h2>固定全场</h2>
            <p>从底线后方拍全四角，查看落点分布和预估球速。</p>
          </div>
        </section>
        <section>
          <MoveDiagonal2 />
          <div>
            <h2>侧拍或跟拍</h2>
            <p>横竖屏都可以。拍全身体和球拍，查看动作和球路。</p>
          </div>
        </section>
      </div>
      <ModelSetup />
      <footer>
        <MobileShareBanner />
        <small>Rallyscope 3.2</small>
      </footer>
    </main>
  )
}
