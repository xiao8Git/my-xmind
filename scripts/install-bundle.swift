// Install a complete verified bundle on the same filesystem. A running app
// keeps its executable and helpers intact if a new build replaces its path.
import Darwin
import Foundation

let args = CommandLine.arguments
guard args.count == 3 else { exit(2) }
let stage = URL(fileURLWithPath:args[1]).standardizedFileURL
let target = URL(fileURLWithPath:args[2]).standardizedFileURL
let fm = FileManager.default
guard stage.lastPathComponent == "枝图.app", target.lastPathComponent == stage.lastPathComponent,
      target.deletingLastPathComponent().lastPathComponent == "release",
      fm.isExecutableFile(atPath:stage.appendingPathComponent("Contents/MacOS/Zhitu").path)
else { exit(2) }
if fm.fileExists(atPath:target.path) {
  guard renamex_np(stage.path, target.path, UInt32(RENAME_SWAP)) == 0 else {
    perror("Could not exchange signed app bundles")
    exit(1)
  }
} else { try fm.moveItem(at:stage,to:target) }

