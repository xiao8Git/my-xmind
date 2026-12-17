import { Component, type ReactNode } from 'react'
import { FileWarning } from 'lucide-react'
import { editor } from '../core/editor'
import { newDoc } from '../core/model'
import { download } from '../io/bridge'
import { writeXmind } from '../io/xmind'

// The rescue path must stay independent of SVG rendering, thumbnails and any
// existing write handle. A missing font or bad view must not overwrite a file.
export class Recovery extends Component<{ children: ReactNode }> {
  state = { failed: false, status: '', saving: false }
  private stop?: () => void
  static getDerivedStateFromError() {
    return { failed: true, status: '', saving: false }
  }
  componentDidMount() {
    this.stop = editor.watch((_next, _prev, mode) => {
      if (mode === 'switch' && this.state.failed) this.setState({ failed: false, status: '' })
    })
  }
  componentWillUnmount() {
    this.stop?.()
  }
  private saveCopy = async () => {
    const { doc, sid } = editor.get()
    this.setState({ saving: true, status: '正在准备文件…' })
    try {
      const bytes = writeXmind(doc, { active: sid })
      const result = await download(doc.name + '-恢复副本.xmind', bytes)
      this.setState({ status: result ? '已导出恢复副本。' : '已取消。' })
    } catch (error) {
      this.setState({ status: error instanceof Error ? error.message : '无法写出副本，请尝试大纲视图。' })
    } finally {
      this.setState({ saving: false })
    }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="recovery">
        <section role="alert">
          <FileWarning size={30} />
          <h2>暂时无法显示这份导图</h2>
          <p>可以尝试用大纲查看文字，或将当前内容保存为独立的 .xmind 文件。另存副本时，请选择新的文件名。</p>
          <div>
            <button className="btn primary" disabled={this.state.saving} onClick={this.saveCopy}>
              另存恢复副本
            </button>
            <button
              className="btn outline"
              onClick={() => {
                editor.patch({
                  view: 'outline',
                  panel: null,
                  modal: null,
                  search: false,
                  focus: undefined,
                  editing: undefined,
                  menu: undefined,
                  presenting: false,
                  zen: false,
                  ids: [],
                })
                this.setState({ failed: false, status: '' })
              }}
            >
              切换到大纲
            </button>
            <button
              className="btn outline"
              onClick={() => {
                const doc = newDoc()
                editor.open(doc, undefined, doc.sheets[0].id)
                editor.show('library')
              }}
            >
              新建并查看本机草稿
            </button>
          </div>
          <p role="status">{this.state.status}</p>
        </section>
      </main>
    )
  }
}
