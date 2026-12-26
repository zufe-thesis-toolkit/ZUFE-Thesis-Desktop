import AppKit
import UniformTypeIdentifiers

let arguments = CommandLine.arguments
let folder = URL(fileURLWithPath: arguments[1], isDirectory: true)
let paper = URL(fileURLWithPath: arguments[2], isDirectory: true)
let file = folder.appendingPathComponent("ordinary.zufe")
let lower = folder.appendingPathComponent("test.zufe", isDirectory: true)
try Data().write(to: file)
try FileManager.default.createDirectory(at: lower, withIntermediateDirectories: false)

let type = UTType(filenameExtension: "zufe", conformingTo: .package)!
precondition(type.identifier == "org.zufe-thesis-toolkit.workspace")
precondition(type.conforms(to: .package))
let panel = NSOpenPanel()
panel.canChooseDirectories = false
panel.canChooseFiles = true
// Match Electron's NSSavePanel filter, including its extension-to-UTI lookup.
panel.allowedFileTypes = ["zufe"]
precondition(panel.allowedContentTypes == [type])
for url in [paper, lower] {
    let values = try url.resourceValues(forKeys: [.isPackageKey, .contentTypeKey])
    precondition(values.isPackage == true && values.contentType == type)
    precondition(NSWorkspace.shared.isFilePackage(atPath: url.path))
}
for url in [folder, file] {
    precondition(!NSWorkspace.shared.isFilePackage(atPath: url.path))
}
print("PASS macOS recognizes .zufe and .ZUFE packages and keeps ordinary folders navigable")
