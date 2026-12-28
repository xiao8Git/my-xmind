import AVFoundation
// Compiled only into .cache/Check.app, never the shipping bundle. This exercises
// the production WKWebView resources and bridge against disposable copies.
import AppKit
import PDFKit
import WebKit

extension AppHost {
  func configureCheck() {
    let output = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent(
      "native-" + UUID().uuidString)
    drafts = Drafts(base: output)
    try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    DispatchQueue.main.asyncAfter(
      deadline: .now() + (ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1" ? 720 : 180)
    ) {
      self.checkFailed("Timed out awaiting desktop editor")
    }
  }
  func checkFailed(_ reason: String) -> Never {
    room.stop()
    FileHandle.standardError.write(Data(("CHECK FAILED: " + reason + "\n").utf8))
    exit(1)
  }
  private func commandForTest(_ name: String, _ item: Payload? = nil) async throws {
    let ok = await withCheckedContinuation { continuation in
      send(name, value: item) { continuation.resume(returning: $0) }
    }
    guard ok else {
      try await Task.sleep(nanoseconds: 150_000_000)
      let message = try? await web.evaluateJavaScript(
        "document.querySelector('.toast')?.textContent||document.querySelector('.dialog')?.getAttribute('aria-label')||'no diagnostic'"
      )
      throw Notice("Native command failed: " + name + " " + (message as? String ?? ""))
    }
  }
  func checkLocalRecognition(in output: URL) throws {
    var rect = CGRect(x: 0, y: 0, width: 900, height: 210)
    let text = "Zhitu Project 528"
    let attrs: [NSAttributedString.Key: Any] = [
      .font: NSFont.systemFont(ofSize: 68, weight: .semibold), .foregroundColor: NSColor.black,
    ]
    let pageURL = output.appendingPathComponent("sample.pdf")
    guard let ctx = CGContext(pageURL as CFURL, mediaBox: &rect, nil) else {
      throw Notice("PDF sample creation failed")
    }
    ctx.beginPDFPage(nil)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    (text as NSString).draw(at: NSPoint(x: 70, y: 60), withAttributes: attrs)
    NSGraphicsContext.restoreGraphicsState()
    ctx.endPDFPage()
    ctx.closePDF()
    let pdf = try LocalMedia.extract(pageURL, bytes: nil)
    guard (pdf["text"] as? String)?.contains("528") == true else {
      throw Notice("PDF text extraction failed")
    }
    let payload = try WebText.pdfMaterial(Data(contentsOf: pageURL))
    guard let extracted = payload["pdf"] as? Payload,
      (extracted["text"] as? String)?.contains("528") == true,
      (try? WebText.pdfMaterial(Data("not a pdf".utf8))) == nil
    else {
      throw Notice("Web PDF routing failed")
    }
    let img = NSImage(size: rect.size)
    img.lockFocus()
    NSColor.white.setFill()
    NSBezierPath.fill(rect)
    (text as NSString).draw(at: NSPoint(x: 70, y: 60), withAttributes: attrs)
    img.unlockFocus()
    try img.tiffRepresentation?.write(to: output.appendingPathComponent("caption.tiff"))
    let scan = try LocalMedia.extract(nil, bytes: img.tiffRepresentation)
    guard (scan["text"] as? String)?.contains("528") == true else {
      throw Notice("OCR did not read digits")
    }
  }
  private func checkTranscription(_ output: URL) async throws {
    let voice = Process()
    let url = output.appendingPathComponent("meeting.aiff")
    voice.executableURL = URL(fileURLWithPath: "/usr/bin/say")
    voice.arguments = [
      "-v", "Samantha", "-r", "140", "-o", url.path,
      "The book club meeting will take place on Friday. Invite ten people and choose three books.",
    ]
    try voice.run()
    voice.waitUntilExit()
    let audio = try Data(contentsOf: url)
    guard audio.count > 5000 else { throw Notice("Could not create synthetic voice sample") }
    try await commandForTest("aiMap")
    let check = """
      const wait=ms=>new Promise(r=>setTimeout(r,ms)), f=s=>document.querySelector(s)
      for(let i=0;i<100&&!f('.ai-studio .ai-config:not(:disabled)');i++)await wait(100)
      const button=[...document.querySelectorAll('.ai-studio .ai-files button')].find(b=>b.textContent.includes('语音转写'))
      if(!button)return 'no voice button'
      button.click()
      await wait(140)
      const data=new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob(audio),s=>s.charCodeAt(0))],'meeting.aiff',{type:'audio/aiff'}))
      const upload=f('[data-audio-input]')
      if(!upload)return 'no audio input'
      upload.files=data.files;upload.dispatchEvent(new Event('change',{bubbles:true}))
      await wait(100)
      const language=f('[role=dialog] select')
      language.value='en';language.dispatchEvent(new Event('change',{bubbles:true}))
      await wait(100)
      const run=f('.dialog-actions button.primary')
      if(!run||run.disabled)return 'no transcription button'
      run.click()
      for(let i=0;i<360;i++){
        await wait(100)
        if(f('.ai-compose [role=alert]'))return f('.ai-compose [role=alert]').textContent
        if(f('.ai-material textarea')?.value)return f('.ai-material textarea').value
      }
      return 'transcript never reached the studio'
      """
    let result = try await web.callAsyncJavaScript(
      check, arguments: ["audio": audio.base64EncodedString()], in: nil, contentWorld: .page)
    guard let value = result as? String, value.lowercased().contains("book"),
      value.lowercased().contains("friday")
    else {
      throw Notice(
        "Local transcription did not identify the book club and Friday: "
          + (result as? String ?? "?"))
    }
    try await snapshotForTest(output.appendingPathComponent("ai-voice.png"))
    let materials = """
      const wait=ms=>new Promise(r=>setTimeout(r,ms)), f=s=>document.querySelector(s)
      const button=label=>[...document.querySelectorAll('.ai-files button')].find(b=>b.textContent.includes(label))
      const input=(node,text)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,text);node.dispatchEvent(new Event('input',{bubbles:true}))}
      f('.ai-material button')?.click()
      await wait(100)
      const data=new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob(pdf),s=>s.charCodeAt(0))],'sample.pdf',{type:'application/pdf'}))
      const upload=f('.ai-files input[type=file]')
      upload.files=data.files;upload.dispatchEvent(new Event('change',{bubbles:true}))
      for(let i=0;i<100&&!f('.ai-material textarea')?.value.includes('528');i++)await wait(50)
      if(!f('.ai-material textarea')?.value.includes('528'))return 'missing PDF text: '+f('.ai-compose .danger')?.textContent
      button('读取网页').click()
      await wait(100)
      const field=f('input[aria-label="公开网页地址"]')
      input(field,'http://localhost/private')
      await wait(100)
      f('.ai-web button').click()
      await wait(150)
      if(!f('.ai-compose [role=alert]')?.textContent.includes('HTTPS'))return 'did not reject invalid address'
      if(live){
        input(field,'https://example.com/')
        await wait(100)
        f('.ai-web button').click()
        for(let i=0;i<300;i++){
          await wait(100)
          if(f('.ai-compose [role=alert]'))return f('.ai-compose [role=alert]').textContent
          if(f('.ai-material textarea')?.value.includes('Example Domain'))break
        }
        if(!f('.ai-material textarea')?.value.includes('Example Domain'))return 'missing web content'
      }
      return 'ok'
      """
    let pdf = try Data(contentsOf: output.appendingPathComponent("sample.pdf"))
    let live = ProcessInfo.processInfo.environment["ZHITU_TEST_WEB"] == "1"
    let status = try await web.callAsyncJavaScript(
      materials, arguments: ["pdf": pdf.base64EncodedString(), "live": live], in: nil,
      contentWorld: .page)
    guard status as? String == "ok" else {
      throw Notice("Test materials: " + (status as? String ?? "?"))
    }
    print(
      "PASS • Studio received the local PDF and checked webpage addresses. Live web test:", live)
    let cancel = """
      const bridge=window.webkit.messageHandlers.zhitu
      const requestId='stop-speech'
      const task=bridge.postMessage({action:"transcribe",requestId,language:"en",type:"aiff",audio}).then(()=>false,()=>true)
      await bridge.postMessage({action:'cancelModel',requestId})
      return await task
      """
    let stopped = try await web.callAsyncJavaScript(
      cancel, arguments: ["audio": audio.base64EncodedString()], in: nil, contentWorld: .page)
    guard stopped as? Bool == true else { throw Notice("Could not cancel transcription") }
    print("PASS • Bundled speech model decoded a synthetic English recording. Cancellation works.")
  }
  private func checkMovie(_ output: URL) async throws {
    guard ProcessInfo.processInfo.environment["ZHITU_TEST_VIDEO"] == "1" else { return }
    let ffmpeg = Process()
    guard
      let path = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].first(where: {
        FileManager.default.isExecutableFile(atPath: $0)
      })
    else {
      throw Notice("This optional test requires ffmpeg to produce a synthetic sample.")
    }
    ffmpeg.executableURL = URL(fileURLWithPath: path)
    ffmpeg.currentDirectoryURL = output
    ffmpeg.arguments = [
      "-v", "error", "-nostdin", "-loop", "1", "-framerate", "2", "-i", "caption.tiff", "-i",
      "meeting.aiff", "-t", "12", "-c:v", "h264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar",
      "44100", "-ac", "2", "movie.mp4",
    ]
    try ffmpeg.run()
    ffmpeg.waitUntilExit()
    guard ffmpeg.terminationStatus == 0 else { throw Notice("Synthetic movie failed") }
    let setup = """
      const wait=ms=>new Promise(r=>setTimeout(r,ms)), f=s=>document.querySelector(s)
      f('.ai-material button')?.click()
      await wait(100)
      const field=f('.ai-composer textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'概括会议内容，并为每项行动标明对应的时间点。')
      field.dispatchEvent(new Event('input',{bubbles:true}))
      await wait(100)
      const button=[...document.querySelectorAll('.ai-studio .ai-files button')].find(b=>b.textContent.includes('语音转写'))
      if(!button)return 'no voice control'
      button.click()
      await wait(120)
      f('[data-ai-video]')?.click()
      await wait(100)
      for(const [label,value] of [['语音语言','en'],['视频画面识别','10']]){
        const input=f('select[aria-label="'+label+'"]')
        if(!input)return 'missing video option '+label
        input.value=value
        input.dispatchEvent(new Event('change',{bubbles:true}))
        await wait(100)
      }
      return f('.dialog-actions .primary')?.textContent.includes('选择视频')?'ok':'no video submit'
      """
    let first = try await web.callAsyncJavaScript(
      setup, arguments: [:], in: nil, contentWorld: .page)
    guard first as? String == "ok" else {
      throw Notice("Video setup: " + (first as? String ?? "?"))
    }
    try await snapshotForTest(output.appendingPathComponent("ai-video.png"))
    let test = """
      const wait=ms=>new Promise(r=>setTimeout(r,ms)), f=s=>document.querySelector(s)
      f('.dialog-actions .primary').click()
      for(let i=0;i<500;i++){
        await wait(100)
        if(f('.ai-compose [role=alert]'))return f('.ai-compose [role=alert]').textContent
        const text=f('.ai-material textarea')?.value
        if(text){
          if(!f('.ai-material')?.textContent.includes('SRT'))return 'no subtitles: '+text
          if(text.includes('movie.mp4'))return 'filename leaked'
          return text
        }
      }
      return 'movie timed out'
      """
    let result = try await web.callAsyncJavaScript(
      test, arguments: [:], in: nil, contentWorld: .page)
    let text = result as? String ?? ""
    guard text.lowercased().contains("friday"), text.contains("528"), text.contains("→"),
      text.components(separatedBy: "【画面").count == 2
    else { throw Notice("Movie: " + text) }
    try await snapshotForTest(output.appendingPathComponent("ai-video-result.png"))
    _ = try await web.evaluateJavaScript(
      "document.querySelector('.ai-material .text-btn').click();true")
    try await Task.sleep(nanoseconds: 180_000_000)
    let subtitle = try String(
      contentsOf: output.appendingPathComponent("preview.srt"), encoding: .utf8)
    guard subtitle.contains(" --> "), subtitle.lowercased().contains("friday"),
      !subtitle.contains("528")
    else { throw Notice("Unexpected SRT content") }
    print("PASS • Local video, timestamped voice, deduplicated screen OCR and subtitle tools.")
  }
  private func snapshotForTest(_ url: URL) async throws {
    try await Task.sleep(nanoseconds: 180_000_000)
    let shot = try await web.takeSnapshot(configuration: nil)
    guard let tiff = shot.tiffRepresentation,
      let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
    else {
      throw Notice("Could not render a test snapshot.")
    }
    try png.write(to: url)
  }
  private func exerciseFormat(root: URL, output: URL, filename: String, legacy: Bool) async throws {
    let sample = output.appendingPathComponent(legacy ? "mac-legacy.xmind" : "mac-official.xmind")
    try FileManager.default.copyItem(
      at: root.appendingPathComponent("tests/fixtures/" + filename + ".xmind"), to: sample)
    let before = try Data(contentsOf: sample)
    try await commandForTest("file", documents.read(sample))
    try await commandForTest("save")
    guard try Data(contentsOf: sample) == before else {
      throw Notice("No-op save was not byte-identical.")
    }
    try await Task.sleep(nanoseconds: 220_000_000)
    let edit = """
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
      const topic=[...document.querySelectorAll('.map-topic')].find(node=>node.getAttribute('aria-label')===oldTitle)
      if(!topic) return 'missing topic'
      const {x,y,width,height}=topic.querySelector('.hit').getBoundingClientRect()
      const event={bubbles:true,clientX:x+width/2,clientY:y+height/2}
      topic.dispatchEvent(new MouseEvent('dblclick',event))
      await wait(80)
      const field=document.querySelector('.inline-edit')
      if(!field || field.value!==oldTitle) return 'unexpected edit mode: '+(field?.value || 'none')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,newTitle)
      field.dispatchEvent(new Event('input',{bubbles:true}))
      await wait(25)
      field.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter'}))
      await wait(80)
      const changed=[...document.querySelectorAll('.map-topic')].some(el=>el.getAttribute('aria-label')===newTitle)
      if(!changed) return 'title not changed'
      return 'ok'
      """
    let changed = legacy ? "甲 · 经复核" : "Main Topic 4"
    let status = try await web.callAsyncJavaScript(
      edit, arguments: ["oldTitle": legacy ? "甲" : "Main Topic 3", "newTitle": changed], in: nil,
      contentWorld: .page)
    guard status as? String == "ok" else {
      throw Notice("Editing " + filename + ": " + (status as? String ?? "?"))
    }
    try await commandForTest("compare")
    try await snapshotForTest(
      output.appendingPathComponent(legacy ? "legacy-comparison.png" : "comparison.png"))
    let close = """
      const pane=document.querySelector('.compare-dialog')
      if(!pane||!pane.querySelector('.compare-change')?.textContent.includes(newTitle))return 'missing comparison'
      if(!legacy&&!pane.querySelector('.compare-stage img')?.naturalWidth)return 'missing embedded preview'
      const header=pane.querySelector('header button')
      header.click()
      await new Promise(resolve=>setTimeout(resolve,100))
      return 'ok'
      """
    let ok = try await web.callAsyncJavaScript(
      close, arguments: ["newTitle": changed, "legacy": legacy], in: nil, contentWorld: .page)
    guard ok as? String == "ok" else {
      throw Notice("Comparison failed: " + (ok as? String ?? "?"))
    }
    try await commandForTest("save")
    let result = try Data(contentsOf: sample)
    let expected = Data((legacy ? "content.xml" : "content.json").utf8)
    guard result != before, result.range(of: expected) != nil,
      !legacy || result.range(of: Data("content.json".utf8)) == nil
    else { throw Notice("File format changed unexpectedly.") }
    try await commandForTest("file", documents.read(sample))
    try await commandForTest("flush")
    try await snapshotForTest(output.appendingPathComponent(legacy ? "legacy.png" : "official.png"))
    let find = """
      const topics=Array.from(document.querySelectorAll('.map-topic'))
      return topics.some(el=>el.getAttribute('aria-label')===newTitle)
      """
    let found = try await web.callAsyncJavaScript(
      find, arguments: ["newTitle": changed], in: nil, contentWorld: .page)
    guard found as? Bool == true else { throw Notice("Could not reopen edited topic.") }
    print("PASS • UI edited, compared, saved and reopened " + filename)
  }
  private func checkAssistant(_ output: URL, _ sample: URL) async throws {
    let live = ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1"
    try await commandForTest("file", documents.read(sample))
    try await commandForTest("aiMap")
    let setup = """
      const wait = ms => new Promise(r=>setTimeout(r,ms))
      const find=s=>document.querySelector(s)
      for(let i=0;i<100;i++){if(find('.ai-studio .ai-config:not(:disabled)'))break;await wait(100)}
      const model=find('.ai-studio .ai-config')
      if(!model)return 'no model selector'
      if(live){
        if(!model.textContent.includes('LM Studio')||!find('.ai-run small')?.textContent.includes('127.0.0.1:1234'))
          return 'isolated live test requires a loaded LM Studio model on loopback'
      }else if(!model.textContent.includes('离线整理')){
        model.click()
        await wait(110)
        const selector=find('select[aria-label="处理方式"]')
        selector.value='local'
        selector.dispatchEvent(new Event('change',{bubbles:true}))
        await wait(110)
        find('.model-dialog button[type="submit"]').click()
        await wait(150)
      }
      const area=find('textarea[aria-label="助手输入"]')
      if(!area||find('select[aria-label="AI 读取范围"]').value!=='none')return 'wrong scope'
      const input=live?'社区春季读书会。主标题为“春季读书会”，分为选书、活动、交流、回顾四个分支，每个分支只含两个不超过十个字的具体行动。':
        '# 春季读书会\\n- 选书\\n  - 推荐新书\\n  - 读者投票\\n- 活动\\n  - 宣传海报\\n  - 志愿者分工\\n- 交流\\n  - 小组讨论\\n  - 观点分享\\n- 回顾\\n  - 汇总书评\\n  - 发布书单'
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,input)
      area.dispatchEvent(new Event('input',{bubbles:true}))
      find('.toast button')?.click()
      await wait(100)
      return find('.ai-run button.primary')?.disabled?'submit disabled':'ok'
      """
    let result = try await web.callAsyncJavaScript(
      setup, arguments: ["live": live], in: nil, contentWorld: .page)
    guard result as? String == "ok" else {
      throw Notice("Studio setup: " + (result as? String ?? "?"))
    }
    try await snapshotForTest(output.appendingPathComponent("ai-studio.png"))
    let run = """
      const wait = ms => new Promise(r=>setTimeout(r,ms))
      const f = s=>document.querySelector(s)
      const before=document.querySelectorAll('main .map-topic').length
      let chunks=0
      const callback=window.zhituModelChunk
      window.zhituModelChunk=(id,piece)=>{chunks++;callback?.(id,piece)}
      f('.ai-run .primary').click()
      for(let i=0;i<2450;i++){
        await wait(100)
        if(f('.ai-response .ai-partial')?.textContent?.includes('<think>'))return 'internal text leaked into the preview'
        const failure=f('.ai-studio [role=alert]')
        if(failure)return 'preview failed: '+failure.textContent
        if(f('.ai-response .ai-output-graph svg')){
          if(before!==document.querySelectorAll('main .map-topic').length)return 'changed canvas too early'
          if(live && !chunks)return 'did not receive a streamed model response'
          if(!f('.ai-output-graph svg').textContent.includes('读书会'))return 'preview missing root'
          window.zhituModelChunk=callback
          return 'ok'
        }
      }
      return 'no preview'
      """
    let generated = try await web.callAsyncJavaScript(
      run, arguments: ["live": live], in: nil, contentWorld: .page)
    try await snapshotForTest(output.appendingPathComponent("ai-preview.png"))
    guard generated as? String == "ok" else {
      throw Notice("AI generation: " + (generated as? String ?? "?"))
    }
    let apply = """
      const wait = ms => new Promise(r=>setTimeout(r,ms))
      document.querySelector('.ai-apply .primary').click()
      await wait(240)
      if(document.querySelector('.ai-studio'))return 'still in preview'
      if(!document.querySelector('main .map-topic')?.closest('svg').textContent.includes('读书会'))return 'new sheet missing'
      document.activeElement?.blur()
      document.querySelector('.ai-panel .panel-head button')?.click()
      await wait(100)
      return 'ok'
      """
    let applied = try await web.callAsyncJavaScript(
      apply, arguments: [:], in: nil, contentWorld: .page)
    guard applied as? String == "ok" else {
      throw Notice("AI apply: " + (applied as? String ?? "?"))
    }
    try await commandForTest("undo")
    try await Task.sleep(nanoseconds: 150_000_000)
    let undone = try await web.evaluateJavaScript(
      "!document.querySelector('main .map-topic').closest('svg').textContent.includes('春季读书会')")
    guard undone as? Bool == true else { throw Notice("AI insert not undone") }
    try await commandForTest("redo")
    try await commandForTest("save")
    try await commandForTest("file", documents.read(sample))
    try await commandForTest("flush")
    let records = try drafts.list()
    guard
      let draft = records.first(where: {
        $0["name"] as? String == "mac-test" && $0["sheets"] as? Int == 3
      }),
      let key = draft["key"] as? String
    else { throw Notice("AI canvas count not preserved") }
    let decoded = try drafts.load(key)
    guard decoded.contains("读书会"), decoded.contains("本月活动"), decoded.contains("待读书单") else {
      throw Notice("AI or original topic missing after reopen")
    }
    print(
      "PASS • " + (live ? "LM Studio streaming" : "Offline outline")
        + " → preview → apply → undo/redo → save and reopen three sheets.")
  }
  private func checkSketch(_ output: URL) async throws {
    try await commandForTest("aiMap")
    let tools = """
      const f=s=>document.querySelector(s)
      const wait=ms=>new Promise(r=>setTimeout(r,ms))
      const check=()=>{const el=f('.sketch-stage canvas');if(!el)throw new Error('missing sketch canvas');return el}
      const tool=async kind=>{f('[data-sketch-tool="'+kind+'"]').click();await wait(25)}
      const pointer=(type,x,y)=>{
        const node=check(),rect=node.getBoundingClientRect()
        node.dispatchEvent(new PointerEvent('pointer'+type,{pointerId:1,pointerType:'mouse',button:0,bubbles:true,
          clientX:rect.x+x*rect.width/1440,clientY:rect.y+y*rect.height/860}))
      }
      const draw=async(type,x,y,x2,y2)=>{
        await tool(type);pointer('down',x,y);pointer('move',x2,y2);pointer('up',x2,y2)
        await wait(40)
      }
      const label=async(x,y,name)=>{
        await tool('text');pointer('down',x,y);await wait(55)
        const input=f('[aria-label="草图文字"]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,name)
        input.dispatchEvent(new Event('input',{bubbles:true}))
        await wait(30);f('.sketch-stage form button').click();await wait(45)
      }
      for(let i=0;i<100&&!f('.ai-studio .ai-config:not(:disabled)');i++)await wait(70)
      f('.ai-mode-title .btn').click()
      await wait(140)
      f('button[aria-label="粗"]').click();await wait(30)
      f('.ink-color[aria-label="蓝色"]').click()
      await draw('box',130,345,495,510)
      await label(210,392,'读书计划')
      for(const [i,name] of ['早上阅读','中午讨论','晚上复习'].entries()){
        const y=90+i*260
        await draw('arrow',496,430,860,y+80)
        f('.ink-color[aria-label="'+['绿色','紫色','橙色'][i]+'"]').click()
        await draw('box',860,y,1295,y+160)
        await label(970,y+47,name)
      }
      f('[aria-label="撤销笔画"]').click();await wait(65)
      if(f('[aria-label="重做笔画"]').disabled)return 'redo unavailable'
      f('[aria-label="重做笔画"]').click();await wait(65)
      await tool('pen')
      return 'ok'
      """
    let drawn = try await web.callAsyncJavaScript(
      tools, arguments: [:], in: nil, contentWorld: .page)
    guard drawn as? String == "ok" else { throw Notice("Sketch: " + (drawn as? String ?? "?")) }
    try await snapshotForTest(output.appendingPathComponent("ai-sketch.png"))
    let run = """
      const f=s=>document.querySelector(s),wait=ms=>new Promise(r=>setTimeout(r,ms))
      f('.sketch-dialog footer .primary').click()
      for(let i=0;i<80&&!f('.edit-sketch');i++)await wait(75)
      if(!f('.edit-sketch img')?.src?.startsWith('data:image/jpeg'))return 'no sketch image'
      const thumb=f('.edit-sketch img').src
      f('.edit-sketch').click();await wait(140)
      if(!f('.sketch-dialog canvas'))return 'no edit canvas'
      f('.sketch-dialog footer .outline').click();await wait(140)
      if(f('.edit-sketch img')?.src!==thumb)return 'unexpected change'
      f('.ai-config').click()
      await wait(130)
      f('.model-dialog footer .outline').click();await wait(140)
      if(f('.edit-sketch img')?.src!==thumb)return 'settings discarded image'
      const offline=f('.ai-images button.outline')
      if(!offline)return 'no local sketch conversion'
      offline.click();await wait(320)
      if(!f('.ai-sheet-options input')?.checked||f('select[aria-label="生成结构"]')?.value!=='right')return 'sketch structure lost'
      const contents=f('.ai-output-graph svg')?.textContent||''
      if(!['读书计划','早上阅读','中午讨论','晚上复习'].every(w=>contents.includes(w)))return 'lost label in local conversion'
      if(live){
        if(!f('.ai-config')?.textContent.includes('LM Studio')||!f('.ai-run small')?.textContent.includes('127.0.0.1:1234'))return 'wrong service'
        const input=f('textarea[aria-label="助手输入"]')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'只把图片中的四个框变成一个中心主题和三个一级分支，逐字照抄，不增加其他主题。')
        input.dispatchEvent(new Event('input',{bubbles:true}));await wait(80)
        f('.ai-run .primary').click()
        for(let i=0;i<1700;i++){
          await wait(100)
          const failure=f('.ai-studio [role=alert]')
          if(failure)return failure.textContent
          const graph=f('.ai-output-graph svg')
          if(graph){
            if(!['读书计划','阅读','讨论','复习'].every(k=>graph.textContent.includes(k)))return 'sketch result '+graph.textContent
            break
          }
        }
        if(!f('.ai-output-graph svg'))return 'no sketch preview'
      }
      return 'ok'
      """
    let live = ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1"
    let result = try await web.callAsyncJavaScript(
      run, arguments: ["live": live], in: nil, contentWorld: .page)
    try await snapshotForTest(output.appendingPathComponent("ai-sketch-result.png"))
    guard result as? String == "ok" else {
      throw Notice("Reading sketch: " + (result as? String ?? "?"))
    }
    _ = try await web.evaluateJavaScript(
      "document.querySelector('.ai-images .btn').click();document.querySelector('.ai-studio header button').click();true"
    )
    try await Task.sleep(nanoseconds: 160_000_000)
    print("PASS • Sketch creation, text labels, undo, redo and reopen. Model vision:", live)
  }
  private func checkVision(_ output: URL, _ sample: URL) async throws {
    guard ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1" else { return }
    try await commandForTest("aiMap")
    let run = """
      const wait=ms=>new Promise(r=>setTimeout(r,ms)), f=s=>document.querySelector(s)
      await wait(220)
      if(!f('.ai-studio .ai-config')?.textContent.includes('LM Studio')||!f('.ai-run small')?.textContent.includes('127.0.0.1:1234'))return 'unexpected provider'
      if(f('select[aria-label="AI 读取范围"]').value!=='none')return 'unexpected scope'
      const canvas=document.createElement('canvas')
      canvas.width=960;canvas.height=390
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#fff';ctx.fillRect(0,0,960,390)
      ctx.lineWidth=5;ctx.strokeStyle='#6471db';ctx.font='bold 42px sans-serif'
      for(let i=0;i<3;i++){
        const y=28+124*i
        ctx.beginPath();ctx.moveTo(340,194);ctx.lineTo(496,y+42);ctx.stroke()
        ctx.fillStyle=['#e4efff','#dcf9f0','#ffe1c9'][i];ctx.fillRect(495,y,388,84)
        ctx.fillStyle='#182132';ctx.fillText(['周一 播种','周三 浇水','周五 施肥'][i],530,y+58)
      }
      ctx.fillStyle='#4265e6';ctx.fillRect(37,146,325,98)
      ctx.fillStyle='#fff';ctx.fillText('阳台花园',94,210)
      const upload=f('[data-vision-input]')
      const data=new DataTransfer()
      data.items.add(new File([await new Promise(resolve=>canvas.toBlob(resolve))],'synthetic.png',{type:'image/png'}))
      upload.files=data.files;upload.dispatchEvent(new Event('change',{bubbles:true}))
      for(let i=0;i<100&&!f('.ai-images img');i++)await wait(50)
      if(!f('.ai-images img'))return 'no image: '+f('.ai-compose .danger')?.textContent
      const text=f('textarea[aria-label="助手输入"]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(text,'请只读取图片，按图中四个框的文字生成一张导图，照抄每个框，不要展开。')
      text.dispatchEvent(new Event('input',{bubbles:true}))
      await wait(120)
      f('.ai-run button.primary').click()
      for(let i=0;i<2350;i++){
        await wait(100)
        const err=f('.ai-studio [role=alert]')
        if(err)return 'vision: '+err.textContent
        if(f('.ai-output-graph svg')){
          const actual=f('.ai-output-graph svg').textContent
          if(!['花园','播种','浇水','施肥'].every(k=>actual.includes(k)))return 'missing image text: '+actual
          f('.ai-sheet-options input[type=checkbox]').click()
          await wait(260)
          return f('.ai-output-graph image')?'ok':'no retained image'
        }
      }
      return 'timeout'
      """
    let result = try await web.callAsyncJavaScript(
      run, arguments: [:], in: nil, contentWorld: .page)
    try await snapshotForTest(output.appendingPathComponent("ai-vision.png"))
    guard result as? String == "ok" else { throw Notice("Vision: " + (result as? String ?? "?")) }
    _ = try await web.evaluateJavaScript(
      "document.querySelector('.ai-apply .primary').click();true")
    try await Task.sleep(nanoseconds: 350_000_000)
    try await commandForTest("save")
    try await commandForTest("file", documents.read(sample))
    try await commandForTest("flush")
    let entries = try drafts.list()
    guard
      entries.contains(where: { $0["name"] as? String == "mac-test" && $0["sheets"] as? Int == 4 })
    else { throw Notice("Picture-based fourth sheet missing") }
    print("PASS • Local multimodal model read all four diagram boxes and saved its source picture.")
  }
  func captureTestExport(_ request: Payload) throws -> Payload? {
    guard let name = request["name"] as? String, request["token"] == nil,
      let ext = name.split(separator: ".").last.map(String.init),
      ["pptx", "xlsx", "docx", "srt", "svg", "pdf", "png", "xmind"].contains(ext),
      let encoded = request["data"] as? String, let data = Data(base64Encoded: encoded)
    else { return nil }
    let output = drafts.folder.deletingLastPathComponent().appendingPathComponent("preview." + ext)
    try data.write(to: output, options: .atomic)
    return ["name": output.lastPathComponent]
  }
  private func checkWriting(_ output: URL, _ sample: URL) async throws {
    guard ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1" else { return }
    let target = output.appendingPathComponent("mac-adapt.xmind")
    try FileManager.default.copyItem(at: sample, to: target)
    try await commandForTest("file", documents.read(target))
    try await commandForTest("aiMap")
    let test = """
      const f=s=>document.querySelector(s),wait=ms=>new Promise(r=>setTimeout(r,ms))
      const button=label=>[...document.querySelectorAll('.ai-result button')].find(b=>b.textContent.includes(label))
      const fill=(el,value)=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value)
        el.dispatchEvent(new Event('input',{bubbles:true}))
      }
      await wait(240)
      if(!f('.ai-studio .ai-config')?.textContent.includes('LM Studio')||!f('.ai-run small')?.textContent.includes('127.0.0.1:1234'))return 'unexpected provider'
      f('.ai-workspace nav [data-mode="'+mode+'"]').click()
      await wait(130)
      fill(f('.ai-composer textarea'),prompt)
      await wait(90)
      const run=f('.ai-run .primary')
      if(run?.disabled)return 'submit disabled'
      run.click()
      for(let i=0;i<1800;i++){
        await wait(100)
        if(f('.ai-studio [role=alert]'))return f('.ai-studio [role=alert]').textContent
        if(!f('.ai-result'))continue
        if(mode==='speech'){
          if(!f('.ai-slide'))return 'missing presentation'
          f('[aria-label="下一页讲稿"]').click()
          await wait(120)
          if(!f('.ai-slide-nav')?.textContent?.includes('2 /')||!f('.ai-speaker')?.textContent)return 'speaker notes'
          button('PowerPoint').click()
          await wait(450)
          button('Word').click()
        }else if(mode==='plan'){
          const rows=document.querySelectorAll('.ai-task-head')
          if(rows.length<2)return 'no editable tasks'
          rows[0].click();await wait(100)
          const inputs=f('.ai-task-editor').querySelectorAll('input')
          fill(inputs[1],'小晓')
          await wait(100)
          if(!rows[0].textContent.includes('小晓'))return 'assignee update failed'
          button('导出 Excel').click()
          await wait(180)
        }else if(mode==='adapt'){
          if(!button('生成副本'))return 'new copy not offered'
          button('导图').click()
          await wait(360)
          if(!f('.ai-output-graph svg')?.textContent.includes('摄影'))return 'new map does not match the subject'
          const fields=document.querySelectorAll('.ai-sheet-options input[type="checkbox"]')
          if(fields.length!==2)return 'missing copy options'
          fields[0].click()
          await wait(150)
          button('单独存为').click()
          await wait(550)
          if(f('.ai-output-graph svg').textContent.includes('私人备忘'))return 'notes still present'
        }
        await wait(350)
        f('.toast button')?.click()
        await wait(120)
        return 'ok'
      }
      return 'model timeout'
      """
    for (mode, prompt) in [
      ("speech", "以社区春季读书会为主题做两页介绍。严格分成两页，每页两个要点，讲解不超过 60 字。"),
      ("plan", "为读书会制定计划。分成选书和分享两个阶段，每个阶段仅两项工作。明确依赖关系，四项任务的时间从 2027-03-01 至 2027-03-06。"),
      ("adapt", "改成夏季摄影展的准备工作。中心标题严格写为夏季摄影展，换掉读书相关内容，保留原来的分支数量。"),
    ] {
      let result = try await web.callAsyncJavaScript(
        test, arguments: ["mode": mode, "prompt": prompt], in: nil, contentWorld: .page)
      try await snapshotForTest(output.appendingPathComponent("ai-" + mode + ".png"))
      if mode == "speech", result as? String == "ok" {
        try await checkPresentation(
          Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent(), output,
          script: true)
      }
      guard result as? String == "ok" else {
        throw Notice("AI \(mode): " + (result as? String ?? "?"))
      }
    }
    for ext in ["pptx", "docx", "xlsx", "xmind"] {
      let bytes = try Data(contentsOf: output.appendingPathComponent("preview." + ext))
      guard bytes.count > 950, bytes.prefix(2) == Data([80, 75]) else {
        throw Notice("Office export missing: " + ext)
      }
    }
    _ = try await web.evaluateJavaScript(
      "document.querySelector('.ai-apply .primary').click();true")
    try await Task.sleep(nanoseconds: 350_000_000)
    try await commandForTest("save")
    try await commandForTest("file", documents.read(target))
    try await commandForTest("flush")
    let entries = try drafts.list()
    guard
      let key = entries.first(where: {
        $0["name"] as? String == "mac-adapt" && $0["sheets"] as? Int == 5
      })?["key"] as? String
    else { throw Notice("Adapted sheet missing") }
    let text = try drafts.load(key)
    guard text.contains("读书会") && text.contains("夏季摄影展") else {
      throw Notice("Source or adapted sheet missing")
    }
    print(
      "PASS • AI speech preview, DOCX, PPTX, task edits, XLSX, and an adapted fifth sheet, saved and reopened."
    )
  }
  private func checkPresentation(_ root: URL, _ output: URL, script: Bool) async throws {
    let run = try String(
      contentsOf: root.appendingPathComponent("tests/native/presentation.js"), encoding: .utf8)
    let label = script ? "script" : "pitch"
    @MainActor func step(_ name: String) async throws {
      let value = try await web.callAsyncJavaScript(
        run, arguments: ["step": name, "script": script], in: nil, contentWorld: .page)
      guard value as? String == "ok" else {
        try await snapshotForTest(output.appendingPathComponent("movie-failed.png"))
        throw Notice("Video " + name + " " + (value as? String ?? "?"))
      }
    }
    if !script { try await commandForTest("pitch") }
    try await step("open")
    try await snapshotForTest(output.appendingPathComponent("video-" + label + ".png"))
    try await step("render")
    let movie = output.appendingPathComponent("preview.mp4")
    let captions = output.appendingPathComponent("preview.srt")
    let text = try String(contentsOf: captions, encoding: .utf8)
    let asset = AVURLAsset(url: movie)
    let duration = try await asset.load(.duration)
    let tracks = try await asset.loadTracks(withMediaType: .video)
    let audio = try await asset.loadTracks(withMediaType: .audio)
    guard duration.seconds >= 5, let track = tracks.first, !audio.isEmpty, text.contains("-->"),
      script || text.contains("本月最想分享")
    else { throw Notice("Video, audio or caption missing") }
    let size = try await track.load(.naturalSize)
    guard Int(size.width) == (script ? 1280 : 1920) else { throw Notice("Wrong video resolution") }
    try FileManager.default.moveItem(at: movie, to: output.appendingPathComponent(label + ".mp4"))
    try FileManager.default.moveItem(
      at: captions, to: output.appendingPathComponent(label + ".srt"))
    if !script {
      try await commandForTest("export")
      try await step("export")
    }
    print("PASS • " + label + " movie, system narration and captions.", size, duration.seconds)
  }
  private func checkArt(_ root: URL, _ output: URL, _ sample: URL) async throws {
    let live = ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1"
    let port = Int(ProcessInfo.processInfo.environment["ZHITU_TEST_ART_PORT"] ?? "") ?? 0
    let run = try String(
      contentsOf: root.appendingPathComponent("tests/native/art.js"), encoding: .utf8)
    let target = output.appendingPathComponent("mac-art.xmind")
    try FileManager.default.copyItem(at: sample, to: target)
    try await commandForTest("file", documents.read(target))
    try await commandForTest("aiMap")
    @MainActor func step(_ name: String) async throws {
      let value = try await web.callAsyncJavaScript(
        run, arguments: ["step": name, "live": live, "port": port], in: nil, contentWorld: .page)
      if name == "cutout" && ["vision", "manual"].contains(value as? String ?? "") {
        print("Subject extraction:", value as? String ?? "?")
        return
      }
      guard value as? String == "ok" else {
        try await snapshotForTest(output.appendingPathComponent("art-failed.png"))
        throw Notice("Art " + name + " " + (value as? String ?? "?"))
      }
    }
    try await step("enter")
    try await snapshotForTest(output.appendingPathComponent("ai-stickers.png"))
    try await step("generate")
    if live { try await snapshotForTest(output.appendingPathComponent("ai-art.png")) }
    try await step("apply")
    try await commandForTest("undo")
    try await Task.sleep(nanoseconds: 120_000_000)
    let undone = try await web.evaluateJavaScript("!document.querySelector('[data-cutout]')")
    guard undone as? Bool == true else { throw Notice("Picture not undone") }
    try await commandForTest("redo")
    try await Task.sleep(nanoseconds: 120_000_000)
    try await step("cutout")
    try await snapshotForTest(output.appendingPathComponent("ai-cutout.png"))
    try await step("replace")
    try await commandForTest("undo")
    try await commandForTest("save")
    try await commandForTest("file", documents.read(target))
    try await Task.sleep(nanoseconds: 170_000_000)
    let inserted = try await web.evaluateJavaScript(
      "!!document.querySelector('main [data-act=image]')")
    guard inserted as? Bool == true else { throw Notice("Artwork missing on reopen") }
    print(
      "PASS • Sticker, PNG, alpha, replace, undo and reopened. AI:", live, "Images API:", port > 0)
  }
  private func checkUpdates(_ root: URL, _ output: URL) async throws {
    let live = ProcessInfo.processInfo.environment["ZHITU_TEST_AI"] == "1"
    let script = try String(
      contentsOf: root.appendingPathComponent("tests/native/updates.js"), encoding: .utf8)
    let file = output.appendingPathComponent("mac-updates.xmind")
    try FileManager.default.copyItem(
      at: root.appendingPathComponent("tests/fixtures/ai-tasks.xmind"), to: file)
    @MainActor func step(_ name: String) async throws {
      try await Task.sleep(nanoseconds: 210_000_000)
      let result = try await web.callAsyncJavaScript(
        script, arguments: ["step": name, "live": live], in: nil, contentWorld: .page)
      guard result as? String == "ok" else {
        try await snapshotForTest(output.appendingPathComponent("updates-failed.png"))
        throw Notice("Updates " + name + " " + (result as? String ?? "?"))
      }
    }
    try await commandForTest("file", documents.read(file))
    try await step("enter")
    try await snapshotForTest(output.appendingPathComponent("ai-updates.png"))
    try await step("apply")
    try await commandForTest("save")
    try await commandForTest("file", documents.read(file))
    try await step("reopen")
    print("PASS • Gantt task updates, inline review, save and reopen in board. AI:", live)
    try await step("agent")
    try await snapshotForTest(output.appendingPathComponent("agent-setup.png"))
    try await step("agentClose")
    print("PASS • MCP folder choice, protected access, JSON / Codex TOML / shell configuration")
  }
  private func checkStructure(_ root: URL, _ output: URL) async throws {
    let script = try String(
      contentsOf: root.appendingPathComponent("tests/native/structure.js"), encoding: .utf8)
    let file = output.appendingPathComponent("mac-structure.xmind")
    try FileManager.default.copyItem(
      at: root.appendingPathComponent("tests/fixtures/ai-structure.xmind"), to: file)
    try await commandForTest("file", documents.read(file))
    try await commandForTest("aiMap")
    @MainActor func step(_ name: String) async throws {
      try await Task.sleep(nanoseconds: 170_000_000)
      let state = try await web.callAsyncJavaScript(
        script, arguments: ["step": name], in: nil, contentWorld: .page)
      guard state as? String == "ok" else {
        try await snapshotForTest(output.appendingPathComponent("structure-failed.png"))
        throw Notice("Structure " + name + " " + (state as? String ?? "?"))
      }
    }
    try await step("enter")
    try await snapshotForTest(output.appendingPathComponent("ai-merge.png"))
    try await step("map")
    try await snapshotForTest(output.appendingPathComponent("ai-merge-map.png"))
    try await step("apply")
    try await commandForTest("undo")
    try await step("undo")
    try await commandForTest("redo")
    try await commandForTest("save")
    try await commandForTest("file", documents.read(file))
    try await step("saved")
    try await commandForTest("aiMap")
    try await step("captions")
    try await snapshotForTest(output.appendingPathComponent("ai-captions.png"))
    try await step("chapters")
    try await snapshotForTest(output.appendingPathComponent("ai-chapters.png"))
    try await step("append")
    try await commandForTest("save")
    try await commandForTest("file", documents.read(file))
    try await step("checkVideo")
    print("PASS • Caption outline with chapter links saved and reopened on a new sheet.")
    print(
      "PASS • Choose a primary, merge two sets of topics on a copy, undo, redo, save and reopen.")
  }
  func runCheck() {
    Task { @MainActor in
      do {
        let root = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        // Offscreen WebKit pauses CSS animations. Disable them during snapshot tests.
        _ = try await self.web.evaluateJavaScript(
          "(()=>{const css=document.createElement('style');css.textContent='*,*::before,*::after{animation:none!important;transition:none!important}';document.head.append(css);return 1})()"
        )
        let output = self.drafts.folder.deletingLastPathComponent()
        let sample = output.appendingPathComponent("mac-test.xmind")
        try FileManager.default.copyItem(
          at: root.appendingPathComponent("tests/fixtures/official.xmind"), to: sample)
        if ProcessInfo.processInfo.environment["ZHITU_CHECK_ONLY"] == "software-update" {
          try await self.commandForTest("file", self.documents.read(sample))
          try await self.commandForTest("updates")
          let title = try await self.web.callAsyncJavaScript(
            """
            for (let i = 0; i < 300; i++) {
              const title = document.querySelector('.update-heading h3')?.textContent
              if (title && !title.includes('正在检查')) {
                if (title.includes('无法检查')) throw Error(document.querySelector('.update-dialog [role=alert]')?.textContent)
                return title
              }
              await new Promise(resolve => setTimeout(resolve,100))
            }
            throw Error('No response from native updater')
            """, arguments: [:], in: nil, contentWorld: .page)
          try await self.commandForTest("flushUpdate")
          guard let result = title as? String, !result.isEmpty,
            try self.drafts.list().contains(where: { $0["name"] as? String == "mac-test" })
          else { throw Notice("Could not verify updater draft write") }
          print("PASS • Native menu, live release check and draft flush.", result)
          exit(0)
        }
        if ProcessInfo.processInfo.environment["ZHITU_CHECK_ONLY"] == "movie" {
          try await self.commandForTest("file", self.documents.read(sample))
          try await self.checkPresentation(root, output, script: false)
          exit(0)
        }
        if ProcessInfo.processInfo.environment["ZHITU_CHECK_ONLY"] == "updates" {
          try await self.checkUpdates(root, output)
          exit(0)
        }
        if ProcessInfo.processInfo.environment["ZHITU_CHECK_ONLY"] == "structure" {
          try await self.checkStructure(root, output)
          exit(0)
        }
        if ProcessInfo.processInfo.environment["ZHITU_CHECK_ONLY"] == "art" {
          try await self.checkArt(root, output, sample)
          exit(0)
        }
        let before = try FileVersion(sample)
        let payload = try self.documents.read(sample)
        try await self.commandForTest("file", payload)
        try await self.commandForTest("flush")
        let records = try self.drafts.list()
        guard let info = records.first(where: { ($0["name"] as? String) == "mac-test" }),
          info["sheets"] as? Int == 2, let key = info["key"] as? String
        else { throw Notice("Missing draft or incorrect sheet count") }
        let data = try self.drafts.load(key)
        guard data.contains("本月活动") && data.contains("会后反馈") && data.contains("待读书单") else {
          throw Notice("Topics missing")
        }
        print("PASS • Opened official sample and persisted a two-sheet draft.")
        try await self.commandForTest("save")
        let after = try FileVersion(sample)
        guard before == after,
          try Data(contentsOf: sample).base64EncodedString() == payload["data"] as? String
        else {
          throw Notice("Saving without edits changed the original sample.")
        }
        print("PASS • Unmodified save leaves file contents and modification date untouched.")
        let reopened = try self.documents.read(sample)
        try await self.commandForTest("file", reopened)
        try await self.commandForTest("flush")
        guard try self.drafts.list().filter({ ($0["name"] as? String) == "mac-test" }).count == 2
        else { throw Notice("Saved file did not reopen") }
        try self.drafts.delete(key)
        print("PASS • Saved to the disposable .xmind, re-opened it and checked draft deletion.")
        print("Output", sample.path)
        try await self.exerciseFormat(
          root: root, output: output, filename: "xmind-embed-viewer/test-1", legacy: false)
        try await self.exerciseFormat(root: root, output: output, filename: "legacy", legacy: true)
        try await self.checkAssistant(output, sample)
        try await self.checkVision(output, sample)
        try await self.checkWriting(output, sample)
        try await self.checkSketch(output)
        try await self.checkArt(root, output, sample)
        try await self.checkPresentation(root, output, script: false)
        print("Device model:", Models.status())
        try self.checkLocalRecognition(in: output)
        print("PASS • Apple Vision OCR and PDFKit local text extraction.")
        try await self.checkTranscription(output)
        try await self.checkMovie(output)
        // An editor with a different modal open must not authorize a restart.
        // Close the studio explicitly before the next workbook is opened.
        let guarded = try await self.web.callAsyncJavaScript(
          """
          const studio = document.querySelector('.ai-studio')
          if (!studio || (await window.zhituNative('flushUpdate')) !== false) return false
          studio.querySelector('header [aria-label="关闭"]').click()
          for (let i=0; i<40 && studio.isConnected; i++) await new Promise(r=>setTimeout(r,50))
          return !studio.isConnected
          """, arguments: [:], in: nil, contentWorld: .page)
        guard guarded as? Bool == true else { throw Notice("Unexpected update authorization or studio state") }
        print("PASS • The updater cannot restart an editing session outside the update dialog.")
        try await self.checkUpdates(root, output)
        try await self.checkStructure(root, output)
        let service = try self.room.start(lan: false)
        guard let address = service["local"] as? String, let secret = service["secret"] as? String
        else { throw Notice("No helper address") }
        let harness = """
          const headers = {Authorization: 'Bearer ' + secret, 'Content-Type': 'application/octet-stream'};
          const first=await fetch(url+'/api/start',{method:'POST',headers,body:new Uint8Array([0,0])});
          if (!first.ok) return false;
          const info=await first.json();
          const second=await fetch(url+'/api/sync?rev=0',{headers:{Authorization:'Bearer '+info.read}});
          const state=await second.json();
          return state.role==='read' && state.rev===1;
          """
        let connected = try await self.web.callAsyncJavaScript(
          harness, arguments: ["url": address, "secret": secret], in: nil, contentWorld: .page)
        guard (connected as? Bool) == true else {
          throw Notice("WebKit could not reach bundled collaboration helper")
        }
        self.room.stop()
        print("PASS • Native WebKit client reached the bundled loopback room.")
        exit(0)
      } catch { self.checkFailed(error.localizedDescription) }
    }
  }
}
