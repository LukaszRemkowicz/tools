// Hogs: menu-bar app showing load, swap and the hungriest processes, with a kill button.
import SwiftUI
import Darwin

struct Proc { let pid: Int32; let ppid: Int32; let cpu: Double; let mem: Double; let name: String; let args: String }

struct Row: Identifiable {
    let id: String
    let pids: [Int32]
    let name: String
    let detail: String
    let parent: String
    let byClaude: Bool
    let cpu: Double
    let mem: Double   // bytes
}

func run(_ path: String, _ args: [String]) -> String {
    let p = Process(); p.executableURL = URL(fileURLWithPath: path); p.arguments = args
    let pipe = Pipe(); p.standardOutput = pipe; p.standardError = FileHandle.nullDevice
    guard (try? p.run()) != nil else { return "" }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    return String(decoding: data, as: UTF8.self)
}

// "13G" / "1958M" / "992K" / "512B" (top's MEM column, optionally with + or -) -> bytes
func parseSize(_ s: String) -> Double? {
    let t = s.trimmingCharacters(in: CharacterSet(charactersIn: "+-"))
    guard let unit = t.last, let n = Double(t.dropLast()) else { return Double(t) }
    switch unit { case "G": return n * 1e9; case "M": return n * 1e6; case "K": return n * 1e3; case "B": return n; default: return nil }
}

func fmtBytes(_ b: Double) -> String { b >= 1e9 ? String(format: "%.1f GB", b / 1e9) : String(format: "%.0f MB", b / 1e6) }

func snapshot() -> [Int32: Proc] {
    // Real memory footprint (what Activity Monitor calls "Memory") comes from top; rss from ps undercounts swapped-out memory.
    var footprint: [Int32: Double] = [:]
    for line in run("/usr/bin/top", ["-l", "1", "-o", "mem", "-n", "60", "-stats", "pid,mem"]).split(separator: "\n") {
        let f = line.split(separator: " ", omittingEmptySubsequences: true)
        if f.count == 2, let pid = Int32(f[0]), let m = parseSize(String(f[1])) { footprint[pid] = m }
    }
    var args: [Int32: String] = [:]
    for line in run("/bin/ps", ["-Axo", "pid=,args="]).split(separator: "\n") {
        let f = line.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: true)
        if f.count == 2, let pid = Int32(f[0]) { args[pid] = String(f[1]) }
    }
    var procs: [Int32: Proc] = [:]
    for line in run("/bin/ps", ["-Axo", "pid=,ppid=,pcpu=,rss=,comm="]).split(separator: "\n") {
        let f = line.split(separator: " ", maxSplits: 4, omittingEmptySubsequences: true)
        guard f.count == 5, let pid = Int32(f[0]), let ppid = Int32(f[1]), let cpu = Double(f[2]), let rss = Double(f[3]) else { continue }
        let name = (String(f[4]) as NSString).lastPathComponent
        procs[pid] = Proc(pid: pid, ppid: ppid, cpu: cpu, mem: footprint[pid] ?? rss * 1024, name: name, args: args[pid] ?? "")
    }
    return procs
}

func isUnderClaude(_ pid: Int32, _ procs: [Int32: Proc]) -> Bool {
    var cur = procs[pid]?.ppid ?? 1, hops = 0
    while cur > 1, hops < 30, let p = procs[cur] {
        if p.name == "claude" { return true }
        cur = p.ppid; hops += 1
    }
    return false
}

// Siblings with the same name and parent (pytest workers, Chrome helpers) collapse into one row, so 13×70% shows as 900%.
func buildRows(_ procs: [Int32: Proc]) -> [Row] {
    let me = getpid()
    let groups = Dictionary(grouping: procs.values.filter { $0.pid > 1 && $0.pid != me }) { "\($0.ppid)|\($0.name)" }
    return groups.map { key, ps in
        let first = ps.max { $0.mem < $1.mem }!
        let parent = procs[first.ppid]
        let detail = first.args.replacingOccurrences(of: NSHomeDirectory(), with: "~")
        return Row(id: key, pids: ps.map(\.pid),
                   name: ps.count > 1 ? "\(first.name) ×\(ps.count)" : first.name,
                   detail: String(detail.prefix(160)),
                   parent: parent.map { "\($0.name) (\($0.pid))" } ?? "launchd",
                   byClaude: isUnderClaude(first.pid, procs),
                   cpu: ps.reduce(0) { $0 + $1.cpu }, mem: ps.reduce(0) { $0 + $1.mem })
    }
}

func descendants(of roots: [Int32], _ procs: [Int32: Proc]) -> [Int32] {
    var out = roots, i = 0
    while i < out.count { let p = out[i]; out += procs.values.filter { $0.ppid == p }.map(\.pid); i += 1 }
    return out
}

func swapUsage() -> (used: Double, total: Double) {
    var x = xsw_usage(); var size = MemoryLayout<xsw_usage>.size
    sysctlbyname("vm.swapusage", &x, &size, nil, 0)
    return (Double(x.xsu_used), Double(x.xsu_total))
}

@MainActor final class Model: ObservableObject {
    @Published var rows: [Row] = []
    @Published var load: Double = 0
    @Published var swap: (used: Double, total: Double) = (0, 0)
    @Published var message = ""
    // UI state lives here: Command Line Tools ship no SwiftUI macro plugin, so @State won't compile without Xcode.
    @Published var byCPU = false
    @Published var confirm: Row?
    var procs: [Int32: Proc] = [:]
    var busy = false

    init() {
        refresh()
        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in Task { @MainActor in self.refresh() } }
    }

    func refresh() {
        guard !busy else { return }
        busy = true
        Task.detached {
            let p = snapshot(); let r = buildRows(p)
            var l = [Double](repeating: 0, count: 3); getloadavg(&l, 3)
            let s = swapUsage()
            let load = l[0]
            await MainActor.run { self.procs = p; self.rows = r; self.load = load; self.swap = s; self.busy = false }
        }
    }

    // TERM the whole tree, then KILL whatever is still alive after 3 s.
    func kill(_ row: Row) {
        let pids = descendants(of: row.pids, procs)
        let denied = pids.filter { Darwin.kill($0, SIGTERM) != 0 && errno == EPERM }
        message = denied.isEmpty ? "Sent TERM to \(pids.count) process(es)" : "No permission for \(denied.count) process(es) (system?)"
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            let left = pids.filter { Darwin.kill($0, 0) == 0 }
            left.forEach { _ = Darwin.kill($0, SIGKILL) }
            self.message = left.isEmpty ? "Killed: \(row.name)" : "Force-killed (KILL): \(left.count) process(es)"
            self.refresh()
        }
    }
}

struct ContentView: View {
    @ObservedObject var m: Model
    let cores = Double(ProcessInfo.processInfo.activeProcessorCount)

    var body: some View {
        let top = Array(m.rows.sorted { m.byCPU ? $0.cpu > $1.cpu : $0.mem > $1.mem }.prefix(15))
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 16) {
                Label(String(format: "Load %.1f (%.0f cores)", m.load, cores), systemImage: "cpu")
                    .foregroundStyle(m.load > cores * 1.5 ? .red : .primary)
                Label("Swap \(fmtBytes(m.swap.used)) / \(fmtBytes(m.swap.total))", systemImage: "memorychip")
                    .foregroundStyle(m.swap.total > 0 && m.swap.used / m.swap.total > 0.85 ? .red : .primary)
                Spacer()
                Picker("", selection: $m.byCPU) { Text("Memory").tag(false); Text("CPU").tag(true) }
                    .pickerStyle(.segmented).frame(width: 150)
            }.font(.callout.bold())
            Divider()
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(top) { r in
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 1) {
                                HStack(spacing: 6) {
                                    Text(r.name).bold().lineLimit(1)
                                    if r.byClaude { Text("Claude Code").font(.caption2).padding(.horizontal, 4).background(.orange.opacity(0.25), in: Capsule()) }
                                }
                                Text(r.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle).help(r.detail)
                                Text("parent: \(r.parent) · PID \(r.pids.prefix(4).map(String.init).joined(separator: ", "))\(r.pids.count > 4 ? "…" : "")")
                                    .font(.caption2).foregroundStyle(.tertiary)
                            }
                            Spacer()
                            Text(fmtBytes(r.mem)).monospacedDigit().frame(width: 70, alignment: .trailing)
                            Text(String(format: "%.0f%%", r.cpu)).monospacedDigit().frame(width: 55, alignment: .trailing)
                            Button("Kill") { m.confirm = r }.tint(.red)
                        }
                        Divider()
                    }
                }
            }
            HStack {
                Text(m.message).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button("Refresh") { m.refresh() }
                Button("Quit") { NSApp.terminate(nil) }
            }
        }
        .padding(12).frame(width: 640, height: 560)
        .alert(item: $m.confirm) { r in
            Alert(title: Text("Kill \(r.name)?"),
                  message: Text("Its child processes will be killed too. Unsaved work in this program will be lost.\n\n\(r.detail)"),
                  primaryButton: .destructive(Text("Kill")) { m.kill(r) }, secondaryButton: .cancel(Text("Cancel")))
        }
    }
}

@main struct HogsApp: App {
    // `Hogs --dump` prints the top 10 to the terminal instead of opening the menu-bar app (also a quick self-check).
    init() {
        guard CommandLine.arguments.contains("--dump") else { return }
        let rows = buildRows(snapshot()).sorted { $0.mem > $1.mem }.prefix(10)
        precondition(!rows.isEmpty, "no processes parsed")
        let s = swapUsage()
        print("swap \(fmtBytes(s.used)) / \(fmtBytes(s.total))")
        for r in rows { print(fmtBytes(r.mem).padding(toLength: 9, withPad: " ", startingAt: 0), String(format: "%5.0f%%", r.cpu), r.byClaude ? "[Claude]" : "        ", r.name, "←", r.parent) }
        exit(0)
    }
    @StateObject private var m = Model()
    var body: some Scene {
        MenuBarExtra {
            ContentView(m: m)
        } label: {
            let pct = m.swap.total > 0 ? Int(m.swap.used / m.swap.total * 100) : 0
            Text(String(format: "⚡︎%.0f  ⇄%d%%", m.load, pct))
        }.menuBarExtraStyle(.window)
    }
}
