import Darwin
import Foundation

// Test mode only. On 2026-12-29 a UI test took the whole Mac down: a "//" in CFFIXED_USER_HOME sends
// CoreFoundation (_CFURLIsProtectedDirectory) into an endless loop that eats gigabytes, and it did so in the
// system's save window helpers, which no limit on this process could see.

/// Whether system frameworks can walk up from this home folder to "/".
func isSafeHome(_ path: String) -> Bool {
    path.hasPrefix("/") && !path.dropFirst().split(separator: "/", omittingEmptySubsequences: false)
        .contains { ["", ".", ".."].contains($0) }
}

/// The real path of the file's folder plus its name: no "//", no links.
func canonical(_ path: String) -> URL {
    let url = URL(fileURLWithPath: path)
    guard let real = realpath(url.deletingLastPathComponent().path, nil) else { return url }
    defer { free(real) }
    return URL(fileURLWithPath: String(cString: real)).appendingPathComponent(url.lastPathComponent)
}

private func stop(_ reason: String) -> Never {
    print("FAIL guard: \(reason)")
    fflush(stdout)
    _exit(3)
}

/// One test run at a time on this Mac; ends by itself on a time or memory limit, or when the system opens
/// a save window for it. Its helpers go away with it.
func startTestGuard(child: Bool, seconds: Double, megabytes: UInt64 = 2000) {
    if let home = getenv("CFFIXED_USER_HOME").map({ String(cString: $0) }), !isSafeHome(home) {
        stop("unsafe home folder \(home)")
    }
    if !child {
        // kept open, so held, until the process ends; not inherited by children
        let lock = open("/tmp/markpad-test-\(getuid()).lock", O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0o600)
        if lock < 0 || flock(lock, LOCK_EX | LOCK_NB) != 0 { stop("another test run is still going") }
    }
    typealias Responsible = @convention(c) (pid_t) -> pid_t
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else {
        stop("cannot tell which helper processes are ours")
    }
    let responsible = unsafeBitCast(symbol, to: Responsible.self)
    let me = getpid(), owner = responsible(me), began = Date()

    func usage(_ pid: pid_t) -> rusage_info_v4? {
        var info = rusage_info_v4()
        let status = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
        }
        return status == 0 ? info : nil
    }
    func path(_ pid: pid_t) -> String {
        var buffer = [CChar](repeating: 0, count: 4096)
        return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : ""
    }
    guard let mine = usage(me) else { stop("cannot measure memory") }
    let program = path(me)

    func look() {
        if Date().timeIntervalSince(began) > seconds { stop("still running after \(Int(seconds)) s") }
        if child && getppid() == 1 { stop("the test that started this one is gone") }
        var pressure: Int32 = 0, size = MemoryLayout<Int32>.size
        sysctlbyname("kern.memorystatus_vm_pressure_level", &pressure, &size, nil, 0)
        if pressure > 1 { stop("the Mac is short of memory") }

        var pids = [pid_t](repeating: 0, count: 8192)
        let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size)))
        var total: UInt64 = 0
        for pid in pids.prefix(max(count, 0)) where pid > 0 && responsible(pid) == owner {
            guard let info = usage(pid), info.ri_proc_start_abstime >= mine.ri_proc_start_abstime else { continue }
            let name = path(pid)
            guard name == program || name.hasPrefix("/System/") else { continue }
            if name.contains("openAndSavePanelService") || name.contains("DocumentPopover") {
                stop("the system opened a save window (\(name.split(separator: "/").last ?? ""))")
            }
            total += info.ri_phys_footprint
        }
        if total > megabytes << 20 { stop("\(total >> 20) MB in use, the limit is \(megabytes)") }
    }
    look()
    // a thread of its own: the main one may be the one that hangs
    Thread.detachNewThread {
        while true {
            usleep(250_000)
            look()
        }
    }
}
