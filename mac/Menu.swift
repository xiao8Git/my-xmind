import AppKit

extension AppHost {
  @objc func command(_ sender: NSMenuItem) {
    if let name = sender.representedObject as? String { send(name) }
  }
  func installMenu() {
    let main = NSMenu()
    func menu(_ title: String) -> NSMenu {
      let item = NSMenuItem()
      let submenu = NSMenu(title: title)
      item.submenu = submenu
      main.addItem(item)
      return submenu
    }
    func add(
      _ menu: NSMenu, _ label: String, _ name: String, _ key: String = "",
      _ mods: NSEvent.ModifierFlags = [.command]
    ) {
      let item = NSMenuItem(title: label, action: #selector(command(_:)), keyEquivalent: key)
      item.keyEquivalentModifierMask = mods
      item.target = self
      item.representedObject = name
      menu.addItem(item)
    }
    let app = menu("枝图")
    app.addItem(
      withTitle: "关于枝图", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
      keyEquivalent: "")
    add(app, "检查更新…", "updates")
    app.addItem(.separator())
    add(app, "AI 设置…", "ai", ",")
    app.addItem(.separator())
    app.addItem(withTitle: "隐藏枝图", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(
      withTitle: "隐藏其他应用", action: #selector(NSApplication.hideOtherApplications(_:)),
      keyEquivalent: "h"
    ).keyEquivalentModifierMask = [.command, .option]
    app.addItem(
      withTitle: "显示全部", action: #selector(NSApplication.unhideAllApplications(_:)),
      keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(
      withTitle: "退出枝图", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let file = menu("文件")
    add(file, "新建导图…", "new", "n")
    add(file, "AI 生成导图…", "aiMap")
    add(file, "打开…", "open", "o")
    add(file, "本机草稿与版本…", "library", "o", [.command, .shift])
    file.addItem(.separator())
    add(file, "保存 .xmind", "save", "s")
    add(file, "另存为 .xmind…", "copyAs", "s", [.command, .shift])
    add(file, "导出…", "export", "e", [.command, .shift])
    add(file, "原稿对照…", "compare")
    add(file, "Xmind 文件检查…", "compatibility")
    add(file, "打印导图…", "print", "p")
    file.addItem(.separator())
    add(file, "实时协作…", "room")
    file.addItem(
      withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    let edit = menu("编辑")
    add(edit, "撤销", "undo", "z")
    add(edit, "重做", "redo", "z", [.command, .shift])
    edit.addItem(.separator())
    edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    add(edit, "全选", "all", "a")
    edit.addItem(.separator())
    add(edit, "查找与替换…", "search", "f")
    add(edit, "AI 创作台…", "studio", "i", [.command, .shift])
    let view = menu("显示")
    add(view, "放大", "enlarge", "=")
    add(view, "缩小", "reduce", "-")
    add(view, "适应画布", "fit", "0")
    view.addItem(.separator())
    add(view, "专注模式", "zen")
    add(view, "演示导图", "pitch")
    view.addItem(
      withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f"
    ).keyEquivalentModifierMask = [.control, .command]
    let windows = menu("窗口")
    windows.addItem(
      withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    NSApp.windowsMenu = windows
    let help = menu("帮助")
    add(help, "枝图快速入门", "help")
    add(help, "完整使用手册", "manual")
    add(help, "键盘快捷键", "keys", "/", [.command, .shift])
    help.addItem(.separator())
    add(help, "检查更新…", "updates")
    NSApp.helpMenu = help
    NSApp.mainMenu = main
  }
}
