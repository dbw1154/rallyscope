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
  const base = import.meta.env.BASE_URL
  return (
    <main className="home">
      <header className="topbar">
        <div className="brand">
          <img src={base + 'icon.svg'} alt="" />
          Rallyscope
        </div>
        <button className="link" onClick={onReview}>
          {resume ? <ArrowUpRight /> : <CirclePlay />}
          {resume ? '继续复盘' : '查看演示'}
        </button>
      </header>
      <section className="welcome">
        <img className="court-art" src={base + 'practice.svg'} alt="" />
        <div className="intro">
          <h1>网球训练复盘</h1>
          <p>
            逐拍慢放，看清球路和挥拍。
            <br />
            每一拍，给你一条练习建议。
          </p>
          <div className="launch">
            <button className="button primary" aria-label="导入视频" onClick={onImport}>
              <FileVideo />
              导入视频
            </button>
            <button className="button soft" aria-label="实时镜头" onClick={onCamera}>
              <Camera />
              实时镜头
            </button>
          </div>
          <div className="local">
            <LockKeyhole />
            视频在你的设备上分析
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
      <footer>
        <MobileShareBanner />
      </footer>
    </main>
  )
}
